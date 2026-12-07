/**
 * 回归测试：模型不调用保存工具时的交付兜底。
 * 1) 模型把计划写在回复正文/代码围栏里 → 服务端要能解析出来
 * 2) D1 缺 sourceD0ShotId / 镜头 ID 与 D0 重名 → 归一化后仍可保存
 * 纯函数验证，用 tsx 子进程加载 TS 源码。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function runTs(code) {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/director-plan-fallback.ts')).href
  const script = `
    import { plansFromAgentText, normalizeSalvagedPlan } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-fallback-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('模型回复里的计划 JSON 能被解析（含前后说明文字与代码围栏）', () => {
  const output = runTs(`
    const text = [
      '好的，下面是本集的导演拍摄方案，请查收。',
      '\`\`\`json',
      JSON.stringify({ scenes: [{ sceneKey: 'S1' }], keyShots: [{ directorShotId: 'D1-1', sceneKey: 'S1', purpose: '建立' }] }),
      '\`\`\`',
      '如需调整请告诉我。',
    ].join('\\n');
    const plans = plansFromAgentText(text);
    console.log(JSON.stringify({ count: plans.length, shots: plans[0]?.keyShots?.length ?? 0 }));
  `)
  const result = JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(result.count, 1)
  assert.equal(result.shots, 1)
})

test('纯文字回复不会伪造计划', () => {
  const output = runTs(`
    console.log(JSON.stringify({ count: plansFromAgentText('我已经完成了本集导演计划，请查看页面。').length }));
  `)
  assert.equal(JSON.parse(output.trim().split('\n').at(-1)).count, 0)
})

test('D1 缺 sourceD0ShotId 时按 D0 顺序补齐且镜头 ID 不重复', () => {
  const output = runTs(`
    const d0 = { scenes: [{ sceneKey: 'S1', beatIds: ['B1'] }], keyShots: [{ directorShotId: 'D0-01-SH1', sceneKey: 'S1' }, { directorShotId: 'D0-01-SH2', sceneKey: 'S1' }] };
    const plan = { scenes: [{ sceneKey: 'S1' }], keyShots: [{ directorShotId: 'D0-01-SH1', sceneKey: 'S1' }, { sceneKey: 'S1' }] };
    const normalized = normalizeSalvagedPlan(plan, 'production', d0);
    console.log(JSON.stringify({
      ids: normalized.keyShots.map(shot => shot.directorShotId),
      sources: normalized.keyShots.map(shot => shot.sourceD0ShotId),
      beats: normalized.keyShots.map(shot => shot.beatIds?.[0] || null),
      sceneBeats: normalized.scenes[0].beatIds,
    }));
  `)
  const result = JSON.parse(output.trim().split('\n').at(-1))
  assert.deepEqual(result.sources, ['D0-01-SH1', 'D0-01-SH2'])
  assert.equal(new Set(result.ids).size, result.ids.length)
  assert.ok(result.ids.every(id => id.startsWith('D1-')))
  assert.deepEqual(result.sceneBeats, ['B1'])
  assert.deepEqual(result.beats, ['B1', 'B1'])
})
