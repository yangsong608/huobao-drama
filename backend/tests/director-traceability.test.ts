import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-trace-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { validateDirectorPlan } = await import('../src/services/director-plan.ts')
const { renderDirectorPlanForScript } = await import('../src/services/director-plan-prompt.ts')

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

const sourceText = '## S01\n阿青把碗推到小满面前。'
const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]

function validD0(overrides: Record<string, any> = {}) {
  return {
    episodeIntent: '一碗面引出两人的信任危机。',
    episodeStructure: '起：面馆打烊；承：试探；转：拒绝；合：留钱离开。',
    scenes: [{
      sceneKey: 'S01',
      cast: ['阿青', '小满'],
      goal: '阿青希望小满吃面',
      result: '两人关系出现裂痕',
      sourceRefs,
    }],
    keyBeats: [{ beatId: 'B1', text: '小满拒绝吃面', sourceRefs }],
    keyShots: [
      { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立空间', sourceRefs },
      { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '关系对峙', sourceRefs },
      { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '情绪反应', sourceRefs },
    ],
    ...overrides,
  }
}

function validateD0(plan: Record<string, any>) {
  return validateDirectorPlan('preproduction', plan, { sourceText, sourceLength: sourceText.length })
}

function derivation(overrides: Record<string, any> = {}) {
  return {
    kind: 'dialogue',
    sourceRefs,
    result: '小满把碗推回去，说“我不饿”。',
    reason: '把原文动作转为可拍台词，保留拒绝含义。',
    target: { beatId: 'B1' },
    ...overrides,
  }
}

test('合法改写依据（源文→结果→理由）可让无逐字来源的关键 Beat 通过门禁', () => {
  const plan = validD0({
    keyBeats: [{ beatId: 'B1', text: '小满把碗推回去，说“我不饿”。' }],
    derivations: [derivation()],
  })
  const result = validateD0(plan)
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId === 'D0-TRACE'), false)
})

test('关键 Beat 既无逐字 sourceRefs 也无改写依据时阻断', () => {
  const plan = validD0({
    keyBeats: [{ beatId: 'B1', text: '小满情绪爆发' }],
  })
  const result = validateD0(plan)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D0-TRACE' && issue.severity === 'error'))
})

test('改写依据缺 result/reason 时阻断', () => {
  const plan = validD0({
    keyBeats: [{ beatId: 'B1', text: '小满把碗推回去' }],
    derivations: [derivation({ result: '', reason: '' })],
  })
  const result = validateD0(plan)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D0-DERIV' && /缺少 result/.test(issue.message)))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D0-DERIV' && /缺少 reason/.test(issue.message)))
})

test('改写依据的源文必须是当前剧本中的逐字片段', () => {
  const plan = validD0({
    keyBeats: [{ beatId: 'B1', text: '小满把碗推回去' }],
    derivations: [derivation({ sourceRefs: [{ text: '阿青拔出手枪。' }] })],
  })
  const result = validateD0(plan)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D0-DERIV' && /不在当前源文中/.test(issue.message)))
})

test('改写依据 target 指向不存在的 Beat 时给出审阅警告', () => {
  const plan = validD0({
    keyBeats: [{ beatId: 'B1', text: '小满把碗推回去' }],
    derivations: [derivation({ target: { beatId: 'B9' } })],
  })
  const result = validateD0(plan)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D0-DERIV' && issue.severity === 'warning' && /Beat B9/.test(issue.message)))
})

test('已批准的改写依据进入剧本改写硬约束', () => {
  const view = {
    id: 1,
    version: 2,
    plan_hash: 'hash',
    document: {
      plan: validD0({
        keyBeats: [{ beatId: 'B1', text: '小满把碗推回去' }],
        derivations: [derivation()],
      }),
    },
  } as any
  const rendered = renderDirectorPlanForScript(view)
  assert.match(rendered, /已批准的改写依据/)
  assert.match(rendered, /小满把碗推回去/)
  assert.match(rendered, /保留拒绝含义/)
  assert.match(rendered, /目标=B1/)
})

test('D1 同样校验改写依据的完整性', () => {
  const d0 = validD0()
  const d1 = {
    coverageLadder: { establishing: 1, master: 1, ots: 2, reaction: 1 },
    scenes: [{ sceneKey: 'S01', beatIds: ['B1'], sourceRefs }],
    keyShots: [{
      directorShotId: 'D1-SH01',
      sourceD0ShotId: 'D0-SH01',
      sceneKey: 'S01',
      beatIds: ['B1'],
      purpose: '建立空间',
      sourceRefs,
    }],
    derivations: [derivation({ reason: '' })],
  }
  const result = validateDirectorPlan('production', d1, { sourceText, sourceLength: sourceText.length, d0Plan: d0 })
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-DERIV' && /缺少 reason/.test(issue.message)))
})