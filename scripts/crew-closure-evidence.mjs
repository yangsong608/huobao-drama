import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const root = path.resolve(process.env.CREW_CLOSURE_ROOT || 'tmp/crew-closure-ui-runtime')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/crew-closure-2026-11-30')
await fs.mkdir(output, { recursive: true })
if (process.argv[2] === 'seed') {
  assert.equal(await fs.stat(root).then(() => true, () => false), false, 'Use a new isolated root')
  await fs.mkdir(root)
  await fs.cp('backend/workspace', path.join(root, 'workspace'), { recursive: true })
  Object.assign(process.env, { SQLITE_PATH: path.join(root, 'db.sqlite3'), WORKSPACE_PATH: path.join(root, 'workspace'),
    HUOBAO_DATA_DIR: root, STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
  const { db, schema } = await import('../backend/src/db/index.ts')
  const { writeCrewState } = await import('../backend/src/services/crew-stage-state.ts')
  const at = new Date().toISOString()
  const drama = db.insert(schema.dramas).values({ title: '岗位自动返修验收', createdAt: at, updatedAt: at }).returning().get()
  const episode = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '雨夜码头',
    content: '陆昭站在码头，检查弹袋。', scriptContent: '## S01 | 外景 · 码头 | 夜\n△ 陆昭检查弹袋。', createdAt: at, updatedAt: at }).returning().get()
  writeCrewState(`crew.stage.review.${episode.id}.assets.props`, { contractVersion: 2, episodeId: episode.id, stage: 'assets.props', producer: 'extractor',
    textReviewPassed: false, continuedWithIssues: true, pendingIssues: [{ responsibility: 'extractor', message: '弹袋外观待补齐' }],
    evidence: [{ review: { verdict: 'repair', summary: '已交场务自动返修，其他制作继续' } }], at })
  writeCrewState(`crew.delivery.${episode.id}.extract`, { episodeId: episode.id, stage: 'extract', producer: 'extractor', completed: false,
    missing: ['弹袋外观待补齐，场务负责返修'], at })
  await fs.writeFile(path.join(root, 'fixture.json'), JSON.stringify({ dramaId: drama.id, episodeId: episode.id }))
  db.$client.close()
  console.log(JSON.stringify({ root, isolated: true, externalProviders: false }))
  process.exit(0)
}
const { chromium, expect } = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))('playwright/test')
const fixture = JSON.parse(await fs.readFile(path.join(root, 'fixture.json'), 'utf8'))
const base = 'http://127.0.0.1:5725'
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { isolated: true, externalProviders: false, fixture, errors: [], screenshots: [], noManualControls: false }
page.on('pageerror', error => result.errors.push(String(error)))
await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode', 'drama-detail'])) })
try {
  await page.goto(`${base}/drama/${fixture.dramaId}/episode/1`, { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn'); if (await close.isVisible()) await close.click()
  await page.locator('.pipe-item').filter({ hasText: '资产' }).first().click()
  const status = page.locator('.crew-workflow-status').first()
  await expect(status).toContainText('场务')
  await expect(status).toContainText('继续')
  assert.equal(await status.locator('button,input,textarea,select').count(), 0)
  result.noManualControls = true
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    const file = `automatic-repair-${width}.png`
    await page.screenshot({ path: path.join(output, file), fullPage: true }); result.screenshots.push(file)
  }
  const response = await page.request.get(`${base}/api/v1/episodes/${fixture.episodeId}/crew-status`)
  assert.equal(response.status(), 200); result.status = await response.json()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('.pipe-item').filter({ hasText: '资产' }).first().click()
  await expect(page.locator('.crew-workflow-status').first()).toContainText('场务')
  result.refreshPreserved = true
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2)); await browser.close()
}
