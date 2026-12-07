import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
await import('../20261128-P07f/two-episode-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { finalizeScopedSegmentSplit } = await import('../../../../../backend/src/services/storyboard-segment-split.js')
const ts = new Date().toISOString()
const character = db.insert(schema.characters).values({ dramaId: 1, name: '林岚', prompt: '人工角色提示保留',
  createdAt: ts, updatedAt: ts }).returning().get()
const prop = db.insert(schema.props).values({ dramaId: 1, name: '信封', prompt: '人工道具提示保留',
  createdAt: ts, updatedAt: ts }).returning().get()
const firstShots = db.select().from(schema.storyboards).all().filter(row => row.episodeId === 1 && !row.deletedAt)
const target = firstShots[1]!
const kept = firstShots[2]!
db.update(schema.storyboards).set({ title: '第一集保留段人工镜头', segmentKey: 'S02', finalPromptOverride: '人工批准：林岚看着信封，不收起。',
  description: '林岚说：「我看着。」', imagePrompt: '人工图片提示保留', bgmPrompt: '人工配乐提示保留' }).where(eq(schema.storyboards.id, kept.id)).run()
const second = db.select().from(schema.episodes).all().find(row => row.episodeNumber === 2)!
const secondScript = '## S01 | 内景 · 钟表铺 | 日\n\n林岚在画内说：「我看着。」周宁在门外。\n\n## S02 | 内景 · 钟表铺门口 | 日\n\n门外周宁说：「我看着。」答完才收信封。'
db.update(schema.episodes).set({ content: secondScript, scriptContent: secondScript }).where(eq(schema.episodes.id, second.id)).run()
const secondShot = db.select().from(schema.storyboards).all().find(row => row.episodeId === second.id)!
db.update(schema.storyboards).set({ title: '第二集林岚画内', segmentKey: 'S01', finalPromptOverride: '第二集人工版本',
  description: '林岚说：「我看着。」周宁在门外。' }).where(eq(schema.storyboards.id, secondShot.id)).run()
const secondOther = db.insert(schema.storyboards).values({ episodeId: second.id, storyboardNumber: 2, title: '第二集周宁画外',
  segmentKey: 'S02', description: '门外周宁说：「我看着。」答完才收信封。', createdAt: ts, updatedAt: ts }).returning().get()
for (const [index, shot] of [target, kept, secondShot, secondOther].entries()) {
  db.insert(schema.storyboardCharacters).values({ storyboardId: shot.id, characterId: character.id }).run()
  db.insert(schema.storyboardProps).values({ storyboardId: shot.id, propId: prop.id }).run()
  db.insert(schema.storyboardLines).values({ storyboardId: shot.id, episodeId: shot.episodeId, dramaId: 1,
    lineNo: index + 1, speakerName: shot.id === secondOther.id ? '周宁' : '林岚', text: '我看着。',
    speakText: '我看着。', subtitleText: '我看着。', source: shot.id === target.id ? 'auto' : 'manual', locked: shot.id !== target.id, voiceLocked: shot.id !== target.id,
    voiceId: 777, textRevision: 3, audioUrl: '/static/manual-history.wav', status: 'ready',
    createdAt: ts, updatedAt: ts }).run()
}
const frame = db.insert(schema.assets).values({ dramaId: 1, episodeId: 1, storyboardId: kept.id,
  storyboardNum: kept.storyboardNumber, name: `镜头${kept.storyboardNumber}末帧`, category: 'storyboard_frame',
  sourceKind: 'extracted_tail', sourceTaskId: 777, sourceFingerprint: 'manual-media-proof', mediaSha256: 'retained-media-hash',
  url: '/static/manual-tail.png', createdAt: ts, updatedAt: ts }).returning().get()
const plan = db.insert(schema.soundPlans).values({ episodeId: 1, dramaId: 1, status: 'done',
  planJson: '{"delivery":"post"}', createdAt: ts, updatedAt: ts }).returning().get()
const cue = db.insert(schema.soundCues).values({ planId: plan.id, unitKey: 'kept', kind: 'ambience',
  fromShotId: kept.id, toShotId: kept.id, fromShotNumber: kept.storyboardNumber, toShotNumber: kept.storyboardNumber,
  description: '人工声音引用保留', assetId: 777, generationStatus: 'ready', createdAt: ts, updatedAt: ts }).returning().get()
const job = db.insert(schema.storyboardPipelineJobs).values({ episodeId: 1, dramaId: 1, status: 'running', stage: 'repair',
  message: '非空跨集保全', createdAt: ts, updatedAt: ts }).returning().get()
for (const number of [1000, 1001]) {
  const draft = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: number, title: `替换目标新镜${number}`,
    segmentKey: 'S01', status: 'staging', stagingJobId: job.id, duration: 3, createdAt: ts, updatedAt: ts }).returning().get()
  db.insert(schema.storyboardSkeletons).values({ jobId: job.id, episodeId: 1, dramaId: 1, storyboardNumber: number,
    storyboardId: draft.id, status: 'validated', actionSummary: '空房', sourceExcerpt: '空房', createdAt: ts, updatedAt: ts }).run()
}
const retainedLines = db.select().from(schema.storyboardLines).all().filter(row => row.storyboardId !== target.id)
const retainedCharacters = db.select().from(schema.storyboardCharacters).all().filter(row => row.storyboardId !== target.id)
const retainedProps = db.select().from(schema.storyboardProps).all().filter(row => row.storyboardId !== target.id)
const keptBefore = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, kept.id)).get()!
const otherBefore = db.select().from(schema.storyboards).all().filter(row => row.episodeId === second.id)
const scope = { segmentKey: 'S01', shotNumberBase: 1000, oldStoryboardIds: [target.id], oldStoryboardNumbers: [target.storyboardNumber], previousStoryboardNumber: 1 }
const result = finalizeScopedSegmentSplit(1, job.id, scope)
assert.equal(result.new_shots, 2)
assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, target.id)).get(), undefined)
assert.deepEqual(db.select().from(schema.storyboardLines).all().filter(row => row.storyboardId !== target.id), retainedLines)
assert.deepEqual(db.select().from(schema.storyboardCharacters).all().filter(row => row.storyboardId !== target.id), retainedCharacters)
assert.deepEqual(db.select().from(schema.storyboardProps).all().filter(row => row.storyboardId !== target.id), retainedProps)
assert.ok(db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.storyboardId, target.id)).get()!.deletedAt)
assert.deepEqual(db.select().from(schema.storyboards).all().filter(row => row.episodeId === second.id), otherBefore)
const keptAfter = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, kept.id)).get()!
assert.deepEqual({ ...keptAfter, storyboardNumber: keptBefore.storyboardNumber, updatedAt: keptBefore.updatedAt }, keptBefore)
assert.deepEqual(db.select().from(schema.soundCues).where(eq(schema.soundCues.id, cue.id)).get(), cue)
const updatedFrame = db.select().from(schema.assets).where(eq(schema.assets.id, frame.id)).get()!
assert.deepEqual({ ...updatedFrame, storyboardNum: frame.storyboardNum, name: frame.name, updatedAt: frame.updatedAt }, frame)
assert.equal(updatedFrame.storyboardNum, keptAfter.storyboardNumber)
console.log(JSON.stringify({ mode: 'nonempty-two-episode-scope-preserved', result, keptShotId: kept.id,
  keptNumber: [keptBefore.storyboardNumber, keptAfter.storyboardNumber], retainedLines: retainedLines.map(line => ({ id: line.id, speaker: line.speakerName, episodeId: line.episodeId, text: line.text })),
  retainedCharacters: retainedCharacters.length, retainedProps: retainedProps.length, retainedCue: cue.id, frameId: frame.id, otherEpisodeId: second.id }))
