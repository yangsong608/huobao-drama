import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-h3-settings-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.WORKSPACE_PATH = path.join(root, 'workspace')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db } = await import('../src/db/index.ts')
const { isH3TranslationEnabled, setH3TranslationEnabled } = await import('../src/services/app-settings.ts')

after(() => {
  try { (db as any).$client?.close() } catch {}
  fs.rmSync(root, { recursive: true, force: true })
})

test('H3 翻译默认开启，可持久化关闭并恢复', () => {
  assert.equal(isH3TranslationEnabled(), true)
  assert.equal(setH3TranslationEnabled(false), false)
  assert.equal(isH3TranslationEnabled(), false)
  assert.equal(setH3TranslationEnabled(true), true)
  assert.equal(isH3TranslationEnabled(), true)
})
