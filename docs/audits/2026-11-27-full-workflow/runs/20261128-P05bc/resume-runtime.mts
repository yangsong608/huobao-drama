import fs from 'node:fs'
import path from 'node:path'
import sharp from '../../../../../backend/node_modules/sharp/lib/index.js'
const root = process.argv[2]
if (!root) throw new Error('isolated fixture root required')
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  WORKSPACE_PATH: path.join(root, 'workspace'), STORAGE_PATH: path.join(root, 'static'),
  MYSQL_AUTO_IMPORT: 'false', HOST: '127.0.0.1', PORT: '5694' })
const { visualReviewFields } = await import('../../../../../backend/src/services/crew-visual-review.js')
const png = await sharp({ create: { width: 640, height: 360, channels: 3, background: '#367aa6' } }).png().toBuffer()
globalThis.fetch = (async (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://example.invalid/')) throw new Error('external network disabled')
  const kind = url.includes('/images/') ? 'image' : 'vision'
  fs.appendFileSync(path.join(root, 'calls.jsonl'), `${JSON.stringify({ kind, body: JSON.parse(String(init?.body || '{}')) })}\n`)
  return new Response(JSON.stringify(kind === 'image' ? { data: [{ b64_json: png.toString('base64') }] }
    : { choices: [{ message: { content: JSON.stringify({ checks: visualReviewFields.map(field => ({ field, verdict: 'pass', evidence: 'controlled restart protocol fixture only' })) }) } }] }),
  { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
console.log(JSON.stringify({ root, pid: process.pid, mode: 'independent-process-restart-controlled-network' }))
await import('../../../../../backend/src/index.js')
