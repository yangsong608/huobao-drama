/**
 * 回归测试：群众在场依据的唯一判定 + summary 交付声明净化。
 *
 * 真实缺陷（ep11 / ep10 / ep9 声音计划）：
 * 1. 系统兜底用宽泛关键词扫场景文本，「摊开双手」命中「摊」→ 凭空补 crowd，
 *    与 summary「不设 crowd 线索」自相矛盾。
 * 2. summary 声称「对白逐字沿用剧本原文」，但声音计划没有 dialogue 线索，
 *    对白由配音环节交付。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function runTs(code) {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/sound-plan-crowd.ts')).href
  const designUrl = pathToFileURL(path.join(root, 'src/services/storyboard-sound-design.ts')).href
  const script = `
    import {
      deriveCrowdEvidence,
      crowdCueSupported,
      filterUnsupportedCrowd,
      sanitizeSoundPlanSummary,
      summaryDeclaresNoCrowd,
    } from '${moduleUrl}';
    import { ensureSceneSoundLayers } from '${designUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-crowd-evidence.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 120000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const lastLine = (output) => JSON.parse(output.trim().split('\n').at(-1))

test('「摊开双手」不构成群众在场依据；明确人群在场才成立', () => {
  const output = runTs(`
    const shots = [
      { shotId: 'S01-01', sceneLabel: 'S01', sourceExcerpt: '郑铎把望远镜摘下来挂到脖子上，两只手摊开在身侧。' },
      { shotId: 'S01-02', sceneLabel: 'S01', sourceExcerpt: '陆昭半跪着，枪托抵在肩窝。' },
      { shotId: 'S02-01', sceneLabel: 'S02', sourceExcerpt: '镇口挤满了看热闹的人，围成一圈。' },
    ];
    const evidence = deriveCrowdEvidence({ script: '', shots });
    console.log(JSON.stringify({
      first: evidence.byShot.get('S01-01'),
      second: evidence.byShot.get('S01-02'),
      third: evidence.byShot.get('S02-01'),
      supported: crowdCueSupported(evidence, 'S01-01', 'S01-02'),
      supportedWithCrowd: crowdCueSupported(evidence, 'S01-01', 'S02-01'),
    }));
  `)
  const r = lastLine(output)
  assert.deepEqual(r.first, [], '摊开双手不是群众在场')
  assert.deepEqual(r.second, [], '无群众主体词')
  assert.ok(r.third.length > 0, '明确的群众主体才构成依据')
  assert.equal(r.supported, false, 'S01 全场无依据，crowd 不成立')
  assert.equal(r.supportedWithCrowd, true, '区间内有依据才成立')
})

test('否定表达与台词里的「众人」都不构成依据', () => {
  const output = runTs(`
    const shots = [
      { shotId: 'S01-01', sceneLabel: 'S01', sourceExcerpt: '坡脚空无一人，四下无人。' },
      { shotId: 'S01-02', sceneLabel: 'S01', sourceExcerpt: '△ 远处没有人群。' },
      { shotId: 'S01-03', sceneLabel: 'S01', sourceExcerpt: '郑铎（摊开双手）：你们众人别管我。' },
    ];
    const script = [
      '## S01 | 外景 · 碎石坡坡脚 | 落日',
      '△ 坡脚空无一人。',
      '郑铎（慢吞吞地）：你们众人别管我。',
    ].join('\\n');
    const evidence = deriveCrowdEvidence({ script, shots });
    console.log(JSON.stringify({
      first: evidence.byShot.get('S01-01'),
      second: evidence.byShot.get('S01-02'),
      third: evidence.byShot.get('S01-03'),
    }));
  `)
  const r = lastLine(output)
  assert.deepEqual(r.first, [], '否定表达不构成依据')
  assert.deepEqual(r.second, [], '「没有人群」不构成依据')
  assert.deepEqual(r.third, [], '台词里的「众人」不构成在场依据')
})

test('summary 声明不设 crowd 时，cues 里的 crowd 被移除；无声明但无依据同样移除', () => {
  const output = runTs(`
    const evidence = deriveCrowdEvidence({ script: '', shots: [{ shotId: 'S01-01', sceneLabel: 'S01', sourceExcerpt: '陆昭半跪着。' }] });
    const cues = [
      { kind: 'crowd', planShotId: 'S01-01', toPlanShotId: 'S01-01' },
      { kind: 'ambience', planShotId: 'S01-01', toPlanShotId: 'S01-01' },
    ];
    console.log(JSON.stringify({
      declared: filterUnsupportedCrowd(cues, { evidence, declaresNoCrowd: true }).removed.length,
      undeclared: filterUnsupportedCrowd(cues, { evidence, declaresNoCrowd: false }).removed.length,
      keptKinds: filterUnsupportedCrowd(cues, { evidence, declaresNoCrowd: true }).kept.map(c => c.kind),
      declares: summaryDeclaresNoCrowd('剧本与分镜均无群众/人群在场依据，故不设 crowd 线索'),
      neutral: summaryDeclaresNoCrowd('本场有群众在场'),
    }));
  `)
  const r = lastLine(output)
  assert.equal(r.declared, 1)
  assert.equal(r.undeclared, 1, '没有依据的 crowd 同样移除，不依赖 summary 声明')
  assert.deepEqual(r.keptKinds, ['ambience'])
  assert.equal(r.declares, true)
  assert.equal(r.neutral, false)
})

test('summary 只剥离「交付逐字对白」的声明，其余内容保留且幂等', () => {
  const output = runTs(`
    const raw = '全片仅具名角色在场，故不设 crowd 线索；对白逐字沿用剧本原文，不新增、不改写，所有对白时间窗内压低环境与音乐；跨镜以风声作声音桥。';
    const first = sanitizeSoundPlanSummary(raw);
    const second = sanitizeSoundPlanSummary(first.summary);
    console.log(JSON.stringify({
      changed: first.changed,
      summary: first.summary,
      idempotent: !second.changed && second.summary === first.summary,
      keepsCrowdNote: /不设 crowd 线索/.test(first.summary),
      keepsBridge: /跨镜以风声作声音桥/.test(first.summary),
      keepsDucking: /对白时间窗内压低环境与音乐/.test(first.summary),
      noVerbatimClaim: !/对白逐字沿用剧本原文/.test(first.summary),
      neutral: sanitizeSoundPlanSummary('环境声铺底，音效避让对白窗。').changed,
    }));
  `)
  const r = lastLine(output)
  assert.equal(r.changed, true)
  assert.equal(r.noVerbatimClaim, true, '越权声明必须剥离')
  assert.ok(r.keepsCrowdNote && r.keepsBridge && r.keepsDucking, '无关内容必须保留')
  assert.equal(r.idempotent, true, '重复自愈不得叠加留痕')
  assert.equal(r.neutral, false, '没有越权声明时不动')
})

test('系统兜底不再凭空补 crowd', () => {
  const output = runTs(`
    const shots = [
      { storyboardNumber: 1, sceneId: 1, location: 'S01', time: null, atmosphere: null, description: '郑铎把两只手摊开在身侧。' },
      { storyboardNumber: 2, sceneId: 1, location: 'S01', time: null, atmosphere: null, description: '陆昭半跪着。' },
    ];
    const added = ensureSceneSoundLayers(shots, [], 'post');
    console.log(JSON.stringify({ kinds: added.map(c => c.kind), ambience: added.find(c => c.kind === 'ambience')?.description || '' }));
  `)
  const r = lastLine(output)
  assert.ok(!r.kinds.includes('crowd'), '兜底不得补 crowd')
  assert.ok(r.kinds.includes('ambience'), '环境层兜底仍然保留')
  assert.ok(!/人群|群众|叫卖|笑闹/.test(r.ambience), '兜底环境声不得断言群众在场')
})

test('写入与读取两条路径都接入同一判定', () => {
  const contract = fs.readFileSync(path.join(root, 'src/services/sound-plan-contract.ts'), 'utf-8')
  assert.ok(/filterUnsupportedCrowd\(designCues/.test(contract), '落库函数应按依据过滤 crowd')
  assert.ok(/sanitizeSoundPlanSummary\(input\.summary/.test(contract), '落库函数应净化 summary 交付声明')
  assert.ok(/export function healedSoundPlanRow/.test(contract), '应提供读取期自愈入口')
  const audio = fs.readFileSync(path.join(root, 'src/services/sound-plan-audio.ts'), 'utf-8')
  assert.ok(/healSoundPlanForRead/.test(audio), '抽屉与生成应走读取期自愈')
  const generation = fs.readFileSync(path.join(root, 'src/services/sound-plan-generation.ts'), 'utf-8')
  assert.ok(/unsupportedCrowdReason/.test(generation), '生成与入轨应拒绝无依据 crowd')
})
