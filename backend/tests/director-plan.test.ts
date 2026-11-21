import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-director-plan-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const {
  createDirectorPlan,
  approveDirectorPlan,
  applyDirectorPlanPatch,
  reviseDirectorPlan,
  restoreDirectorPlan,
  directorPlanHash,
  getDirectorPlan,
  getLatestDirectorPlan,
  getApprovedDirectorPlan,
  assertApprovedDirectorPlan,
  validateDirectorPlan,
} = await import('../src/services/director-plan.ts')

const ts = '2026-11-21T00:00:00.000Z'
const context = {
  skills: { ids: ['director-planner'], hash: 'skill-hash' },
  knowledge: { ids: ['director-treatment'], version: 'knowledge-hash' },
  assets: { hash: 'asset-hash', characters: 2, scenes: 1, props: 0 },
}
let seq = 0

after(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function insertEpisode(content: string, scriptContent = '') {
  const drama = db.insert(schema.dramas).values({
    title: `导演预演项目${++seq}`,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  db.insert(schema.characters).values([
    { dramaId: drama.id, name: '阿青', createdAt: ts, updatedAt: ts },
    { dramaId: drama.id, name: '小满', createdAt: ts, updatedAt: ts },
  ]).run()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id,
    episodeNumber: 1,
    title: '第一集',
    content,
    scriptContent,
    createdAt: ts,
    updatedAt: ts,
  }).returning().get()
  return { drama, episode }
}

function d0Plan() {
  const sourceRefs = [{ text: '阿青把碗推到小满面前。' }]
  return {
    episodeIntent: '一碗面引出两人的信任危机。',
    episodeStructure: '开场钩子：面馆打烊前；转折：小满拒绝；集尾：阿青留下钱离开。',
    scenes: [{
      sceneKey: 'S01',
      location: '面馆',
      time: '夜',
      cast: ['阿青', '小满'],
      goal: '阿青希望小满吃面',
      obstacle: '小满不肯吃',
      turn: '小满说出真实原因',
      result: '两人关系出现裂痕',
      sourceRefs,
    }],
    keyBeats: [{ beatId: 'B1', text: '小满拒绝吃面', sourceRefs }],
    keyShots: [
      { directorShotId: 'D0-SH01', sceneKey: 'S01', beatIds: ['B1'], purpose: '建立空间', sourceRefs },
      { directorShotId: 'D0-SH02', sceneKey: 'S01', beatIds: ['B1'], purpose: '关系对峙', sourceRefs },
      { directorShotId: 'D0-SH03', sceneKey: 'S01', beatIds: ['B1'], purpose: '情绪反应', sourceRefs },
    ],
  }
}

function d1Plan() {
  const sourceRefs = [{ text: '小满拒绝吃面。' }]
  return {
    coverageLadder: { establishing: 1, master: 1, ots: 2, reaction: 1 },
    scenes: [{
      sceneKey: 'S01',
      beatIds: ['B1'],
      sourceRefs,
    }],
    keyShots: [{
      directorShotId: 'D1-SH01',
      sourceD0ShotId: 'D0-SH01',
      sceneKey: 'S01',
      beatIds: ['B1'],
      purpose: '建立空间',
      sourceRefs,
    }],
  }
}

test('D0 创建、版本、族根和批准；D1 引用 D0', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: d0Plan(),
    sourceKind: 'raw_content',
    context,
  })
  assert.equal(d0.stage, 'preproduction')
  assert.equal(d0.version, 1)
  assert.equal(d0.family_id, d0.id)
  assert.equal(d0.gate.errorCount, 0)
  assert.equal(d0.stale, false)
  assert.equal(d0.document.source.kind, 'raw_content')
  assert.ok(d0.document.source.snapshot?.includes('面馆'))

  const approved = approveDirectorPlan(d0.id, { approvedBy: 'reviewer-a' })
  assert.equal(approved.status, 'approved')
  assert.equal(approved.approved_by, 'reviewer-a')
  assert.equal(getApprovedDirectorPlan(episode.id, 'preproduction')?.id, d0.id)

  const d1 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'production',
    plan: d1Plan(),
    sourcePlanId: d0.id,
    context,
  })
  assert.equal(d1.stage, 'production')
  assert.equal(d1.source_plan_id, d0.id)
  assert.equal(d1.source_plan_version, d0.version)
  assert.equal(d1.document.source.d0Hash, d0.plan_hash)
  assert.equal(d1.d0_hash, d0.plan_hash)
  assert.equal(d1.gate.errorCount, 0)
  assert.equal(getLatestDirectorPlan(episode.id, 'production')?.id, d1.id)

  const approvedD1 = approveDirectorPlan(d1.id, { approvedBy: 'reviewer-b' })
  assert.equal(approvedD1.status, 'approved')
  assert.equal(assertApprovedDirectorPlan(episode.id, 'production').id, d1.id)

  const d0v2 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  assert.equal(d0v2.version, 2)
  approveDirectorPlan(d0v2.id, { approvedBy: 'reviewer-c' })
  assert.equal(getDirectorPlan(d0.id)?.status, 'superseded')
  assert.equal(getDirectorPlan(d1.id)?.stale, true, '新 D0 批准后旧 D1 必须 stale')
  assert.equal(getApprovedDirectorPlan(episode.id, 'preproduction')?.id, d0v2.id)
})

