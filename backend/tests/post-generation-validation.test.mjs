/**
 * 回归测试：成片验收出现可判定的硬伤时，只记录「建议重生成」，不自动重出。
 *
 * 旧行为（2026-12-07 前）：发现景别/运镜 fail 就直接调 generateVideo 重出一次，
 * 用户点一次生成会拿到两个视频，且每次多烧一份出片额度。
 * 新行为：写 acceptance_pending_review 留痕，由前端提示、用户确认后走正常生成链路。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function loadModule(name) {
  return pathToFileURL(path.join(root, `src/services/${name}.ts`)).href
}

function runTs(code) {
  const script = `
    import { cameraFactFailureReasons } from '${loadModule('post-generation-validation')}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-postgen-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const BASE = {
  id: 1, storyboard_id: 301, verdict: 'fail', checks: [], issues: [], evidence: [],
  audio: null, model: 'm', provider: 'p', video_url: 'v', created_at: '',
}

test('景别/运镜/口型 fail 计入重生成建议，音频与其它项不计入', () => {
  const output = runTs(`
    const base = ${JSON.stringify(BASE)};
    const camera = { ...base, checks: [{ key: 'camera_motion', label: '运镜', verdict: 'fail', detail: '后拉未发生' }] };
    const size = { ...base, issues: [{ code: 'accept_shot_size', severity: 'error', message: '全景拍成中景' }] };
    const lip = { ...base, checks: [{ key: 'lip', label: '口型', verdict: 'fail', detail: '听者跟着动嘴' }] };
    const audio = { ...base, checks: [{ key: 'audio', label: '声音', verdict: 'fail', detail: '台词窗静音' }] };
    const subtitle = { ...base, checks: [{ key: 'subtitle', label: '字幕烧入', verdict: 'warn', detail: '底部烧字' }] };
    console.log(JSON.stringify({
      camera: cameraFactFailureReasons(camera),
      size: cameraFactFailureReasons(size),
      lip: cameraFactFailureReasons(lip),
      audio: cameraFactFailureReasons(audio),
      subtitle: cameraFactFailureReasons(subtitle),
    }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.ok(r.camera.some(x => x.includes('后拉未发生')), '运镜 fail 应识别')
  assert.ok(r.size.some(x => x.includes('全景拍成中景')), '景别 issue 应识别')
  assert.ok(r.lip.some(x => x.includes('听者跟着动嘴')), '口型 fail 应识别')
  // 音频内容需要人工听审，不进重生成建议。
  assert.equal(r.audio.length, 0, '音频 fail 不应触发重生成建议')
  // 字幕烧入在验收里常判 warn，但它是明确违规，必须提示。
  assert.ok(r.subtitle.some(x => x.includes('底部烧字')), '字幕烧入 warn 应识别')
})

test('只写留痕，不调生成：模块内不得出现 generateVideo / forceNew', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/post-generation-validation.ts'), 'utf-8')
  assert.ok(src.includes("PENDING_REGENERATE_CODE = 'acceptance_pending_review'"), '必须有待确认标记')
  assert.doesNotMatch(src, /generateVideo\s*\(/, '验收回调不得直接调生成')
  assert.doesNotMatch(src, /forceNew:\s*true/, '验收回调不得自己造重生成参数')
  assert.doesNotMatch(src, /regenerate\s*:/, '不应再有 regenerate 注入')
  assert.ok(/errorMsg: safeReason\(reason\)/.test(src), '写 error_msg 留痕')
})

test('generation.ts 挂的是建议回调，且只有一处', () => {
  const gen = fs.readFileSync(path.join(root, 'src/services/generation.ts'), 'utf-8')
  const advisor = gen.match(/makeAcceptanceAdvisor\(/g) || []
  const legacy = gen.match(/makeAutoRegenerateHandler\(/g) || []
  assert.equal(advisor.length, 1, '建议回调只能挂一处')
  assert.equal(legacy.length, 0, '旧自动重生成入口必须移除')
  assert.ok(/queueAcceptance\(record\.storyboardId, \{ onReport \}\)/.test(gen), '回调应传给自动验收')
})
