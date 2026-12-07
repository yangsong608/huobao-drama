import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
const database = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'))
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/lines-2026-11-29')
await fs.mkdir(output, { recursive: true })
const ts = new Date().toISOString()
database.prepare("DELETE FROM storyboard_lines WHERE storyboard_id IN (SELECT id FROM storyboards WHERE title='四句台词验证')").run()
const shot = Number(database.prepare("INSERT INTO storyboards(episode_id,storyboard_number,title,created_at,updated_at) VALUES(1,777,'四句台词验证',?,?)").run(ts, ts).lastInsertRowid)
const ids = []
for (let i = 0; i < 4; i++) ids.push(Number(database.prepare(`INSERT INTO storyboard_lines(episode_id,drama_id,storyboard_id,line_no,text,speaker_name,speaker_type,sort_order,source,status,created_at,updated_at)
  VALUES(1,1,?,?,?,?,'dialogue',?,'manual','pending',?,?)`).run(shot, i + 1, i < 2 ? '相同文字，不同说话人。' : `验证对白${i + 1}。`, i % 2 ? '乙' : '甲', i, ts, ts).lastInsertRowid))
const other = database.prepare('SELECT * FROM storyboard_lines WHERE id NOT IN (?,?,?,?)').all(...ids)
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { controlledData: true, realAudioReview: false, errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
const base = 'http://127.0.0.1:5696'
const row = number => page.locator('.dubbing-stage .line-row').filter({ has: page.locator('.line-no', { hasText: new RegExp(`^#${number}$`) }) })
async function action(target, name, suffix) {
  const pending = page.waitForResponse(response => response.url().includes(suffix) && ['PUT', 'POST'].includes(response.request().method()))
  await target.getByRole('button', { name, exact: true }).click()
  assert.equal((await pending).status(), 200)
}
try {
  await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  await page.goto(base + '/drama/1/episode/1?panel=dubbing&step=0', { waitUntil: 'networkidle' })
  await expect(row(1).locator('.line-speaker')).toHaveText('甲')
  await expect(row(2).locator('.line-speaker')).toHaveText('乙')
  await action(row(2), '上移', '/lines/reorder')
  const sorted = database.prepare('SELECT id FROM storyboard_lines WHERE storyboard_id=? ORDER BY sort_order,line_no,id').all(shot).map(line => line.id)
  assert.deepEqual(sorted, [ids[1], ids[0], ids[2], ids[3]])
  await expect(row(2).locator('.line-speaker')).toHaveText('甲')
  await action(row(2), '锁定', `/lines/${ids[0]}`)
  await expect(row(2).getByRole('button', { name: '编辑', exact: true })).toBeDisabled()
  await expect(row(2).getByRole('button', { name: '删除', exact: true })).toBeDisabled()
  await action(row(2), '解锁', `/lines/${ids[0]}`)
  await row(2).getByRole('button', { name: '编辑', exact: true }).click()
  await row(2).locator('textarea').fill('只修改甲的人工对白。')
  const saving = page.waitForResponse(response => response.url().endsWith(`/lines/${ids[0]}`) && response.request().method() === 'PUT')
  await row(2).locator('textarea').press('Enter')
  assert.equal((await saving).status(), 200)
  assert.equal(database.prepare('SELECT text FROM storyboard_lines WHERE id=?').get(ids[1]).text, '相同文字，不同说话人。')
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.screenshot({ path: path.join(output, `lines-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  await page.reload({ waitUntil: 'networkidle' })
  await expect(row(2).locator('.line-text')).toHaveText('只修改甲的人工对白。')
  assert.deepEqual(database.prepare('SELECT * FROM storyboard_lines WHERE id NOT IN (?,?,?,?)').all(...ids), other)
  result.sameTextDifferentSpeakersPreserved = true
  result.reorderPersisted = true
  result.lockUnlockAndEditPersisted = true
  result.nonTargetLinesUnchanged = true
  result.lineIds = ids
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  database.close()
  await browser.close()
}