test('计划 hash 对字段顺序稳定，审批元数据不参与', () => {
  assert.equal(
    directorPlanHash({ b: 2, a: { d: 4, c: 3 } }),
    directorPlanHash({ a: { c: 3, d: 4 }, b: 2 }),
  )
  assert.notEqual(directorPlanHash({ a: 1 }), directorPlanHash({ a: 2 }))
})

test('没有 Skill/知识上下文不能保存导演计划', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  await assert.rejects(
    () => createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan() }),
    /缺少 Skill\/知识上下文/,
  )
})

test('人工补丁：baseHash 校验、生成新 draft，sourceRefs/ID 不可改', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  const patched = applyDirectorPlanPatch(d0.id, {
    baseHash: d0.plan_hash,
    operations: [{ op: 'set', path: '/episodeIntent', value: '把一碗面改成一次试探。' }],
    reason: '让本集意图更具体',
    createdBy: 'human-editor',
  })
  assert.equal(patched.version, 2)
  assert.equal(patched.status, 'draft')
  assert.equal(patched.document.plan.episodeIntent, '把一碗面改成一次试探。')
  assert.equal(patched.document.lastChange?.reason, '让本集意图更具体')
  assert.equal(patched.document.lastChange?.createdBy, 'human-editor')
  assert.notEqual(patched.plan_hash, d0.plan_hash)
  assert.equal(getDirectorPlan(d0.id)?.status, 'approved', '旧批准版本不能被补丁覆盖')

  assert.throws(() => applyDirectorPlanPatch(d0.id, {
    baseHash: d0.plan_hash,
    operations: [{ op: 'set', path: '/episodeIntent', value: '第二次基于旧版本' }],
  }), /已变化|最新版本/)

  assert.throws(() => applyDirectorPlanPatch(patched.id, {
    baseHash: patched.plan_hash,
    operations: [{ op: 'set', path: '/scenes/0/sourceRefs/0/text', value: '伪造源文' }],
  }), /sourceRefs|不可变/)

  assert.throws(() => applyDirectorPlanPatch(patched.id, {
    baseHash: patched.plan_hash,
    operations: [{ op: 'remove', path: '/keyShots/0' }],
  }), /不能删除|关键镜头/)

  assert.throws(() => applyDirectorPlanPatch(patched.id, {
    baseHash: patched.plan_hash,
    operations: [{ op: 'set', path: '/scenes/0/goal', value: '超出范围' }],
    scope: { allowPaths: ['/episodeIntent'] },
  }), /超出允许范围/)
})

test('结构化整份修改沿用同一 identity 校验', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  const next = JSON.parse(JSON.stringify(d0.document.plan))
  next.scenes[0].goal = '让小满承认自己在等人'
  const revised = reviseDirectorPlan(d0.id, { baseHash: d0.plan_hash, plan: next, createdBy: 'human-editor' })
  assert.equal(revised.version, 2)
  assert.equal(revised.document.plan.scenes[0].goal, '让小满承认自己在等人')

  const broken = JSON.parse(JSON.stringify(revised.document.plan))
  broken.keyShots[0].sourceRefs[0].text = '伪造来源'
  assert.throws(() => reviseDirectorPlan(revised.id, { baseHash: revised.plan_hash, plan: broken }), /sourceRefs|不可变/)
})

test('历史版本恢复为新的 draft，不覆盖当前版本', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const v1 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(v1.id, { approvedBy: 'reviewer' })
  const v2 = applyDirectorPlanPatch(v1.id, {
    baseHash: v1.plan_hash,
    operations: [{ op: 'set', path: '/episodeIntent', value: '新版本意图' }],
    reason: '新版本',
  })
  const restored = restoreDirectorPlan(v1.id, { reason: '回到旧版本' })
  assert.equal(restored.version, 3)
  assert.equal(restored.status, 'draft')
  assert.equal(restored.document.plan.episodeIntent, v1.document.plan.episodeIntent)
  assert.equal(restored.document.lastChange?.reason, '回到旧版本')
  assert.equal(getDirectorPlan(v1.id)?.status, 'approved')
  assert.equal(getDirectorPlan(v2.id)?.document.plan.episodeIntent, '新版本意图')
})

