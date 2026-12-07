import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
import sharp from '../../../../../backend/node_modules/sharp/lib/index.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-p05ai-'))
const source = path.join(os.tmpdir(), 'huobao-p05z-isolated')
const sourceDb = new Database(path.join(source, 'test.sqlite3'), { readonly: true })
await sourceDb.backup(path.join(root, 'test.sqlite3'))
sourceDb.close()
for (const directory of ['workspace', 'static']) fs.cpSync(path.join(source, directory), path.join(root, directory), { recursive: true })
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false',
  PORT: '5694', HOST: '127.0.0.1', HUOBAO_VERSION: 'audit-P05ai-controlled-full-ui' })
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
const revisionMode = process.env.AUDIT_REVISION === 'true'
if (revisionMode) {
  const { createOpeningCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
  const { reserveCrewAttempt } = await import('../../../../../backend/src/services/crew-work.js')
  const { recordCrewComposition, reserveCompositionReview, recordCompositionReview } = await import('../../../../../backend/src/services/crew-results.js')
  const revisionShot = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 2, location: '钟表铺',
    actionStart: '钟摆静止', negativeConstraints: '无人物', contractVersion: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }).returning().get()
  const work = await createOpeningCrewWork(revisionShot.id, 'controlled-revision-ui')
  // Explicit fixture budget; never rewrite the existing published package.
  db.update(schema.crewWorks).set({ maxAttempts: 3 }).where(eq(schema.crewWorks.id, work.id)).run()
  const running = await reserveCrewAttempt(work.id, 0)
  const composition = await recordCrewComposition(work.id, running.activeTaskId!, { composition: 'A版：钟摆摆动', missing: [], verdict: 'ready' })
  const current = db.select().from(schema.crewWorks).where(eq(schema.crewWorks.id, work.id)).get()!
  const reviewTask = reserveCompositionReview(work.id, composition.id, current.revision)
  await recordCompositionReview(work.id, reviewTask.id, { verdict: 'reject', checks: [{ field: 'starting_state', verdict: 'reject', evidence: '起势必须是钟摆静止，禁止提前摆动' }] })
}
const ts = new Date().toISOString()
const shot = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: revisionMode ? 3 : 2, location: '钟表铺',
  actionStart: '钟摆静止', action: '受控流程验证空镜', negativeConstraints: '不新增人物', contractVersion: 1,
  createdAt: ts, updatedAt: ts }).returning().get()
db.update(schema.aiServiceConfigs).set({ provider: 'openai', baseUrl: 'https://example.invalid', apiKey: 'test-only',
  model: '["gpt-image-2"]' }).where(eq(schema.aiServiceConfigs.id, 2)).run()
const png = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#28765c' } }).png().toBuffer()
const checks = visualReviewFields.map(field => ({ field, verdict: 'pass', evidence: 'controlled protocol fixture; not visual content acceptance' }))
globalThis.fetch = (async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://example.invalid/')) throw new Error('P05ai external network disabled')
  const body = JSON.parse(String(init?.body || '{}'))
  const kind = url.includes('/images/') ? 'image' : JSON.stringify(body).includes('candidate event') ? 'vision' : 'photography'
  fs.appendFileSync(path.join(root, 'calls.jsonl'), `${JSON.stringify({ kind, url, at: new Date().toISOString() })}\n`)
  const result = kind === 'image' ? { data: [{ b64_json: png.toString('base64') }] }
    : { id: `controlled-${kind}`, object: 'chat.completion', created: 1, model: 'gpt-4o',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(kind === 'vision'
        ? { checks } : { composition: '受控摄影交付：钟表铺空镜，钟摆静止，禁止新增人物。', missing: [], verdict: 'ready' }) } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }
  return new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
console.log(JSON.stringify({ root, pid: process.pid, shotId: shot.id, port: 5694, mode: 'controlled-protocol-not-content-acceptance' }))
await import('../../../../../backend/src/index.js')
