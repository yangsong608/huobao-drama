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
const { normalizeDirectorPlanSpace } = await import('../src/services/director-plan-space.ts')
const { currentDirectorAssetVersions } = await import('../src/services/director-asset-versions.ts')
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
const {
  createPlanDocumentForEpisode,
  confirmPlanDocument,
  getPlanDocument,
} = await import('../src/services/storyboard-plan-document.ts')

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

function d0Plan(sourceQuote = '阿青把碗推到小满面前。') {
  const sourceRefs = [{ text: sourceQuote }]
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

function d1Plan(sourceQuote = '阿青把碗推到小满面前。') {
  const sourceRefs = [{ text: sourceQuote }]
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

test('结构化 episodeIntent 归一化为可读文本并通过 D0 门禁', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const plan = d0Plan()
  plan.episodeIntent = {
    coreHook: '一碗面引出信任危机。',
    emotionalArc: '试探 → 失望 → 留白。',
    episodeEndHook: '阿青留下钱离开。',
    audiencePromise: '看两人关系如何裂开。',
  } as any
  const d0 = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan,
    sourceKind: 'raw_content',
    context,
  })
  assert.equal(typeof d0.document.plan.episodeIntent, 'string')
  assert.match(d0.document.plan.episodeIntent, /核心看点：一碗面引出信任危机/)
  assert.match(d0.document.plan.episodeIntent, /情绪弧：试探 → 失望 → 留白/)
  assert.equal(d0.gate.passed, true)
  assert.equal(d0.issues.some(issue => issue.ruleId === 'D0-INTENT'), false)
})

test('D1 从 blocking 自动补齐屏幕左右/轴线，不再报 D1-SPACE', () => {
  const plan = normalizeDirectorPlanSpace('production', {
    scenes: [{ sceneKey: 'S1_street_dusk', cast: ['吕树', '吕小鱼'], beatIds: ['B1'] }],
    keyShots: [{
      directorShotId: 'D1-SH01',
      sourceD0ShotId: 'D0-SH01',
      sceneKey: 'S1_street_dusk',
      beatIds: ['B1'],
      purpose: '兄妹对话',
      coverage: '中景双人',
      blocking: '吕树在画左、吕小鱼在画右略低',
    }],
  })
  assert.equal(plan.scenes[0].screenLeft, '吕树')
  assert.equal(plan.scenes[0].screenRight, '吕小鱼')
  assert.equal(plan.scenes[0].axisSide, 'A')
  assert.equal(plan.keyShots[0].screenLeft, '吕树')
  assert.equal(plan.keyShots[0].screenRight, '吕小鱼')
  const validation = validateDirectorPlan('production', plan, {
    knownCharacters: ['吕树', '吕小鱼'],
    d0Plan: { scenes: [{ sceneKey: 'S1_street_dusk', beatIds: ['B1'] }], keyShots: [] },
  })
  assert.equal(validation.issues.some(issue => issue.ruleId === 'D1-SPACE'), false)
})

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

test('角色、场景或道具更新后导演计划 stale', async () => {
  const { drama, episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const assetContext = {
    ...context,
    assets: currentDirectorAssetVersions(drama.id),
  }
  const plan = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context: assetContext })
  assert.equal(plan.stale, false)

  const character = db.select().from(schema.characters).where(eq(schema.characters.dramaId, drama.id)).get()!
  db.update(schema.characters).set({ appearance: '新增的伤疤', updatedAt: '2026-11-22T12:00:00.000Z' }).where(eq(schema.characters.id, character.id)).run()

  assert.equal(getDirectorPlan(plan.id)?.stale, true)
  assert.throws(() => approveDirectorPlan(plan.id), /旧源材料|不能批准/)
})

test('角色新增或软删除后导演计划 stale', async () => {
  const { drama, episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const plan = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: d0Plan(),
    sourceKind: 'raw_content',
    context: { ...context, assets: currentDirectorAssetVersions(drama.id) },
  })
  assert.equal(plan.stale, false)

  const added = db.insert(schema.characters).values({
    dramaId: drama.id,
    name: '新角色',
    createdAt: '2026-11-22T13:00:00.000Z',
    updatedAt: '2026-11-22T13:00:00.000Z',
  }).returning().get()
  assert.equal(getDirectorPlan(plan.id)?.stale, true)

  const next = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: d0Plan(),
    sourceKind: 'raw_content',
    context: { ...context, assets: currentDirectorAssetVersions(drama.id) },
  })
  assert.equal(next.stale, false)
  db.update(schema.characters)
    .set({ deletedAt: '2026-11-22T13:10:00.000Z', updatedAt: '2026-11-22T13:10:00.000Z' })
    .where(eq(schema.characters.id, added.id))
    .run()
  assert.equal(getDirectorPlan(next.id)?.stale, true)
})

