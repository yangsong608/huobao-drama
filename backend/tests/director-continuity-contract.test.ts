import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-continuity-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { validateDirectorPlan } = await import('../src/services/director-plan.ts')

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

const sourceText = '## S01\n阿青把碗推到小满面前，小满抬手挡开。'
const sourceRefs = [{ text: '阿青把碗推到小满面前，小满抬手挡开。' }]

function validD0() {
  return {
    episodeIntent: '一碗面引出信任危机。',
    episodeStructure: '起：推碗；转：挡开；合：裂痕。',
    scenes: [{
      sceneKey: 'S01',
      cast: ['阿青', '小满'],
      goal: '阿青试探',
      result: '小满挡开',
      sourceRefs,
    }],
    keyBeats: [{ beatId: 'B1', text: '小满挡开', sourceRefs }],
    keyShots: [
      { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立', sourceRefs },
      { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '反应', sourceRefs },
      { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '结果', sourceRefs },
    ],
  }
}

function d1Base(overrides: Record<string, any> = {}) {
  return {
    coverageLadder: { establishing: 1, master: 1, ots: 1, reaction: 1 },
    scenes: [{ sceneKey: 'S01', cast: ['阿青', '小满'], beatIds: ['B1'], sourceRefs }],
    keyShots: [
      {
        directorShotId: 'D1-SH01',
        sourceD0ShotId: 'D0-SH01',
        sceneKey: 'S01',
        beatIds: ['B1'],
        purpose: '推碗',
        sourceRefs,
      },
      {
        directorShotId: 'D1-SH02',
        sourceD0ShotId: 'D0-SH02',
        sceneKey: 'S01',
        beatIds: ['B1'],
        purpose: '挡开',
        sourceRefs,
      },
    ],
    ...overrides,
  }
}

function state(overrides: Record<string, string> = {}) {
  return {
    pose: '站立',
    screenPosition: '画面左',
    gaze: '看向对方',
    orientation: '面向右',
    wardrobe: '深色外套',
    heldProp: '碗',
    propHand: '右手',
    propState: '完好',
    lighting: '暖黄',
    weather: '室内',
    timeOfDay: '夜',
    doors: '左侧门关闭',
    landmarks: '吧台在后景',
    extras: '无',
    vfx: '无',
    speed: '常速',
    injuries: '无',
    ...overrides,
  }
}

function continuity(shotRef: string, entry: any, exit: any, changes: any[] = [], sceneKey = 'S01') {
  return { shotRef, sceneKey, entry, exit, changes }
}

function validateD1(plan: Record<string, any>) {
  return validateDirectorPlan('production', plan, {
    sourceText,
    sourceLength: sourceText.length,
    d0Plan: validD0(),
  })
}

test('相邻镜头状态稳定时通过 D1 门禁', () => {
  const plan = d1Base({
    continuityStates: [
      continuity('D1-SH01', state(), state()),
      continuity('D1-SH02', state(), state()),
    ],
  })
  const result = validateD1(plan)
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId.startsWith('D1-CONT') && issue.severity === 'error'), false)
})

test('相邻镜头状态变化未链接剧本事件时阻断', () => {
  const plan = d1Base({
    continuityStates: [
      continuity('D1-SH01', state(), state()),
      continuity('D1-SH02', state({ pose: '倒地', injuries: '右臂擦伤' }), state({ pose: '倒地', injuries: '右臂擦伤' })),
    ],
  })
  const result = validateD1(plan)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT-STATE' && /pose/.test(issue.message)))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT-STATE' && /injuries/.test(issue.message)))
})

test('有剧本事件、源文、理由和分级的状态变化通过', () => {
  const plan = d1Base({
    continuityStates: [
      continuity('D1-SH01', state(), state()),
      continuity('D1-SH02', state({ pose: '倒地' }), state({ pose: '倒地' }), [{
        changedFields: ['pose'],
        eventRef: 'B1',
        sourceRefs,
        reason: '小满挡开后失去平衡',
        resolution: 'manual',
      }]),
    ],
  })
  const result = validateD1(plan)
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId === 'D1-CONT-STATE'), false)
})

test('状态变化缺少源文证据/事件/理由时阻断', () => {
  const plan = d1Base({
    continuityStates: [
      continuity('D1-SH01', state(), state()),
      continuity('D1-SH02', state({ pose: '倒地' }), state({ pose: '倒地' }), [{
        changedFields: ['pose'],
        eventRef: '',
        sourceRefs: [],
        reason: '',
        resolution: 'auto',
      }]),
    ],
  })
  const result = validateD1(plan)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT-SOURCE'))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT' && /没有链接剧本事件/.test(issue.message)))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT' && /缺少 reason/.test(issue.message)))
})

test('缺少 entry/exit 时给人工确认警告，不误报未声明变化', () => {
  const plan = d1Base({
    continuityStates: [
      continuity('D1-SH01', state(), state()),
      continuity('D1-SH02', undefined, undefined),
    ],
  })
  const result = validateD1(plan)
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT-MISSING' && /D1-SH02/.test(issue.message)))
  assert.equal(result.issues.some(issue => issue.ruleId === 'D1-CONT-STATE'), false)
})

test('未知 shotRef 时阻断', () => {
  const plan = d1Base({
    continuityStates: [continuity('D1-SH99', state(), state())],
  })
  const result = validateD1(plan)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'D1-CONT' && /不存在的关键镜头/.test(issue.message)))
})

test('未声明 continuityStates 的普通计划不产生连续性错误', () => {
  const result = validateD1(d1Base())
  assert.equal(result.gate.passed, true, JSON.stringify(result.issues))
  assert.equal(result.issues.some(issue => issue.ruleId.startsWith('D1-CONT')), false)
})