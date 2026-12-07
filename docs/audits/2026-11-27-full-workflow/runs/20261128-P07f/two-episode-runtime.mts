import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { storyboardTools } = await import('../../../../../backend/src/agents/tools/storyboard-tools.js')
const { buildAgentRequestContext } = await import('../../../../../backend/src/agents/context.js')
const ts = new Date().toISOString()
const script = '## S01 | 内景 · 空房 | 日\n\n一间空房，窗边无人。'
const second = db.insert(schema.episodes).values({ dramaId: 1, episodeNumber: 2, title: '双集隔离验证', content: script, scriptContent: script, createdAt: ts, updatedAt: ts }).returning().get()
const preserved = () => ({
  episodes: db.select().from(schema.episodes).all().filter(row => row.id !== second.id),
  shots: db.select().from(schema.storyboards).all().filter(row => row.episodeId !== second.id),
  characters: db.select().from(schema.storyboardCharacters).all(),
  props: db.select().from(schema.storyboardProps).all(),
  lines: db.select().from(schema.storyboardLines).all(),
  soundPlans: db.select().from(schema.soundPlans).all(),
  soundCues: db.select().from(schema.soundCues).all(),
})
const before = preserved()
const requestContext = buildAgentRequestContext({ dramaId: 1, episodeId: second.id })
db.insert(schema.storyboards).values({ episodeId: second.id, storyboardNumber: 1, title: 'second old', createdAt: ts, updatedAt: ts }).run()
const saved = await (storyboardTools.saveStoryboards as any).execute({ replace_existing: true, storyboards: [
  { shot_number: 1, title: '第二集独立空镜', description: '一间空房，窗边无人。', duration: 6 },
] }, { requestContext })
assert.equal(saved.error, undefined)
const shots = db.select().from(schema.storyboards).all().filter(row => row.episodeId === second.id && !row.deletedAt)
assert.equal(shots.length, 1)
assert.equal(shots[0]!.title, '第二集独立空镜')
const updated = await (storyboardTools.updateStoryboard as any).execute({ storyboard_id: shots[0]!.id, title: '第二集独立空镜（已核对）' }, { requestContext })
assert.equal(updated.error, undefined)
assert.equal(db.select().from(schema.storyboards).all().find(row => row.id === shots[0]!.id)!.title, '第二集独立空镜（已核对）')
assert.deepEqual(preserved(), before)
console.log(JSON.stringify({ mode: 'two-episode-write-preserved', secondEpisodeId: second.id, storyboardId: shots[0]!.id, saved, updated,
  preserved: Object.fromEntries(Object.entries(before).map(([name, rows]) => [name, rows.length])) }))
