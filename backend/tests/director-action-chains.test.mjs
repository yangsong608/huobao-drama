/**
 * 动作链解析回归：武术/特效场次。
 *
 * 真实 D1 模型常输出：
 *   { chainId, type: "武术对决", coverage: { main: ["D1S03"], reaction: { 沈砚: ["D1S02"] }, vfxSlowmo: [...] }, safetyBoundary }
 * 旧解析只认 actionId/kind 英文枚举/{key:"文字"}，导致覆盖全丢、动作链被判“没有动作覆盖”，
 * 计划无法采用。这里锁定这些真实写法的无损解析。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const chainsUrl = pathToFileURL(path.join(root, 'src/services/director-plan-action-chains.ts')).href
const shotNeedsUrl = pathToFileURL(path.join(root, 'src/services/crew-specialist-automation.ts')).href

function runTs(script) {
  const tmp = path.join(here, `.tmp-action-chains-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const rawChain = {
  chainId: 'AC-S01',
  type: '武术对决',
  sceneKey: 'S01-石桥桥头-雨夜',
  events: [
    { phase: 'setup', description: '黑衣逼近', participants: ['沈砚', '黑衣人'], sourceRefs: [{ text: '黑衣人自桥尾逼近' }] },
    { phase: 'contact', description: '剑刺空，刀横扫', participants: ['沈砚', '黑衣人'], cuttableAt: '刀路扫过' },
    { phase: 'result', description: '气劲震退三步', participants: ['黑衣人'], cuttableAt: '水幕落下' },
  ],
  coverage: {
    main: ['D1S03', 'D1S05'],
    geography: ['D1S01'],
    reaction: { 沈砚: ['D1S02'], 黑衣人: ['D1S04', 'D1S09'] },
    insert: ['D1S07'],
    vfxSlowmo: ['D1S06'],
  },
  vfx: ['刀剑相抵火星炸开', '掌心气劲爆开', '雨水掀成半环水幕'],
  sfx: ['金铁交鸣', '雨水爆散'],
  safetyBoundary: '无群演；火星与水幕为后期合成，不遮挡人物面部与刀剑交点',
}

test('chainId / 中文 type / 事件内参与者 / 覆盖映射都能无损解析', () => {
  const out = JSON.parse(runTs(`
    import { normalizeDirectorActionChains } from ${JSON.stringify(chainsUrl)}
    const raw = ${JSON.stringify(rawChain)}
    console.log(JSON.stringify(normalizeDirectorActionChains([raw])))
  `))
  const chain = out[0]
  assert.equal(chain.actionId, 'AC-S01')
  assert.equal(chain.kind, 'fight')
  assert.deepEqual(chain.participants, ['沈砚', '黑衣人'])
  assert.equal(chain.safety, rawChain.safetyBoundary)
  assert.deepEqual(chain.vfx, rawChain.vfx)

  const byType = (type) => chain.coverage.filter(item => item.type === type)
  assert.deepEqual(byType('main').map(item => item.shotRef), ['D1S03', 'D1S05'])
  assert.deepEqual(byType('geography').map(item => item.shotRef), ['D1S01'])
  assert.deepEqual(byType('insert').map(item => item.shotRef), ['D1S07'])
  assert.deepEqual(byType('slow_motion').map(item => item.shotRef), ['D1S06'])
  const reactions = byType('reaction')
  assert.equal(reactions.length, 3)
  assert.deepEqual(reactions.map(item => `${item.participant}:${item.shotRef}`), [
    '沈砚:D1S02',
    '黑衣人:D1S04',
    '黑衣人:D1S09',
  ])
})

test('武打安全边界写在 boundary 时不能被丢掉', () => {
  const out = JSON.parse(runTs(`
    import { normalizeDirectorActionChains } from ${JSON.stringify(chainsUrl)}
    const raw = [
      { chainId: 'AC-S01', kind: 'fight', boundary: '刀锋不贴颈，退步沿桥面轴线',
        events: [{ phase: 'setup', description: '起势' }] },
      { chainId: 'AC-S02', kind: 'sport', boundary: '九十分钟，边线两米',
        events: [{ phase: 'setup', description: '开球' }] },
      { chainId: 'AC-S03', kind: 'fight', safetyBoundary: '显式安全边界', boundary: '被忽略',
        events: [{ phase: 'setup', description: '起势' }] },
    ]
    console.log(JSON.stringify(normalizeDirectorActionChains(raw)))
  `))
  assert.equal(out[0].safety, '刀锋不贴颈，退步沿桥面轴线')
  assert.equal(out[0].boundary, '刀锋不贴颈，退步沿桥面轴线')
  // sport 的 boundary 是比赛边界，不能顶替安全边界
  assert.equal(out[1].safety, '')
  assert.equal(out[1].boundary, '九十分钟，边线两米')
  // 显式写了安全边界时优先用它
  assert.equal(out[2].safety, '显式安全边界')
})

test('数组形覆盖与中文别名仍兼容', () => {
  const out = JSON.parse(runTs(`
    import { normalizeDirectorActionChains } from ${JSON.stringify(chainsUrl)}
    const raw = {
      actionId: 'AC-2',
      kind: '打斗',
      participants: ['甲', '乙'],
      events: [
        { phase: 'setup', description: '起势' },
        { phase: 'contact', description: '交手', cuttableAt: '接触' },
        { phase: 'result', description: '分开', cuttableAt: '落定' },
      ],
      coverage: [
        { type: 'main', shotRef: 'D1S01', purpose: '主动作' },
        { type: '特效', shotRef: 'D1S02', purpose: '掌风气劲' },
        { type: '慢镜', shotRef: 'D1S03', purpose: '命中瞬间' },
      ],
    }
    console.log(JSON.stringify(normalizeDirectorActionChains([raw])))
  `))
  const chain = out[0]
  assert.equal(chain.kind, 'fight')
  assert.deepEqual(chain.coverage.map(item => `${item.type}:${item.shotRef}`), [
    'main:D1S01',
    'vfx:D1S02',
    'slow_motion:D1S03',
  ])
})

test('武指/特效逐镜需求兼容“每镜两个子对象”的交付写法', () => {
  const out = JSON.parse(runTs(`
    import { normalizeShotNeedsPayload } from ${JSON.stringify(shotNeedsUrl)}
    const raw = { requirements: [
      { planShotId: 'S01-08', action: { applicable: true, requirement: '硬架与火星特写分两拍，刀剑交点保持在画面中部' }, effects: { applicable: true, requirement: '火星自接触点向两侧迸散，持续不超过 0.4 秒' } },
      { planShotId: 'S01-01', action: { applicable: false, requirement: '' }, effects: { applicable: true, requirement: '雨丝与桥面反光连续，不因人物停步中断' } },
    ] }
    console.log(JSON.stringify(normalizeShotNeedsPayload(raw)))
  `))
  assert.deepEqual(out.requirements.map((row) => `${row.planShotId}:${row.role}:${row.applicable}`), [
    'S01-08:action:true',
    'S01-08:effects:true',
    'S01-01:action:false',
    'S01-01:effects:true',
  ])
  assert.equal(out.requirements[0].requirement.includes('火星特写'), true)
})

test('武指/特效逐镜需求兼容按计划镜分组对象', () => {
  const out = JSON.parse(runTs(`
    import { normalizeShotNeedsPayload } from ${JSON.stringify(shotNeedsUrl)}
    const raw = { requirements: {
      'S01-09': { action: { applicable: true, requirement: '气劲沿剑身爆开，震退三步' }, effects: { applicable: true, requirement: '半环水幕随震退成形并落下' } },
    } }
    console.log(JSON.stringify(normalizeShotNeedsPayload(raw)))
  `))
  assert.deepEqual(out.requirements.map((row) => `${row.planShotId}:${row.role}`), [
    'S01-09:action',
    'S01-09:effects',
  ])
})

test('法术 kind / 中文规模 / 余波覆盖能无损解析', () => {
  const out = JSON.parse(runTs(`
    import { normalizeDirectorActionChains } from ${JSON.stringify(chainsUrl)}
    const raw = {
      actionId: 'AC-SPELL-1',
      type: '大型法术',
      scale: '天地级',
      sceneKey: 'S01',
      participants: ['沈砚', '黑衣人'],
      events: [
        { phase: 'setup', description: '结印引动雷云' },
        { phase: 'turn', description: '剑指落下，雷柱贯地' },
        { phase: 'result', description: '地面裂开，气浪掀翻雨幕' },
      ],
      coverage: {
        main: ['D1S02'],
        geography: ['D1S01'],
        reaction: { 黑衣人: ['D1S03'] },
        insert: ['D1S04'],
        vfx: ['D1S01', 'D1S02'],
        aftermath: ['D1S05'],
      },
      vfx: ['遮天雷云', '雷柱贯地', '地裂气浪'],
      safetyBoundary: '雷柱不落在人物身上，群众沿街退开',
    }
    console.log(JSON.stringify(normalizeDirectorActionChains([raw])))
  `))
  const chain = out[0]
  assert.equal(chain.kind, 'spell')
  assert.equal(chain.scale, 'large')
  assert.equal(chain.safety, '雷柱不落在人物身上，群众沿街退开')
  assert.deepEqual(chain.coverage.filter(item => item.type === 'aftermath').map(item => item.shotRef), ['D1S05'])

  const gateUrl = pathToFileURL(path.join(root, 'src/services/director-plan.ts')).href
  const gate = JSON.parse(runTs(`
    import { validateDirectorPlan } from ${JSON.stringify(gateUrl)}
    const base = {
      scenes: [{ sceneKey: 'S01', location: '石桥', time: '夜', cast: ['沈砚', '黑衣人'], beatIds: ['B01'] }],
      keyShots: [{ directorShotId: 'D1S01', sourceD0ShotId: 'D0S1', sceneKey: 'S01', beatIds: ['B01'],
        coverage: '大远景，全景，平视，static', purpose: '承载法术规模' }],
      actionChains: [{
        actionId: 'AC-SPELL-1', kind: 'spell', scale: 'large', sceneKey: 'S01', participants: ['沈砚', '黑衣人'],
        events: [
          { phase: 'setup', description: '结印引动雷云' },
          { phase: 'turn', description: '剑指落下，雷柱贯地' },
          { phase: 'result', description: '地面裂开，气浪掀翻雨幕' },
        ],
        coverage: { main: ['D1S02'], geography: ['D1S01'], reaction: { 黑衣人: ['D1S03'] }, insert: ['D1S04'], vfx: ['D1S01'] },
        vfx: ['遮天雷云', '雷柱贯地', '地裂气浪'], safetyBoundary: '雷柱不落在人物身上',
      }],
    }
    const missing = JSON.parse(JSON.stringify(base))
    missing.keyShots[0].coverage = '中景，平视，static'
    console.log(JSON.stringify({
      ok: validateDirectorPlan('production', base, {}).issues.map(i => i.ruleId),
      missing: validateDirectorPlan('production', missing, {}).issues.filter(i => i.ruleId.startsWith('D1-SPELL')).map(i => i.ruleId),
    }))
  `))
  assert.equal(gate.ok.includes('D1-SPELL-SCALE'), false)
  assert.ok(gate.missing.includes('D1-SPELL-SCALE'))
})

test('过肩提示词里的“过X右肩”必须解析出肩位人物，左右位不带注释', () => {
  const hintsUrl = pathToFileURL(path.join(root, 'src/services/director-shot-hints.ts')).href
  const out = JSON.parse(runTs(`
    import { parseDirectorShotHints } from ${JSON.stringify(hintsUrl)}
    const cast = ['沈砚', '黑衣人']
    const ots = parseDirectorShotHints({
      coverage: '中近景，过黑衣人右肩看沈砚，平视，A 侧轴线；static；前景肩占画面右，沈砚正面在画面左',
      purpose: '交付对白与沉默回应',
    }, cast)
    const field = parseDirectorShotHints({ screenLeft: '沈砚', screenRight: '黑衣人（右前景肩）' }, cast)
    console.log(JSON.stringify({ ots, field }))
  `))
  assert.equal(out.ots.foregroundShoulder, '黑衣人')
  assert.equal(out.field.screenRight, '黑衣人')
})