test('参考图指针变化即使未更新 updatedAt 也使导演计划 stale', async () => {
  const { drama, episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const plan = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: d0Plan(),
    sourceKind: 'raw_content',
    context: { ...context, assets: currentDirectorAssetVersions(drama.id) },
  })
  const character = db.select().from(schema.characters).where(eq(schema.characters.dramaId, drama.id)).get()!
  db.update(schema.characters)
    .set({ referenceImages: JSON.stringify(['/static/images/new-reference.png']) })
    .where(eq(schema.characters.id, character.id))
    .run()
  assert.equal(getDirectorPlan(plan.id)?.stale, true)
})

test('参考图文件在同一路径被替换会使导演计划 stale', async () => {
  const { drama, episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const imagePath = path.join(root, 'static', 'images', 'same-name.png')
  await fs.mkdir(path.dirname(imagePath), { recursive: true })
  await fs.writeFile(imagePath, Buffer.from('reference-image-v1'))
  const character = db.select().from(schema.characters).where(eq(schema.characters.dramaId, drama.id)).get()!
  db.update(schema.characters)
    .set({ imageUrl: 'static/images/same-name.png', updatedAt: ts })
    .where(eq(schema.characters.id, character.id))
    .run()
  const plan = await createDirectorPlan({
    episodeId: episode.id,
    stage: 'preproduction',
    plan: d0Plan(),
    sourceKind: 'raw_content',
    context: { ...context, assets: currentDirectorAssetVersions(drama.id) },
  })
  await fs.writeFile(imagePath, Buffer.from('reference-image-v2'))
  db.update(schema.characters).set({ updatedAt: ts }).where(eq(schema.characters.id, character.id)).run()
  assert.equal(getDirectorPlan(plan.id)?.stale, true)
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

test('D0/D1 结构错误保存时自动修复，用户直接批准；D1 场次自动归位', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const badD0 = d0Plan()
  badD0.keyShots[0].directorShotId = badD0.keyShots[1].directorShotId
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: badD0, sourceKind: 'raw_content', context })
  assert.equal(d0.gate.passed, true)
  assert.equal(new Set((d0.document.plan.keyShots as any[]).map(shot => shot.directorShotId)).size, d0.document.plan.keyShots.length)
  const approvedD0 = approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  assert.equal(approvedD0.status, 'approved')

  const badD1 = d1Plan()
  badD1.scenes[0].sceneKey = 'S02'
  badD1.keyShots[0].sceneKey = 'S02'
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: badD1, sourcePlanId: d0.id, context })
  assert.equal(d1.gate.passed, true)
  assert.equal((d1.document.plan.scenes[0] as any).sceneKey, 'S01')
  assert.equal((d1.document.plan.keyShots[0] as any).sceneKey, 'S01')
  assert.ok(!d1.issues.some(issue => issue.ruleId === 'D1-SCENE'))
})

test('D1 场次缺 beatIds 时保存自动补齐', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  const broken = d1Plan()
  delete (broken.scenes[0] as any).beatIds
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: broken, sourcePlanId: d0.id, context })
  assert.equal(d1.gate.passed, true)
  assert.ok((d1.document.plan.scenes[0] as any).beatIds.length > 0)
  assert.ok(!d1.issues.some(issue => issue.ruleId === 'D1-SCENE'))
})

test('D0 缺少 obstacle/turn 时自动补齐，批准无需用户写理由', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const plan = d0Plan()
  plan.scenes[0].obstacle = ''
  plan.scenes[0].turn = ''
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan, sourceKind: 'raw_content', context })
  assert.equal(d0.gate.passed, true)
  assert.equal(d0.gate.warningCount, 0)
  assert.ok((d0.document.plan.scenes[0] as any).obstacle)
  assert.ok((d0.document.plan.scenes[0] as any).turn)
  const approved = approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  assert.equal(approved.status, 'approved')
})

