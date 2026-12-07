import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/identity-2026-11-29')
const fixture = JSON.parse(await fs.readFile(path.join(process.env.CLOSURE_ROOT, 'recovery-fixture.json'), 'utf8'))
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const evidence = { controlled: true, operations: [], errors: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await page.addInitScript(() => localStorage.setItem('huobao:tours', JSON.stringify(['episode'])))
  page.on('pageerror', error => evidence.errors.push(String(error)))
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    await route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, 'http://127.0.0.1:5696').href }) })
  })
  await page.goto('http://127.0.0.1:5696/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('huobao:workbench:panel:1:1', JSON.stringify({ panel: 'production', prodTab: 'assets' })))
  await page.reload({ waitUntil: 'networkidle' })
  const panel = page.locator('.data-recovery')
  await panel.locator('summary').click()
  const row = panel.locator('.recovery-row').filter({ hasText: '人工恢复验收镜头' })
  await expect(row).toContainText('missing')
  const send = async button => {
    const responsePromise = page.waitForResponse(response => response.url().endsWith('/data-recovery') && response.request().method() === 'POST')
    await button.click()
    const response = await responsePromise
    assert.equal(response.status(), 200, await response.text())
    evidence.operations.push({ command: response.request().postDataJSON().command, status: response.status(), result: await response.json() })
  }
  await row.locator('textarea').fill('确认来源为第一场，保留人工提示与对白。')
  await row.locator('select').nth(0).selectOption('S01')
  await send(row.getByRole('button', { name: '确认归属', exact: true }))
  await expect(row).toContainText('当前段: S01')
  await row.locator('textarea').fill('人工确认同名角色归属，重绑到指定角色。')
  await row.locator('select').nth(2).selectOption(String(fixture.characters[0]))
  await row.locator('select').nth(3).selectOption(String(fixture.characters[1]))
  await send(row.getByRole('button', { name: '归档并确认资产重绑', exact: true }))
  const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
  const database = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'), { readonly: true })
  assert.equal(database.prepare('SELECT character_id FROM storyboard_lines WHERE id = ?').get(fixture.lineId).character_id, fixture.characters[1])
  await row.locator('textarea').fill('用户明确解除所选人工保护，保留可恢复归档。')
  for (const checkbox of await row.locator('input[type=checkbox]').all()) await checkbox.check()
  await send(row.getByRole('button', { name: '归档并解除所选保护', exact: true }))
  const archived = evidence.operations.at(-1).result.data.state.archives.find(entry => entry.note.includes('明确解除'))
  const restore = panel.locator('form').first()
  await restore.locator('select').selectOption(archived.key)
  await restore.locator('textarea').fill('恢复解除之前的人工提示和台词保护。')
  await send(restore.getByRole('button', { name: '恢复归档保护与归属', exact: true }))
  const shot = database.prepare('SELECT * FROM storyboards WHERE id = ?').get(fixture.shotId)
  const line = database.prepare('SELECT * FROM storyboard_lines WHERE id = ?').get(fixture.lineId)
  assert.equal(shot.final_prompt_override, '受保护的人工提示')
  assert.equal(line.locked, 1); assert.equal(line.voice_locked, 1); assert.equal(line.text, '保持人工对白不变')
  evidence.after = { shot, line }; database.close()
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await row.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `recovery-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  evidence.pass = true; assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'recovery-results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
