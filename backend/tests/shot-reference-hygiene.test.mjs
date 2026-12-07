/**
 * 回归测试：ep11 前四镜「没有改善、反而恶化」的四条根因。
 *
 * 1. 参考图用途段被幂等守卫误吞：审定稿里的同场承接说明含「参考图用途」四个字，
 *    hasReferenceGuide 误判为已插过说明段 → 同场第 2 镜起全部丢失参考图用途段。
 * 2. 画外人物被当成画面内人物送参考图（insert 镜成片里出现陆昭后脑勺）。
 * 3. 上一镜末帧参考图条件过宽：无人物镜、主体不同的切镜都被塞进上一镜末帧。
 * 4. 验收已判 fail/warn 却不重生成：旧规则只认景别/运镜。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function runTs(code, modulePath = 'src/services/video-reference-guide.ts') {
  const moduleUrl = pathToFileURL(path.join(root, modulePath)).href
  const script = `import * as mod from '${moduleUrl}';\n${code}`
  const tmp = path.join(here, '.tmp-shot-reference-hygiene.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 120000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const lastLine = (output) => JSON.parse(output.trim().split('\n').at(-1))

test('承接说明不会被误判成参考图用途段', () => {
  const output = runTs(`
    const approved = [
      '【画面调度】固定机位，中景。 延续承接：本镜与上一镜（镜头1）同属一场，',
      '上一镜末帧将作为普通参考图随本镜发送（发送时的「参考图用途」段会标明它是第几张），',
      '仅用于对齐空间结构、光位、人物站位与道具状态。',
    ].join('');
    const guide = mod.buildReferenceGuideBlock([
      { index: 1, name: '场景', role: 'scene', url: 'a.png' },
      { index: 2, name: '陆昭', role: 'character', url: 'b.png' },
    ]);
    console.log(JSON.stringify({
      approvedHasGuide: mod.hasReferenceGuide(approved),
      withGuideHasGuide: mod.hasReferenceGuide(mod.appendReferenceGuide(approved, guide)),
      appended: mod.appendReferenceGuide(approved, guide).includes('场景参考'),
      idempotent: mod.appendReferenceGuide(mod.appendReferenceGuide(approved, guide), guide)
        === mod.appendReferenceGuide(approved, guide),
    }));
  `)
  const r = lastLine(output)
  assert.equal(r.approvedHasGuide, false, '承接说明不是参考图用途段')
  assert.equal(r.appended, true, '真正的用途段必须能插进去')
  assert.equal(r.withGuideHasGuide, true)
  assert.equal(r.idempotent, true, '重复插入仍保持幂等')
})

test('无人物镜与主体不同的切镜不带上一镜末帧', () => {
  const output = runTs(`
    const base = {
      currentSceneId: 1, previousSceneId: 1, previousVideoUrl: 'v.mp4',
      currentFirstFrame: '', referenceCount: 2, referenceLimit: 9, alreadyBound: false,
    };
    const decide = (extra) => mod.decidePreviousShotReference({ ...base, ...extra });
    console.log(JSON.stringify({
      insert: decide({ currentCastOnScreen: [], previousCastOnScreen: [5] }),
      differentCast: decide({ currentCastOnScreen: [7], previousCastOnScreen: [5] }),
      shared: decide({ currentCastOnScreen: [5], previousCastOnScreen: [5] }),
      legacy: decide({}),
    }));
  `, 'src/services/previous-shot-reference-rule.ts')
  const r = lastLine(output)
  assert.equal(r.insert.attach, false, 'insert 镜不带末帧')
  assert.equal(r.differentCast.attach, false, '主体不同不带末帧')
  assert.equal(r.shared.attach, true, '同主体仍然承接')
  assert.equal(r.legacy.attach, true, '旧数据缺在场信息时保持原行为')
})

test('字幕烧入与动作/道具/在场失败都会触发限次自动重生成', () => {
  const output = runTs(`
    const report = (checks, issues = []) => ({ checks, issues });
    console.log(JSON.stringify({
      presence: mod.cameraFactFailureReasons(report([{ key: 'presence', verdict: 'fail', detail: '画外人物入画' }])),
      action: mod.cameraFactFailureReasons(report([{ key: 'action', verdict: 'fail', detail: '核心动作缺失' }])),
      prop: mod.cameraFactFailureReasons(report([{ key: 'prop', verdict: 'fail', detail: '弹袋异化' }])),
      subtitleWarn: mod.cameraFactFailureReasons(report([{ key: 'subtitle', verdict: 'warn', detail: '烧录字幕' }])),
      issueOnly: mod.cameraFactFailureReasons(report([], [{ code: 'accept_presence', severity: 'error', message: '画外人物入画' }])),
      lip: mod.cameraFactFailureReasons(report([{ key: 'lip', verdict: 'fail', detail: '口型' }])),
      audio: mod.cameraFactFailureReasons(report([{ key: 'audio', verdict: 'fail', detail: '削波' }])),
      clean: mod.cameraFactFailureReasons(report([{ key: 'shot_size', verdict: 'pass', detail: 'ok' }])),
    }));
  `, 'src/services/post-generation-validation.ts')
  const r = lastLine(output)
  assert.equal(r.presence.length, 1)
  assert.equal(r.action.length, 1)
  assert.equal(r.prop.length, 1)
  assert.equal(r.subtitleWarn.length, 1, '字幕烧入是明确违规，warn 也必须重生成')
  assert.equal(r.issueOnly.length, 1, '只有 issues 时也能定位')
  // 口型是可抽帧判定的物理事实（听者动嘴 / 画外音段有人张嘴），必须重生成；
  // 「看不清嘴部」验收会返回 skipped，不会误触发。
  assert.equal(r.lip.length, 1, '口型 fail 要重生成')
  assert.equal(r.audio.length, 0, '音频内容需人工听审，不重生成')
  assert.equal(r.clean.length, 0)
})

test('参考图卫生与请求侧约束已接入提交路径', () => {
  const guide = fs.readFileSync(path.join(root, 'src/services/video-reference-guide.ts'), 'utf-8')
  assert.ok(/REFERENCE_GUIDE_SIGNATURE/.test(guide), '幂等判据应是说明段真实开头')
  assert.ok(/export async function sanitizeStoryboardReferenceUrls/.test(guide), '应有单一参考图卫生入口')
  const tasks = fs.readFileSync(path.join(root, 'src/routes/tasks.ts'), 'utf-8')
  assert.ok(/sanitizeStoryboardReferenceUrls\(sb\.id/.test(tasks), '提交路径应过参考图卫生')
  // 自动重生成已移除：用户点「重新生成」同样走提交路径，卫生不丢，
  // 不应再在验收回调里另开一条重生成旁路（那样两处卫生逻辑会各自漂移）。
  const generation = fs.readFileSync(path.join(root, 'src/services/generation.ts'), 'utf-8')
  assert.doesNotMatch(generation, /sanitizeStoryboardReferenceUrls\(\s*record\.storyboardId/, '不应有验收回调里的重生成卫生旁路')
  assert.ok(/【发送约束】/.test(generation), '请求稿应带字幕硬约束')
  assert.ok(/【时长说明】/.test(generation), '短镜被拉长时应说明动作只占前 N 秒')
  const note = fs.readFileSync(path.join(root, 'src/services/video-prompt-continuity-note.ts'), 'utf-8')
  const noteBody = note.slice(note.indexOf('export function buildContinuityNote'))
  assert.ok(!/参考图用途/.test(noteBody), '承接说明正文不应再包含会被误判的片段')
})
