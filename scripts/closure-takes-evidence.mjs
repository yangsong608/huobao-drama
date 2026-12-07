import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
const root = process.env.CLOSURE_ROOT
const fixture = JSON.parse(await fs.readFile(path.join(root, 'take-fixture.json'), 'utf8'))
const db = new Database(path.join(root, 'test.sqlite3'))
db.prepare('UPDATE line_takes SET is_active=0,deleted_at=NULL WHERE line_id=?').run(fixture.lineId)
db.prepare("UPDATE storyboard_lines SET active_take_id=NULL,audio_url=NULL,status='pending' WHERE id=?").run(fixture.lineId)
const otherLines = db.prepare('SELECT * FROM storyboard_lines WHERE id<>?').all(fixture.lineId)
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/takes-2026-11-29')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { controlledTone: true, realSpeechReview: false, operations: [], errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
let acceptDeletion = true
page.on('dialog', dialog => acceptDeletion ? dialog.accept() : dialog.dismiss())
const inspector = page.locator('.take-inspector')
const item = number => inspector.locator('.take-item').filter({ has: page.locator('.take-item-no', { hasText: `第 ${number} 版` }) })
const line = () => db.prepare('SELECT * FROM storyboard_lines WHERE id=?').get(fixture.lineId)
async function action(number, name, method, suffix, status) {
  const response = page.waitForResponse(response => response.url().endsWith(suffix) && response.request().method() === method)
  await item(number).getByRole('button', { name, exact: true }).click()
  const received = await response
  result.operations.push({ number, name, status: received.status(), body: await received.json() })
  assert.equal(received.status(), status)
}
async function open() {
  try { await page.goto('http://127.0.0.1:5696/drama/1/episode/1?panel=dubbing&step=2', { waitUntil: 'networkidle' }) }
  catch (error) { if (!String(error).includes('ERR_ABORTED')) throw error; await page.waitForLoadState('networkidle'); await page.goto('http://127.0.0.1:5696/drama/1/episode/1?panel=dubbing&step=2', { waitUntil: 'networkidle' }) }
  await page.locator('.dubbing-stage .line-row').first().getByRole('button', { name: '详情', exact: true }).click()
  await expect(item(1)).toBeVisible()
}
try {
  await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  await open()
  const before = line()
  await action(3, '设为当前', 'POST', `/takes/${fixture.takes[2]}/activate`, 400)
  assert.deepEqual(line(), before)
  result.staleTakeRejectedWithoutOverwrite = true
  await action(1, '设为当前', 'POST', `/takes/${fixture.takes[0]}/activate`, 200)
  assert.equal(line().active_take_id, fixture.takes[0])
  await item(1).getByRole('button', { name: '播放', exact: true }).click()
  const audio = inspector.locator('audio')
  await expect.poll(() => audio.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
  result.playback = await audio.evaluate(element => ({ duration: element.duration, error: element.error?.code || null }))
  assert.ok(Math.abs(result.playback.duration - 1) < 0.1)
  assert.equal(result.playback.error, null)
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await open()
    await expect(item(1)).toBeVisible()
    await item(1).scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `take-history-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await open()
  await expect(item(1)).toHaveClass(/is-active/)
  result.adoptionSurvivedReload = true
  acceptDeletion = false
  const beforeCancel = line()
  await item(1).getByRole('button', { name: '删除', exact: true }).click()
  assert.deepEqual(line(), beforeCancel)
  assert.equal(db.prepare('SELECT deleted_at FROM line_takes WHERE id=?').get(fixture.takes[0]).deleted_at, null)
  acceptDeletion = true
  result.cancelDeletionPreservedActiveTake = true
  await inspector.locator('.take-compare select').first().selectOption(String(fixture.takes[0]))
  await inspector.locator('.take-compare select').last().selectOption(String(fixture.takes[1]))
  await audio.evaluate(element => {
    window.__takePlaybacks = []
    element.addEventListener('playing', () => window.__takePlaybacks.push(element.currentSrc))
  })
  await inspector.getByRole('button', { name: '依次播放', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__takePlaybacks.length)).toBe(2)
  assert.equal(line().active_take_id, fixture.takes[0])
  result.comparePlayedBothWithoutAdoption = true
  await action(2, '设为当前', 'POST', `/takes/${fixture.takes[1]}/activate`, 200)
  await action(2, '删除', 'DELETE', `/takes/${fixture.takes[1]}`, 200)
  assert.equal(line().active_take_id, fixture.takes[0])
  result.deleteCurrentFellBackToMatchingTake = true
  await action(1, '删除', 'DELETE', `/takes/${fixture.takes[0]}`, 200)
  assert.equal(line().active_take_id, null)
  assert.equal(line().audio_url, null)
  assert.equal(line().status, 'pending')
  assert.equal(db.prepare('SELECT deleted_at FROM line_takes WHERE id=?').get(fixture.takes[2]).deleted_at, null)
  assert.deepEqual(db.prepare('SELECT * FROM storyboard_lines WHERE id<>?').all(fixture.lineId), otherLines)
  result.noMatchingTakeReturnsPending = true
  result.staleHistoryRetained = true
  result.nonTargetLinesUnchanged = true
  const checked = line()
  for (const invalid of [{ voice_start_ms: -1 }, { voice_duration_ms: 0 }, { speed: 2 }]) {
    const response = await page.request.put(`http://127.0.0.1:5696/api/v1/lines/${fixture.lineId}`, { data: invalid })
    assert.equal(response.status(), 400)
    assert.deepEqual(line(), checked)
  }
  result.invalidTimingAndSpeedRejectedWithoutWrite = true
  const ts = new Date().toISOString()
  const otherVoiceId = Number(db.prepare("INSERT INTO character_voices(drama_id,name,status,is_active,created_at,updated_at) VALUES(1,'非目标音色','ready',1,?,?)").run(ts, ts).lastInsertRowid)
  const otherId = Number(db.prepare("INSERT INTO storyboard_lines(episode_id,drama_id,line_no,text,voice_id,audio_url,status,created_at,updated_at) VALUES(1,1,999,'非目标音色保全',?,?,'ready',?,?)").run(otherVoiceId, fixture.url, ts, ts).lastInsertRowid)
  const otherVoiceLine = db.prepare('SELECT * FROM storyboard_lines WHERE id=?').get(otherId)
  db.prepare("UPDATE storyboard_lines SET audio_url=?,status='ready',audio_stale=0 WHERE id=?").run(fixture.url, fixture.lineId)
  const changedVoice = await page.request.put(`http://127.0.0.1:5696/api/v1/voices/${checked.voice_id}`, { data: { voice_prompt: '音色语义变化，仅影响依赖本音色的台词' } })
  assert.equal(changedVoice.status(), 200)
  assert.equal(line().audio_stale, 1)
  assert.equal(line().audio_url, fixture.url)
  assert.deepEqual(db.prepare('SELECT * FROM storyboard_lines WHERE id=?').get(otherId), otherVoiceLine)
  result.voiceChangeOnlyInvalidatedDependentLine = true
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2))
  db.close()
  await browser.close()
}
