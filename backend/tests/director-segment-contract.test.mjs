/**
 * AI 契约自检：任务书骨架与校验 schema 必须同源。
 *
 * 背景：任务书是给 AI 看的字符串，schema 是给代码看的 zod 对象。过去两边各写一遍，
 * 于是「任务书要求返回裸段对象、schema 却要求 {segments:[...]}」——ep13 三段全部校验失败，
 * 而任何不调真实 AI 的单测都测不出来。
 *
 * 这里的测试是机械的：不看代码写得多漂亮，只验证「任务书里要求的每个字段，
 * schema 都真的接受」以及「schema 要求的每个字段，任务书都真的写了」。
 * 任何一边改了另一边没改，这里立刻失败。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = mkdtempSync(path.join(root, '.tmp-contract-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

function runTs(name, source) {
  const file = path.join(dir, `${name}.ts`)
  writeFileSync(file, source)
  return execFileSync(process.execPath, ['--import', 'tsx', file], {
    cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'],
  })
}

const contractModule = JSON.stringify(pathToFileURL(path.join(root, 'src/services/director-segment-contract.ts')).href)
const read = (relative) => readFileSync(path.join(root, relative), 'utf-8')
const automation = read('src/services/director-segment-automation.ts')
const plan = read('src/services/director-plan.ts')
const planModule = JSON.stringify(pathToFileURL(path.join(root, 'src/services/director-segment-plan.ts')).href)

test('契约骨架与 schema 同源：任务书字段 schema 全部接受', () => {
  const out = runTs('same-source', `
    import { DIRECTOR_SEGMENT_SHAPE, CINEMATOGRAPHER_SHAPE, buildSchema, describeShape, describeWrappedShape } from ${contractModule}
    // 用骨架里的类型提示当真实值填一遍：schema 必须整体通过。
    function fill(fields: any[]): any {
      const result: any = {}
      for (const f of fields) {
        if (f.object) result[f.name] = fill(f.object)
        else if (f.array) result[f.name] = [fill(f.array)]
        else if (f.items) result[f.name] = ['x']
        else result[f.name] = 'x'
      }
      return result
    }
    const director = fill(DIRECTOR_SEGMENT_SHAPE)
    const camera = fill(CINEMATOGRAPHER_SHAPE)
    const d = buildSchema(DIRECTOR_SEGMENT_SHAPE).safeParse(director)
    const c = buildSchema(CINEMATOGRAPHER_SHAPE).safeParse(camera)
    console.log(JSON.stringify({
      directorOk: d.success,
      directorIssues: d.success ? [] : d.error.issues.map(i => i.path.join('.') + ': ' + i.message),
      cameraOk: c.success,
      cameraIssues: c.success ? [] : c.error.issues.map(i => i.path.join('.') + ': ' + i.message),
      skeleton: describeShape(DIRECTOR_SEGMENT_SHAPE),
    }))
  `)
  const result = JSON.parse(out.trim())
  assert.equal(result.directorOk, true, `导演契约自相矛盾：${result.directorIssues.join('；')}`)
  assert.equal(result.cameraOk, true, `摄影契约自相矛盾：${result.cameraIssues.join('；')}`)
  // 骨架里必须真的出现关键字段，否则任务书没告诉 AI 要写什么
  for (const key of ['segmentLabel', 'space', 'positions', 'depth', 'axisSide', 'shots', 'beatIds', 'purpose', 'blocking']) {
    assert.ok(result.skeleton.includes(key), `导演任务书骨架缺少 ${key}`)
  }
})

test('任务书骨架由契约生成，不是手写字符串', () => {
  const out = runTs('generated', `
    import { readFileSync } from 'node:fs'
    import { DIRECTOR_SEGMENT_SHAPE, CINEMATOGRAPHER_SHAPE, describeShape, describeDirectorShape, describeWrappedShape } from ${contractModule}
    import { buildDirectorSegmentPrompt, buildCinematographerSegmentPrompt } from ${planModule}
    const directorPrompt = buildDirectorSegmentPrompt({
      segmentLabel: 'S01', sceneKey: 'S1', location: '坡脚', time: '黄昏', cast: ['陆昭'],
      beats: [{ beatId: 'beat-S01-1-1', kind: 'action', text: '压弹', estimatedSeconds: 3 }],
      coverageMode: '',
    })
    const plan = {
      segmentLabel: 'S01', sceneKey: 'S1',
      space: { location: '坡脚', time: '黄昏', positions: [], axisSide: 'A', screenLeft: '', screenRight: '' },
      shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], castOnScreen: ['陆昭'], purpose: 'p', blocking: 'b', cutReason: '', camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } }],
    }
    const cameraPrompt = buildCinematographerSegmentPrompt(plan as any, '')
    const source = readFileSync(${JSON.stringify(path.join(root, 'src/services/director-segment-plan.ts'))}, 'utf-8')
    console.log(JSON.stringify({
      directorHasSkeleton: directorPrompt.includes(describeDirectorShape('S01', 'S1')),
      cameraHasSkeleton: cameraPrompt.includes(describeWrappedShape('shots', CINEMATOGRAPHER_SHAPE)),
      // 任务书源码里不允许再出现手写的返回 JSON 骨架（那正是漂移的源头）
      handwritten: source.includes('返回严格 JSON：{"segmentLabel":')
        || source.includes('返回严格 JSON：{"shots":[{"shotId":"","camera"'),
    }))
  `)
  const result = JSON.parse(out.trim())
  assert.equal(result.directorHasSkeleton, true, '导演任务书必须包含契约生成的骨架')
  assert.equal(result.cameraHasSkeleton, true, '摄影任务书必须包含契约生成的骨架')
  assert.equal(result.handwritten, false, '任务书里不得再手写返回 JSON 骨架——那是漂移的源头')
})

test('宽松解析：AI 的三种外层包装都能解出同一份数据', () => {
  const out = runTs('loose', `
    import { DIRECTOR_SEGMENT_SHAPE, CINEMATOGRAPHER_SHAPE, buildSchema, looseParse } from ${contractModule}
    const seg = {
      segmentLabel: 'S01', sceneKey: 'S1',
      space: { location: '坡脚', time: '黄昏', positions: [{ name: '陆昭', kind: 'character', side: '画左', depth: 'near', note: '' }], axisSide: 'A', screenLeft: '陆昭', screenRight: '' },
      shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], castOnScreen: ['陆昭'], propsOnScreen: [], shotFunction: 'master', purpose: 'p', blocking: 'b', cutReason: '' }],
    }
    const cam = { shots: [{ shotId: 'S01-A', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' }, cutReason: '' }] }
    const dSchema = buildSchema(DIRECTOR_SEGMENT_SHAPE)
    const cSchema = buildSchema(CINEMATOGRAPHER_SHAPE)
    const dBare = looseParse(dSchema, seg, 'segments')
    const dWrapped = looseParse(dSchema, { segments: [seg] }, 'segments')
    const dArray = looseParse(dSchema, [seg], 'segments')
    const cObj = looseParse(cSchema, cam, 'shots')
    const cArray = looseParse(cSchema, cam.shots, 'shots')
    console.log(JSON.stringify({
      dBare: dBare.ok ? dBare.items.length : dBare.issues,
      dWrapped: dWrapped.ok ? dWrapped.items.length : dWrapped.issues,
      dArray: dArray.ok ? dArray.items.length : dArray.issues,
      cObj: cObj.ok ? cObj.items.length : cObj.issues,
      cArray: cArray.ok ? cArray.items.length : cArray.issues,
    }))
  `)
  const result = JSON.parse(out.trim())
  // ep13 的真实故障：AI 返回裸段对象，schema 却要求 {segments:[...]}。
  assert.equal(result.dBare, 1, '裸段对象必须能解（ep13 三段全失败就是这个）')
  assert.equal(result.dWrapped, 1, '包一层 segments 也要能解')
  assert.equal(result.dArray, 1, '直接回数组也要能解')
  assert.equal(result.cObj, 1, '摄影对象形状要能解')
  assert.equal(result.cArray, 1, '摄影裸数组要能解')
})

test('画内人物是必填合同字段：漏写被严格 schema 拒绝，自修路径才放宽', () => {
  // 回归：ep13 的 S03 有 5 个环境/细节镜没有画内人物，分镜层只能从调度文本猜，
  // 猜不出来的镜在落镜时被判「没有在场人物」。现在导演必须显式声明（没人就写 []）。
  const out = runTs('cast-required', `
    import { DIRECTOR_SEGMENT_SHAPE, buildSchema, looseParse } from ${contractModule}
    const base = {
      segmentLabel: 'S01', sceneKey: 'S1',
      space: { location: '坡脚', time: '黄昏', positions: [{ name: '陆昭', kind: 'character', side: '画左', depth: 'near', note: '' }], axisSide: 'A', screenLeft: '陆昭', screenRight: '' },
      shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], propsOnScreen: [], shotFunction: 'master', purpose: 'p', blocking: 'b', cutReason: '' }],
    }
    const withCast = { ...base, shots: [{ ...base.shots[0], castOnScreen: ['陆昭'] }] }
    const emptyCast = { ...base, shots: [{ ...base.shots[0], castOnScreen: [] }] }
    const strict = buildSchema(DIRECTOR_SEGMENT_SHAPE)
    const relaxed = buildSchema(DIRECTOR_SEGMENT_SHAPE, { relax: ['castOnScreen'] })
    const strictMissing = looseParse(strict, base, 'segments')
    const strictEmpty = looseParse(strict, emptyCast, 'segments')
    const strictDeclared = looseParse(strict, withCast, 'segments')
    const relaxedMissing = looseParse(relaxed, base, 'segments')
    console.log(JSON.stringify({
      strictMissingOk: strictMissing.ok,
      strictMissingIssues: strictMissing.ok ? '' : strictMissing.issues,
      strictEmptyOk: strictEmpty.ok,
      strictDeclaredOk: strictDeclared.ok,
      relaxedMissingOk: relaxedMissing.ok,
      relaxedKeepsOtherStrict: looseParse(relaxed, { ...base, shots: [{ ...base.shots[0], beatIds: undefined }] }, 'segments').ok,
    }))
  `)
  const result = JSON.parse(out.trim())
  assert.equal(result.strictMissingOk, false, '漏写 castOnScreen 必须被严格 schema 拒绝')
  assert.match(result.strictMissingIssues, /castOnScreen/, '报错必须点名 castOnScreen')
  assert.equal(result.strictEmptyOk, true, '画面里没人必须允许写空数组——空镜是合法镜型')
  assert.equal(result.strictDeclaredOk, true, '声明了角色名必须通过')
  assert.equal(result.relaxedMissingOk, true, '自修路径必须能解出漏写的方案（否则整段作废）')
  assert.equal(result.relaxedKeepsOtherStrict, false, '放宽只针对 castOnScreen，其它字段缺失照样报错')
})

test('宽松解析不放过真正的字段错误', () => {
  const out = runTs('loose-strict', `
    import { CINEMATOGRAPHER_SHAPE, buildSchema, looseParse } from ${contractModule}
    const schema = buildSchema(CINEMATOGRAPHER_SHAPE)
    // camera 缺 angle：宽容只针对外层包装，字段缺失必须报错并指出路径。
    const broken = [{ shotId: 'S01-A', camera: { shotSize: 'wide', movement: 'static' } }]
    const parsed = looseParse(schema, broken, 'shots')
    const notJson = looseParse(schema, null, 'shots')
    console.log(JSON.stringify({
      brokenOk: parsed.ok,
      brokenIssues: parsed.ok ? '' : parsed.issues,
      textOk: notJson.ok,
    }))
  `)
  const result = JSON.parse(out.trim())
  assert.equal(result.brokenOk, false, '字段缺失必须报错，不能因为宽松就放过')
  assert.match(result.brokenIssues, /camera\.angle/, '报错必须点名缺失字段的路径')
  assert.equal(result.textOk, false, '非 JSON 回复必须报错')
})

test('契约里的枚举与校验用的枚举一致', () => {
  const out = runTs('enums', `
    import { DIRECTOR_SEGMENT_SHAPE, CINEMATOGRAPHER_SHAPE } from ${contractModule}
    import { validateSegmentPlans, normalizeSegmentPlans } from ${planModule}
    const find = (fields: any[], name: string): string => {
      for (const f of fields) {
        if (f.name === name) return f.type
        if (f.object) { const hit = find(f.object, name); if (hit) return hit }
        if (f.array) { const hit = find(f.array, name); if (hit) return hit }
      }
      return ''
    }
    // 契约声明的枚举值，喂进真实校验：非法值必须被拒。
    const good = {
      segmentLabel: 'S01', sceneKey: 'S1',
      space: { location: '坡脚', time: '黄昏', positions: [{ name: '陆昭', side: '画左', depth: 'near', note: '' }], axisSide: 'A', screenLeft: '陆昭', screenRight: '' },
      shots: [{ shotId: 'S01-A', beatIds: ['beat-S01-1-1'], purpose: 'p', blocking: 'b', cutReason: '', camera: { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' } }],
    }
    const expected = new Map([['S01', ['beat-S01-1-1']]])
    const okIssues = validateSegmentPlans(normalizeSegmentPlans([good]), expected).filter(i => i.severity === 'error').map(i => i.ruleId)
    const bad = { ...good, shots: [{ ...good.shots[0], camera: { shotSize: 'extreme_wide', angle: 'bird_eye', movement: 'dolly_zoom' } }] }
    const badIssues = validateSegmentPlans(normalizeSegmentPlans([bad]), expected).filter(i => i.severity === 'error').map(i => i.ruleId)
    console.log(JSON.stringify({
      depthType: find(DIRECTOR_SEGMENT_SHAPE, 'depth'),
      shotSizeType: find(CINEMATOGRAPHER_SHAPE, 'shotSize'),
      angleType: find(CINEMATOGRAPHER_SHAPE, 'angle'),
      movementType: find(CINEMATOGRAPHER_SHAPE, 'movement'),
      okIssues, badIssues,
    }))
  `)
  const result = JSON.parse(out.trim())
  assert.deepEqual(result.okIssues, [], '契约声明的合法值必须通过真实校验')
  assert.ok(result.badIssues.includes('D1-SEG-CAMERA'), '契约枚举之外的值必须被校验拒绝')
  // 契约提示给 AI 的枚举必须与校验集合一致，否则 AI 写了合法值却被拒
  assert.match(result.depthType, /far\|mid\|near/)
  assert.match(result.shotSizeType, /wide\|medium\|medium_close\|close_up/)
  assert.match(result.angleType, /eye_level\|high_angle\|low_angle\|over_shoulder/)
  assert.match(result.movementType, /static\|follow\|push_in\|pull_back/)
})

test('节拍归属唯一：导演把同一节拍写进两个镜时归给第一个', () => {
  // 回归：ep13 真实运行出现 beat-S01-1-1 被 SH01 和 SH02 重复覆盖，导致 D1-SEG-BEAT-DUP 阻断。
  // 切点是导演定的，但「节拍属于哪个镜」是机械事实，不该让模型算。
  assert.match(automation, /const claimed = new Set<string>\(\)/, '必须有节拍归属去重')
  assert.match(automation, /const unique = \[\.\.\.new Set\(shot\.beatIds\)\]/, '镜内先去重')
  assert.match(automation, /\.filter\(id => beatOrder\.has\(id\) && !claimed\.has\(id\)\)/, '已归属的节拍不再给后面的镜')
  assert.match(automation, /shot\.beatIds = unique/, '归属结果写回')
})

test('段级方案落库必须带 Skill/知识上下文', () => {
  // 回归：createDirectorPlan 硬要求 context.skills.hash / knowledge.version，
  // 编排侧漏传会让段级方案在最后一步炸掉——AI 已经跑完，成果全丢。
  assert.match(automation, /context: planContext/, 'createDirectorPlan 必须传 context')
  assert.match(automation, /captureDirectorPlanContext/, '没有现成上下文时要捕获')
  assert.match(automation, /import\('\.\/director-plan-context\.js'\)/, '必须从 context 模块捕获')
})

test('审批期按 BeatSheet 校验段级方案的节拍覆盖', () => {
  // 回归：approveDirectorPlan 重新校验时漏传 segmentBeats，
  // 段级方案会被误判为「不属于本集任何剧本段」，落库成功却采用不了。
  const start = plan.indexOf('export function approveDirectorPlan')
  const body = plan.slice(start, start + 2000)
  assert.match(body, /segmentValidationOptions\(view\.episode_id, view\.document\.plan\)/,
    '审批必须走统一入口取本集段级基准（节拍 ID + 秒数 + 道具清单）')
})

test('任务书把系统决定的标识写成固定值，不给类型提示', () => {
  // 回归：只给 "string" 提示时，模型把 segmentLabel 填成「S01 碎石坡坡脚·落日将尽」，
  // 下游按标签匹配段直接失败。
  const out = runTs('literal', `
    import { describeDirectorShape } from ${contractModule}
    const skeleton = describeDirectorShape('S01', 'S1_slope_shot')
    console.log(JSON.stringify({ skeleton }))
  `)
  const { skeleton } = JSON.parse(out.trim())
  assert.match(skeleton, /"segmentLabel": "S01"/, 'segmentLabel 必须是固定字面量')
  assert.match(skeleton, /"sceneKey": "S1_slope_shot"/, 'sceneKey 必须是固定字面量')
  assert.ok(!skeleton.includes('"segmentLabel": "string"'), '不得只给类型提示')
})

test('任务书必须给原文，导演写位置与调度不能只靠节拍 ID', () => {
  assert.match(automation, /if \(!sourceExcerpts\.length\) \{/, 'D1 没有 sourceRefs 时要有兜底')
  assert.match(automation, /scene\.beats[\s\S]{0,80}\.map\(beat => String\(\(beat as any\)\.text/, '用节拍原文兜底')
})
