import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
await import('../20261128-P05am/image-retry-runtime.mts')
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { createDirectorPlan, approveDirectorPlan } = await import('../../../../../backend/src/services/director-plan.js')
const { createV3ProductionJob } = await import('../../../../../backend/src/services/storyboard-v3-production.js')
const ts = new Date().toISOString()
const drama = db.insert(schema.dramas).values({ title: 'V3生成期间版本保护', createdAt: ts, updatedAt: ts }).returning().get()
const sections = [
  { key: 'S01', location: '面馆', quote: '△ 阿青把军令牌推到小满面前。', dialogue: '这碗面我一直留到现在，你还是不吃吗？' },
  { key: 'S02', location: '茶馆', quote: '△ 小满拿起茶杯，放到阿青面前。', dialogue: '这杯茶放了很久了，等的人什么时候回来？' },
]
const script = sections.map(s => `## ${s.key} | 内景 · ${s.location} | 夜\n\n${s.quote}\n\n阿青：${s.dialogue}\n\n小满：你知道我在等一个人，别再劝我了。\n\n△ 小满把手收了回去，慢慢转身。\n\n阿青：今天的事总要说清楚，别走。\n\n小满：好，那我就在这里听你说完。`).join('\n\n')
const ep = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '版本冲突验证', content: script, scriptContent: script, createdAt: ts, updatedAt: ts }).returning().get()
for (const name of ['阿青', '小满']) db.insert(schema.characters).values({ dramaId: drama.id, name, createdAt: ts, updatedAt: ts }).run()
const sceneIds = sections.map(s => {
  const scene = db.insert(schema.scenes).values({ dramaId: drama.id, location: s.location, time: '夜', prompt: s.location, createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.episodeScenes).values({ episodeId: ep.id, sceneId: scene.id, createdAt: ts }).run()
  return scene.id
})
const context = { skills: { ids: ['director-planner'], hash: 'fixture' }, knowledge: { ids: ['director-treatment'], version: 'fixture' } }
const d0 = await createDirectorPlan({ episodeId: ep.id, stage: 'preproduction', sourceKind: 'raw_content', context, plan: {
  episodeIntent: '两人借信物与茶试探彼此的承诺。', episodeStructure: '开场：推令牌；转折：小满拒绝；集尾：两人继续等待。',
  scenes: sections.map(s => ({ sceneKey: s.key, location: s.location, time: '夜', cast: ['阿青', '小满'], goal: '交付信物', obstacle: '对方不信任', turn: '试探承诺', result: '继续等待', sourceRefs: [{ text: s.quote }] })),
  keyBeats: sections.map((s, i) => ({ beatId: `B${i + 1}`, text: s.quote, sourceRefs: [{ text: s.quote }] })),
  keyShots: [...sections.map((s, i) => ({ directorShotId: `D0-${i + 1}`, sceneKey: s.key, beatIds: [`B${i + 1}`], purpose: '建立空间与两人关系', sourceRefs: [{ text: s.quote }] })),
    { directorShotId: 'D0-3', sceneKey: 'S02', beatIds: ['B2'], purpose: '等待反应', sourceRefs: [{ text: sections[1]!.quote }] }],
} })
assert.equal(d0.gate.passed, true)
approveDirectorPlan(d0.id, { note: 'controlled fixture' })
const d1 = await createDirectorPlan({ episodeId: ep.id, stage: 'production', sourcePlanId: d0.id, context, plan: {
  coverageLadder: { establishing: 1, master: 1, ots: 1, reaction: 1 },
  scenes: sections.map((s, i) => ({ sceneKey: s.key, sceneId: sceneIds[i], beatIds: [`B${i + 1}`], sourceRefs: [{ text: s.quote }], blocking: '阿青在画面左、小满在画面右，轴线A' })),
  keyShots: sections.map((s, i) => ({ directorShotId: `D1-${i + 1}`, sourceD0ShotId: `D0-${i + 1}`, sceneKey: s.key, beatIds: [`B${i + 1}`], purpose: '建立空间', coverage: '全景平视固定', blocking: '阿青在画面左、小满在画面右，轴线A', sourceRefs: [{ text: s.quote }] })),
} })
assert.equal(d1.gate.passed, true)
approveDirectorPlan(d1.id, { note: 'controlled fixture' })
await createV3ProductionJob({ episodeId: ep.id, dramaId: drama.id, segmentKey: 'S01' })
const shot = db.select().from(schema.storyboards).all().find(row => row.episodeId === ep.id && !row.deletedAt)!
const jobsBefore = db.select().from(schema.storyboardPipelineJobs).all()
const pending = createV3ProductionJob({ episodeId: ep.id, dramaId: drama.id, segmentKey: 'S01' })
db.update(schema.storyboards).set({ title: '用户在V3计划生成期间的修改', description: '用户确认：两人保持静止。' }).where(eq(schema.storyboards.id, shot.id)).run()
const before = db.select().from(schema.storyboards).all()
await assert.rejects(pending, /计划生成期间.*已变化/)
assert.deepEqual(db.select().from(schema.storyboards).all(), before)
assert.deepEqual(db.select().from(schema.storyboardPipelineJobs).all(), jobsBefore)
const draft = db.select().from(schema.storyboardV2Plans).all().filter(row => row.episodeId === ep.id && row.planKind === 'v3').at(-1)!
assert.equal(draft.status, 'draft')
console.log(JSON.stringify({ mode: 'v3-plan-drift-rejected', dramaId: drama.id, episodeId: ep.id, shotId: shot.id, draftId: draft.id, draftStatus: draft.status }))
