import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-crew-ui-'))
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'data.sqlite3'), HUOBAO_DATA_DIR: root,
  STORAGE_PATH: path.join(root, 'static'), WORKSPACE_PATH: path.join(root, 'workspace'),
  MYSQL_AUTO_IMPORT: 'false', PORT: '5709', HOST: '127.0.0.1',
  FRONTEND_DIST: fileURLToPath(new URL('../../frontend/.output/public', import.meta.url)) })
fs.cpSync(fileURLToPath(new URL('../workspace', import.meta.url)), process.env.WORKSPACE_PATH!, { recursive: true })
fs.mkdirSync(process.env.STORAGE_PATH!, { recursive: true })
globalThis.fetch = async () => { throw new Error('Isolated UI evidence: external providers disabled') }
const { db, schema } = await import('../src/db/index.js')
const ts = new Date().toISOString()
for (const config of [
  { name: 'UI text A', serviceType: 'text', provider: 'openai', model: '["gpt-4o","gpt-4.1"]', priority: 100 },
  { name: 'UI text B', serviceType: 'text', provider: 'openai', model: '["gpt-4o-mini","gpt-4.1-mini"]', priority: 90 },
  { name: 'UI image', serviceType: 'image', provider: 'openai', model: '["gpt-image-1","gpt-image-2"]', priority: 100 },
]) db.insert(schema.aiServiceConfigs).values({ ...config, baseUrl: 'https://example.invalid/v1', apiKey: 'local-fixture', isActive: true, createdAt: ts, updatedAt: ts }).run()
const drama = db.insert(schema.dramas).values({ title: '岗位自动化隔离验证', createdAt: ts, updatedAt: ts }).returning().get()!
db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '岗位流程', content: '陆昭持枪。', scriptContent: '## S01 | 外景 · 坡脚 | 夜\n\n△ 陆昭持枪。', createdAt: ts, updatedAt: ts }).run()
db.insert(schema.appSettings).values({ key: 'crew.automation.warning.1.fixture', value: JSON.stringify({ stage: 'storyboard', message: '场记已复核；提示词岗位返修后仍有提示，流程继续', at: ts }), updatedAt: ts }).run()
console.log(JSON.stringify({ root, pid: process.pid, port: 5709, externalProviders: false }))
await import('../src/index.js')
