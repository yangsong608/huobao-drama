import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-action-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { validateDirectorPlan } = await import('../src/services/director-plan.ts')

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

const sourceText = '## S01\n阿青逼近小满，小满抬手格挡，两人在面馆里扭打。'
const sourceRefs = [{ text: '阿青逼近小满，小满抬手格挡，两人在面馆里扭打。' }]

function validD0() {
  return {
    episodeIntent: '一碗面引出冲突。',
    episodeStructure: '起：逼近；转：扭打；合：挣脱。',
    scenes: [{
      sceneKey: 'S01',
      cast: ['阿青', '小满'],
      goal: '阿青逼问',
      result: '小满挣脱',
      sourceRefs,
    }],
    keyBeats: [{ beatId: 'B1', text: '两人扭打', sourceRefs }],
    keyShots: [
      { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立冲突', sourceRefs },
      { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '接触', sourceRefs },
      { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '结果', sourceRefs },
    ],
  }
}

function d1Base(overrides: Record<string, any> = {}) {
  return {
    coverageLadder: { establishing: 1, master: 1, ots: 1, reaction: 1 },
    scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'], beatIds: ['B1'], sourceRefs }],
    keyShots: [{
      directorShotId: 'D1-SH01',
      sourceD0ShotId: 'D0-SH01',
      sceneKey: 'S01',
      beatIds: ['B1'],
      purpose: '冲突主动作',
      sourceRefs,
    }],
    ...overrides,
  }
}

function event(phase: string, overrides: Record<string, any> = {}) {
  return {
    phase,
    description: `${phase} 动作`,
    sourceRefs,
    positions: '画面左 → 中景',
    direction: '向右推进',
    speed: '快',
    stateBefore: '对峙',
    stateAfter: '推进/受击',
    cuttableAt: '动作落点',
    ...overrides,
  }
}

function coverage(type: string, overrides: Record<string, any> = {}) {
  return { type, shotRef: 'D1-SH01', purpose: `${type} 覆盖`, ...overrides }
}

function fightChain(overrides: Record<string, any> = {}) {
  return {
    actionId: 'A1',
    kind: 'fight',
    sceneKey: 'S01',
    participants: ['阿青', '小满'],
    events: [
      event('setup'),
      event('contact'),
      event('turn'),
      event('result'),
      event('reaction'),
    ],
    coverage: [
      coverage('main'),
      coverage('geography'),
      coverage('reaction', { participant: '阿青' }),
      coverage('reaction', { participant: '小满' }),
      coverage('insert'),
      coverage('slow_motion'),
      coverage('vfx'),
      coverage('crowd'),
    ],
    safety: '空手对练，护具齐全',
    sfx: ['击打'],
    vfx: ['汗珠'],
    ...overrides,
  }
}

function validateD1(plan: Record<string, any>) {
  return validateDirectorPlan('production', plan, {
    sourceText,
    sourceLength: sourceText.length,
    d0Plan: validD0(),
  })
}

test('完整动作戏事件链通过 D1 门禁', () => {
  const result = validateD1(d1Base({ actionChains: [fightChain()] }))
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId.startsWith('D1-ACTION') && issue.severity === 'error'), false)
})

test('动作链缺少结果/接触事件时阻断', () => {
  const chain = fightChain({
    events: [event('setup'), event('reaction')],
  })
  const result = validateD1(d1Base({ actionChains: [chain] }))
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-ACTION' && /缺少 result/.test(issue.message)))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-ACTION' && /contact\/turn/.test(issue.message)))
})

test('动作链缺少主动作覆盖时阻断', () => {
  const chain = fightChain({
    coverage: [coverage('geography'), coverage('reaction'), coverage('insert')],
  })
  const result = validateD1(d1Base({ actionChains: [chain] }))
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-ACTION' && /缺少主动作覆盖/.test(issue.message)))
})

test('动作链缺少双方反应/全景/插入/安全边界时给出审阅警告', () => {
  const chain = fightChain({
    coverage: [coverage('main')],
    safety: '',
  })
  const result = validateD1(d1Base({ actionChains: [chain] }))
  const messages = result.issues.map(issue => issue.message).join('\n')
  assert.match(messages, /缺少双方反应覆盖/)
  assert.match(messages, /缺少全景地理/)
  assert.match(messages, /缺少细节插入/)
  assert.match(messages, /缺少安全边界/)
})

test('完整比赛动作链（比分/回合/器材/边界）通过 D1 门禁', () => {
  const chain = fightChain({
    kind: 'sport',
    score: '11:9',
    round: '第 3 局',
    equipment: ['球拍', '球'],
    boundary: '边线与球台',
  })
  const result = validateD1(d1Base({ actionChains: [chain] }))
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId === 'D1-ACTION-SPORT'), false)
})

test('比赛动作链缺比分/回合/器材/边界时给出警告', () => {
  const chain = fightChain({
    kind: 'sport',
    score: '',
    round: '',
    equipment: [],
    boundary: '',
  })
  const result = validateD1(d1Base({ actionChains: [chain] }))
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-ACTION-SPORT' && /score/.test(issue.message)))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-ACTION-SPORT' && /equipment/.test(issue.message)))
})

test('普通对话不要求动作链，也不会被动作规则误伤', () => {
  const result = validateD1(d1Base())
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId.startsWith('D1-ACTION')), false)
})

test('普通动作无依据扩展慢镜/特效时给出警告', () => {
  const chain = fightChain({
    kind: 'other',
    coverage: [coverage('main'), coverage('geography'), coverage('reaction'), coverage('insert'), coverage('slow_motion'), coverage('vfx')],
  })
  const result = validateD1(d1Base({ actionChains: [chain] }))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-ACTION-EXPAND' && /普通动作/.test(issue.message)))
})