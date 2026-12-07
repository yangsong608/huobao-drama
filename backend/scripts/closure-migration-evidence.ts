import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-migration-acceptance-'))
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
const { db, schema } = await import('../src/db/index.js')
const { episodeRecoveryState, applyEpisodeRecovery } = await import('../src/services/episode-data-recovery.js')
const ts = new Date().toISOString()
const output = path.resolve('../docs/audits/2026-11-27-full-workflow/closure-ui/identity-2026-11-29')
await fs.mkdir(output, { recursive: true })
const evidence: Record<string, any> = { isolated: true, root }
try {
  const drama = db.insert(schema.dramas).values({ title: '迁移验收副本', createdAt: ts, updatedAt: ts }).returning().get()!
  const script = '## S01 | 内景 · 钟表铺 | 夜\n\n甲推开木门。\n\n## S02 | 外景 · 街口 | 日\n\n乙收好信封。'
  const episodes = [1, 2].map(number => db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: number,
    title: `独立集${number}`, scriptContent: script, createdAt: ts, updatedAt: ts }).returning().get()!)
  await fs.mkdir(path.join(root, 'static'), { recursive: true })
  const media = Buffer.from('Controlled media preservation marker; not playable acceptance')
  await fs.writeFile(path.join(root, 'static', 'preserved.mp4'), media)
  for (const episode of episodes) {
    const job = db.insert(schema.storyboardPipelineJobs).values({ episodeId: episode.id, dramaId: drama.id, status: 'completed', message: '受控历史迁移', createdAt: ts, updatedAt: ts }).returning().get()!
    for (let index = 0; index < 3; index++) {
      const shot = db.insert(schema.storyboards).values({ episodeId: episode.id, storyboardNumber: index + 1,
        title: `历史镜头${index}`, description: index === 0 ? '甲推开木门。' : '不能猜测归属', finalPromptOverride: '人工保护提示',
        videoUrl: index === 0 ? 'static/preserved.mp4' : index === 1 ? 'static/missing.mp4' : 'https://example.invalid/old.mp4',
        createdAt: ts, updatedAt: ts }).returning().get()!
      if (index === 0) db.insert(schema.storyboardSkeletons).values({ jobId: job.id, episodeId: episode.id, dramaId: drama.id,
        storyboardNumber: index + 1, storyboardId: shot.id, actionSummary: '甲推开木门。', sourceExcerpt: '甲推开木门。', createdAt: ts, updatedAt: ts }).run()
      db.insert(schema.storyboardLines).values({ episodeId: episode.id, dramaId: drama.id, storyboardId: shot.id,
        lineNo: index + 1, text: '人工保留对白', locked: true, voiceLocked: true, source: 'manual', createdAt: ts, updatedAt: ts }).run()
    }
  }
  const snapshot = (id: number) => ({
    shots: db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, id)).all(),
    lines: db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.episodeId, id)).all(),
    skeletons: db.select().from(schema.storyboardSkeletons).where(eq(schema.storyboardSkeletons.episodeId, id)).all(),
  })
  const before = snapshot(episodes[0].id), otherBefore = snapshot(episodes[1].id)
  const dry = episodeRecoveryState(episodes[0].id)
  assert.deepEqual(snapshot(episodes[0].id), before, 'dry-run is read only')
  assert.equal(dry.migratable, 1)
  assert.equal(dry.classification.missingMedia.length, 1)
  assert.equal(dry.classification.unknownMedia.length, 1)
  const first = applyEpisodeRecovery(episodes[0].id, { command: 'migrate', token: dry.token }) as any
  assert.equal(first.filled, 1)
  const afterFirst = snapshot(episodes[0].id)
  const second = applyEpisodeRecovery(episodes[0].id, { command: 'migrate', token: first.state.token }) as any
  assert.equal(second.filled, 0)
  assert.deepEqual(snapshot(episodes[0].id), afterFirst)
  assert.deepEqual(snapshot(episodes[1].id), otherBefore)
  assert.deepEqual(afterFirst.lines, before.lines)
  for (const [index, shot] of afterFirst.shots.entries()) {
    assert.equal(shot.finalPromptOverride, before.shots[index].finalPromptOverride)
    assert.equal(shot.videoUrl, before.shots[index].videoUrl)
  }
  assert.deepEqual(await fs.readFile(path.join(root, 'static', 'preserved.mp4')), media)
  assert.equal(first.state.archives.length, 1)
  assert.equal(second.state.archives.length, 1)
  evidence.dryRun = dry
  evidence.first = { filled: first.filled, ambiguous: first.ambiguous, archives: first.state.archives }
  evidence.second = { filled: second.filled, ambiguous: second.ambiguous, archives: second.state.archives }
  evidence.before = before; evidence.after = afterFirst
  evidence.mediaHash = createHash('sha256').update(media).digest('hex')
  evidence.otherEpisodeUnchanged = true; evidence.manualLinesUnchanged = true; evidence.pass = true
} finally {
  await fs.writeFile(path.join(output, 'migration-results.json'), JSON.stringify(evidence, null, 2))
  ;(db as any).$client.close()
}
