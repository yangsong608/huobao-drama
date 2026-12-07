/**
 * 回归测试（修复方案阶段 6.1）：crowd 自修收口到落库函数，
 * AI 岗位工具路径与自动化路径共享——调用方忘记自修时落库函数兜底。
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
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/sound-plan-contract.ts')).href
  const toolUrl = pathToFileURL(path.join(root, 'src/agents/tools/sound-plan-tools.ts')).href
  const script = `
    import { reconcileSoundPlanSummaryCues } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-crowd-reconcile.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('summary 声明不设 crowd 时，cues 里的 crowd 被移除并留痕', () => {
  const output = runTs(`
    const draft = {
      summary: '全片在场者仅为具名角色，剧本与分镜均无群众在场，故不设 crowd 线索',
      cues: [
        { kind: 'crowd', unitKey: 'c1', description: '人群嘈杂、儿童笑闹' },
        { kind: 'ambience', unitKey: 'a1', description: '风声' },
      ],
    };
    const r = reconcileSoundPlanSummaryCues(draft);
    console.log(JSON.stringify({ kinds: r.cues.map(c => c.kind), summaryHasNote: /系统自修/.test(r.summary || '') }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.ok(!r.kinds.includes('crowd'), 'crowd 线索应被移除')
  assert.ok(r.kinds.includes('ambience'), '其它线索保留')
  assert.ok(r.summaryHasNote, '应留痕')
})

test('summary 没声明删除时不干预；移除后为空也不干预', () => {
  const output = runTs(`
    const neutral = { summary: '本场有群众在场', cues: [{ kind: 'crowd', unitKey: 'c1' }] };
    const onlyCrowd = { summary: '不设 crowd', cues: [{ kind: 'crowd', unitKey: 'c1' }] };
    console.log(JSON.stringify({
      neutral: reconcileSoundPlanSummaryCues(neutral).cues.length,
      onlyCrowd: reconcileSoundPlanSummaryCues(onlyCrowd).cues.length,
    }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(r.neutral, 1, '没声明删除时不动')
  assert.equal(r.onlyCrowd, 1, '移除后为空时不动，避免空计划')
})

test('落库函数内部调用自修（两条路径共享）', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/sound-plan-contract.ts'), 'utf-8')
  assert.ok(/const input = inputSchema\.parse\(reconciledRaw\)/.test(src), 'saveSoundPlanFromDocument 应解析自修后的数据')
  assert.ok(/reconcileSoundPlanSummaryCues\(rawObject/.test(src), '落库函数内部应调用自修')
  const automation = fs.readFileSync(path.join(root, 'src/services/crew-sound-plan-automation.ts'), 'utf-8')
  assert.ok(automation.includes('export { reconcileSoundPlanSummaryCues }'), 'automation 应 re-export 兼容旧调用')
})