test('D1 没有已批准 D0 或引用其他集的 D0 时拒绝', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  await assert.rejects(
    () => createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan(), context }),
    /D1 必须引用已批准且未过期的 D0/,
  )
  const other = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const otherD0 = await createDirectorPlan({ episodeId: other.episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(otherD0.id, { approvedBy: 'reviewer' })
  await assert.rejects(
    () => createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan(), sourcePlanId: otherD0.id, context }),
    /D1 必须引用已批准且未过期的 D0/,
  )
})

test('raw_content 变化后 D0 stale，不能批准；D1 也随之 stale', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan(), sourcePlanId: d0.id, context })
  const draftD0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })

  db.update(schema.episodes)
    .set({ content: '## S01 | 内景 · 面馆 | 夜\n\n阿青离开了。', updatedAt: '2026-11-21T01:00:00.000Z' })
    .where(eq(schema.episodes.id, episode.id))
    .run()

  assert.equal(getDirectorPlan(d0.id)?.stale, true)
  assert.equal(getDirectorPlan(d1.id)?.stale, true)
  assert.equal(getDirectorPlan(draftD0.id)?.stale, true)
  assert.throws(() => approveDirectorPlan(draftD0.id, { approvedBy: 'reviewer' }), /旧源材料|不能批准/)
})

test('formatted_script D0 使用冻结快照，不因剧本适配假 stale', async () => {
  const { episode } = await insertEpisode('', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: d0Plan(),
    sourceKind: 'formatted_script',
    context,
  })
  assert.equal(d0.document.source.kind, 'formatted_script')
  assert.ok(d0.document.source.snapshot?.includes('面馆'))
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  db.update(schema.episodes)
    .set({ scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n阿青离开了。', updatedAt: '2026-11-21T01:00:00.000Z' })
    .where(eq(schema.episodes.id, episode.id))
    .run()
  assert.equal(getDirectorPlan(d0.id)?.stale, false)
})

test('剧本变化后 D1 stale，不能批准', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan(), sourcePlanId: d0.id, context })

  db.update(schema.episodes)
    .set({ scriptContent: '## S01 | 内景 · 面馆 | 夜\n\n小满离开了。', updatedAt: '2026-11-21T01:00:00.000Z' })
    .where(eq(schema.episodes.id, episode.id))
    .run()

  assert.equal(getDirectorPlan(d1.id)?.stale, true)
  assert.throws(() => approveDirectorPlan(d1.id, { approvedBy: 'reviewer' }), /旧剧本|基于旧/)
})

test('D0/D1 结构错误被拒绝批准；D1 不能新增 D0 没有的场次', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const badD0 = d0Plan()
  badD0.keyShots[0].directorShotId = badD0.keyShots[1].directorShotId
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: badD0, sourceKind: 'raw_content', context })
  assert.equal(d0.gate.passed, false)
  assert.throws(() => approveDirectorPlan(d0.id, { approvedBy: 'reviewer' }), /门禁未通过/)

  const goodD0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(goodD0.id, { approvedBy: 'reviewer' })
  const badD1 = d1Plan()
  badD1.scenes[0].sceneKey = 'S02'
  badD1.keyShots[0].sceneKey = 'S02'
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: badD1, sourcePlanId: goodD0.id, context })
  assert.ok(d1.issues.some(issue => issue.ruleId === 'D1-SCENE' && issue.severity === 'error'))
})

test('D0 带警告时必须填写例外理由才能批准', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const plan = d0Plan()
  plan.scenes[0].obstacle = ''
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan, sourceKind: 'raw_content', context })
  assert.equal(d0.gate.passed, true)
  assert.ok(d0.gate.warningCount > 0)
  assert.throws(() => approveDirectorPlan(d0.id, { approvedBy: 'reviewer' }), /警告/)
  const approved = approveDirectorPlan(d0.id, { approvedBy: 'reviewer', note: '本场阻碍由表演体现' })
  assert.equal(approved.status, 'approved')
})

test('validateDirectorPlan 单独可校验 D1 D0 引用', () => {
  const d0 = d0Plan()
  const result = validateDirectorPlan('production', d1Plan(), { d0Plan: d0 })
  assert.equal(result.gate.passed, true)
  const broken = d1Plan()
  broken.keyShots[0].sourceD0ShotId = 'D0-MISSING'
  assert.ok(validateDirectorPlan('production', broken, { d0Plan: d0 }).issues.some(issue => issue.ruleId === 'D1-KEYSHOT'))
})