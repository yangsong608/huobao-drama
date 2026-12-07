import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/desktop-live-2026-11-29')
const previous = JSON.parse(await fs.readFile(path.join(output, 'results.json'), 'utf8'))
const browser = await chromium.connectOverCDP('http://127.0.0.1:9339')
try {
  const page = browser.contexts()[0].pages().find(page => page.url().includes('127.0.0.1'))
  const base = new URL(page.url()).origin
  const projects = await (await page.request.get(`${base}/api/v1/dramas`)).json()
  assert.ok(JSON.stringify(projects).includes('恢复前项目A'))
  assert.ok(!JSON.stringify(projects).includes('恢复后应撤销的B'))
  assert.equal(await fs.readFile(path.join(process.env.HUOBAO_USER_DATA_DIR, 'workspace/prompts/acceptance-preservation.md'), 'utf8'), 'controlled user content version A')
  assert.equal(await fs.readFile(previous.actions[0].externalPath, 'utf8'), 'external media stays in place')
  await page.goto(`${base}/settings?tab=storage`, { waitUntil: 'networkidle' })
  const snapshot = page.locator('.snapshot-section')
  const downloadPromise = page.waitForEvent('download')
  await snapshot.getByRole('button', { name: '导出设置', exact: true }).click()
  const downloaded = await downloadPromise
  const data = JSON.parse(await fs.readFile(await downloaded.path(), 'utf8'))
  const language = data.preferences.find(row => row.key === 'content_language')
  if (language) language.value = 'ja'
  else data.preferences.push({ key: 'content_language', value: 'ja' })
  await snapshot.locator('input[type=file]').setInputFiles({ name: 'isolated-settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await snapshot.locator('.snapshot-preview').waitFor()
  const responsePromise = page.waitForResponse(response => response.url().endsWith('/snapshot/restore'))
  await snapshot.getByRole('button', { name: '确认恢复设置', exact: true }).click()
  assert.equal((await responsePromise).status(), 200)
  assert.deepEqual(await (await page.request.get(`${base}/api/v1/dramas`)).json(), projects)
  await expect(snapshot.locator('[role=status]')).toBeVisible()
  await page.screenshot({ path: path.join(output, 'restart-settings-restored.png') })
  await fs.writeFile(path.join(output, 'restart-results.json'), JSON.stringify({ mainWindowRestarted: true, base,
    restoredDatabasePersisted: true, workspacePersisted: true, externalMediaUnchanged: true,
    settingsNormalUiRestore: 200, projectsUnchanged: true, workspaceFiles: data.workspaceFiles?.length }, null, 2))
} finally { await browser.close() }
