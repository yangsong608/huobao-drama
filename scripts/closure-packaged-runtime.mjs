import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const resources = path.resolve(process.env.CLOSURE_PACKAGE_RESOURCES || '')
if (!resources.includes('acceptance-') || !fs.existsSync(path.join(resources, 'app.asar'))) {
  throw new Error('An explicit acceptance candidate resources directory is required')
}
const source = process.env.CLOSURE_SOURCE_ROOT || path.join(os.tmpdir(), 'huobao-p05z-isolated')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-closure-'))
const require = createRequire(path.join(resources, 'app.asar', 'package.json'))
const Database = require('better-sqlite3')
const sourceDb = new Database(path.join(source, process.env.CLOSURE_SOURCE_DB || 'test.sqlite3'), { readonly: true })
await sourceDb.backup(path.join(root, 'test.sqlite3'))
sourceDb.close()
for (const directory of ['workspace', 'static']) {
  fs.cpSync(path.join(source, directory), path.join(root, directory), { recursive: true })
}
Object.assign(process.env, {
  SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  STORAGE_PATH: path.join(root, 'static'), WORKSPACE_PATH: path.join(root, 'workspace'),
  MYSQL_AUTO_IMPORT: 'false', HOST: '127.0.0.1', PORT: process.env.CLOSURE_PORT || '5697',
  FRONTEND_DIST: path.join(resources, 'frontend'),
  HUOBAO_WORKSPACE_TEMPLATE: path.join(resources, 'workspace-template'),
  FFMPEG_BIN: path.join(resources, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
  FFPROBE_BIN: path.join(resources, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'),
})
globalThis.fetch = async () => { throw new Error('Acceptance runtime: external provider access disabled') }
if (process.env.CLOSURE_PROFILE_TRIAL_FIXTURE === 'true') {
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}'))
    if (body.tools) throw new Error('Trial must not expose write tools')
    const prompt = body.messages?.at(-1)?.content || ''
    fs.appendFileSync(path.join(root, 'profile-trial-requests.jsonl'), JSON.stringify({ model: body.model, prompt }) + '\n')
    const content = JSON.stringify({ verdict: /未提供|没有提供|没有实际媒体/.test(prompt) ? 'insufficient' : /工作请求：请求/.test(prompt) ? 'reject' : 'pass',
      evidence: '受控包内试岗：仅按冻结输入核对职责与缺失证据。', ...(/visible_cast/.test(prompt) ? { visible_cast: ['甲'] } : {}) })
    return new Response(JSON.stringify({ id: 'controlled-trial', object: 'chat.completion', created: 1, model: body.model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }), { headers: { 'content-type': 'application/json' } })
  }
}
console.log(JSON.stringify({ root, port: process.env.PORT, pid: process.pid, resources }))
await import(pathToFileURL(path.join(resources, 'app.asar', 'build', 'backend.mjs')).href)