test('批准不会静默自动修复或改写操作者审阅过的计划 hash', async () => {
  const { episode } = await insertEpisode('## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。', '## S01 | 内景 · 面馆 | 夜\n\n阿青把碗推到小满面前。')
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan(), sourceKind: 'raw_content', context })
  const plan = structuredClone(d0.document.plan) as any
  plan.scenes[0].obstacle = ''
  const changedDocument = { ...d0.document, plan }
  db.update(schema.storyboardV2Plans)
    .set({ planJson: JSON.stringify(changedDocument) })
    .where(eq(schema.storyboardV2Plans.id, d0.id))
    .run()
  const before = db.select({ planJson: schema.storyboardV2Plans.planJson, planHash: schema.storyboardV2Plans.planHash })
    .from(schema.storyboardV2Plans)
    .where(eq(schema.storyboardV2Plans.id, d0.id))
    .get()!

  const approved = approveDirectorPlan(d0.id, { approvedBy: 'reviewer', note: '已核对阻力项缺失的影响，接受该项警告。' })
  assert.equal(approved.status, 'approved')

  const afterAttempt = db.select({ planJson: schema.storyboardV2Plans.planJson, planHash: schema.storyboardV2Plans.planHash })
    .from(schema.storyboardV2Plans)
    .where(eq(schema.storyboardV2Plans.id, d0.id))
    .get()!
  assert.deepEqual(afterAttempt, before)
  assert.equal((JSON.parse(afterAttempt.planJson!).plan.scenes[0] as any).obstacle, '')
})

test('已批准 D1 更新后，引用旧 D1 的 V3 计划标记 stale 且不能确认', async () => {
  const script = '## S01 | 内景 · 面馆 | 夜\n\n阿青：这碗面给你留了很久。\n\n小满：我今天真的不想吃。\n\n阿青：那你想吃点什么？\n\n小满：我什么都不想吃。'
  const { episode } = await insertEpisode(script, script)
  const d0 = await createDirectorPlan({ episodeId: episode.id, stage: 'preproduction', plan: d0Plan('小满：我今天真的不想吃。'), sourceKind: 'raw_content', context })
  approveDirectorPlan(d0.id, { approvedBy: 'reviewer' })
  const d1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan('小满：我今天真的不想吃。'), sourcePlanId: d0.id, context })
  approveDirectorPlan(d1.id, { approvedBy: 'reviewer' })
  const v3 = await createPlanDocumentForEpisode({ episodeId: episode.id })
  assert.equal(v3.stale, false)

  const nextD1 = await createDirectorPlan({ episodeId: episode.id, stage: 'production', plan: d1Plan('小满：我今天真的不想吃。'), sourcePlanId: d0.id, context })
  approveDirectorPlan(nextD1.id, { approvedBy: 'reviewer' })

  const oldV3 = getPlanDocument(v3.id)!
  assert.equal(oldV3.stale, true)
  assert.throws(() => confirmPlanDocument(v3.id), /旧 D1/)
})

test('validateDirectorPlan 单独可校验 D1 D0 引用', () => {
  const d0 = d0Plan()
  const result = validateDirectorPlan('production', d1Plan(), { d0Plan: d0 })
  assert.equal(result.gate.passed, true)
  const broken = d1Plan()
  broken.keyShots[0].sourceD0ShotId = 'D0-MISSING'
  assert.ok(validateDirectorPlan('production', broken, { d0Plan: d0 }).issues.some(issue => issue.ruleId === 'D1-KEYSHOT'))
})

test('sourceRefs 必须对应当前源文中的逐字片段或有效起止位置', () => {
  const sourceText = '## S01\n阿青把碗推到小满面前。'
  const valid = d0Plan()
  const validRef = [{ start: 7, end: sourceText.length, text: '阿青把碗推到小满面前。' }]
  valid.scenes[0].sourceRefs = validRef
  valid.keyBeats[0].sourceRefs = validRef
  valid.keyShots.forEach(shot => { shot.sourceRefs = validRef })
  assert.equal(validateDirectorPlan('preproduction', valid, { sourceText, sourceLength: sourceText.length }).gate.passed, true)

  const fabricated = d0Plan()
  fabricated.scenes[0].sourceRefs = [{ text: '阿青拔出手枪。' }]
  const validation = validateDirectorPlan('preproduction', fabricated, { sourceText, sourceLength: sourceText.length })
  assert.ok(validation.issues.some(issue => issue.message.includes('引用的文本不在当前源文中')))

  const halfRange = d0Plan()
  halfRange.scenes[0].sourceRefs = [{ start: 0 }]
  assert.ok(validateDirectorPlan('preproduction', halfRange, { sourceText, sourceLength: sourceText.length }).issues
    .some(issue => issue.message.includes('没有可验证的源文证据')))
})
