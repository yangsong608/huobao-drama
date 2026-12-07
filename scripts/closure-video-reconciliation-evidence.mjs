import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const Database = createRequire(path.resolve('backend/package.json'))('better-sqlite3')
const database = new Database(path.join(process.env.CLOSURE_ROOT, 'test.sqlite3'))
const output = path.resolve(process.env.CLOSURE_EVIDENCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/video-reconciliation-2026-11-29')
await fs.mkdir(output, { recursive: true })
const before = database.prepare('SELECT * FROM sys_task').all()
const at = new Date().toISOString()
const tasks = ['attach', 'not-submitted', 'cancel'].map(kind => {
  const row = database.prepare(`INSERT INTO sys_task(type,episode_id,drama_id,provider,model,prompt,status,stage,error_code,error_msg,created_at,updated_at)
    VALUES('video',1,1,'controlled-offline','controlled-video',?,'failed','submission_unknown','submission_unknown',?,?,?)`).run(`Closure ${kind}`, `受控视频待核对 ${kind}`, at, at)
  return { id: Number(row.lastInsertRowid), kind }
})
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { externalProviders: false, tasks, responses: [], errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
const base = process.env.CLOSURE_BASE || 'http://127.0.0.1:5696'
async function open() {
  await page.goto(base + '/drama/1/episode/1', { waitUntil: 'networkidle' })
  await page.locator('.task-drawer-trigger').click()
}
function row(id) { return page.locator('.gen-task-row').filter({ has: page.locator('.video-task-meta-line', { hasText: `#${id}` }) }) }
async function submit(id, button, suffix, expected) {
  const pending = page.waitForResponse(response => response.url().endsWith(`/tasks/${id}/${suffix}`) && response.request().method() === 'POST')
  await row(id).getByRole('button', { name: button, exact: true }).click()
  const response = await pending
  result.responses.push({ id, suffix, status: response.status(), body: await response.json() })
  assert.equal(response.status(), expected, JSON.stringify(result.responses.at(-1)))
}
try {
  await page.addInitScript(() => { if (!localStorage.getItem('huobao:locale')) localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  await open()
  for (const task of tasks) {
    const target = row(task.id)
    await target.locator('summary', { hasText: '视频原任务核对与取消' }).click()
    await expect(target.getByLabel('核对依据', { exact: true })).toBeVisible()
    if (task.kind === 'cancel') {
      await target.getByLabel('取消依据', { exact: true }).fill('隔离验证取消本地采用，不代表供应商已取消。')
      for (const width of [1440, 768, 390]) {
        await page.setViewportSize({ width, height: 1000 })
        await target.getByRole('button', { name: '取消本地采用', exact: true }).scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(output, `cancel-form-${width}.png`) })
      }
      await submit(task.id, '取消本地采用', 'cancel', 200)
      assert.equal(database.prepare('SELECT stage FROM sys_task WHERE id=?').get(task.id).stage, 'cancelled')
      assert.ok(database.prepare('SELECT value FROM app_settings WHERE key=?').get(`video.cancel.${task.id}`))
    } else {
      if (task.kind === 'attach') await target.getByLabel('供应商任务编号', { exact: true }).fill('controlled-upstream-001')
      else await target.locator('select').selectOption('confirmed-not-submitted')
      await target.getByLabel('核对依据', { exact: true }).fill('仅受控隔离验证，无真实供应商核对。')
      if (task.kind === 'attach' && !process.env.EXPECT_VIDEO_BUG) {
        database.prepare('UPDATE sys_task SET updated_at=? WHERE id=?').run('2026-11-29T00:00:00.000Z', task.id)
        await submit(task.id, '保存核对', 'video-reconciliation', 400)
        await expect(target.getByRole('alert')).toContainText('任务已变化')
        await expect(target.getByLabel('供应商任务编号', { exact: true })).toHaveValue('controlled-upstream-001')
        assert.equal(database.prepare('SELECT stage FROM sys_task WHERE id=?').get(task.id).stage, 'submission_unknown')
        await open()
        await row(task.id).locator('summary', { hasText: '视频原任务核对与取消' }).click()
        await expect(row(task.id).getByLabel('供应商任务编号', { exact: true })).toHaveValue('controlled-upstream-001')
        await expect(row(task.id).getByLabel('核对依据', { exact: true })).toHaveValue('仅受控隔离验证，无真实供应商核对。')
        result.staleRejectedAndDraftRecovered = true
      }
      await submit(task.id, '保存核对', 'video-reconciliation', process.env.EXPECT_VIDEO_BUG ? 400 : 200)
      if (process.env.EXPECT_VIDEO_BUG) { result.reproducedMissingTimestamp = !result.responses.at(-1).body.data; break }
      const stored = database.prepare('SELECT * FROM sys_task WHERE id=?').get(task.id)
      assert.equal(stored.stage, task.kind === 'attach' ? 'reconciled_pending_recovery' : 'reconciled_not_submitted')
      if (task.kind === 'attach') assert.equal(stored.task_id, 'controlled-upstream-001')
    }
  }
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.screenshot({ path: path.join(output, `${process.env.EXPECT_VIDEO_BUG ? 'before-fix' : 'recorded'}-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  assert.deepEqual(database.prepare(`SELECT * FROM sys_task WHERE id NOT IN (${tasks.map(() => '?').join(',')})`).all(...tasks.map(task => task.id)), before)
  result.nonTargetTasksUnchanged = true
  result.persisted = tasks.map(task => database.prepare('SELECT id,stage,error_code,task_id FROM sys_task WHERE id=?').get(task.id))
  if (!process.env.EXPECT_VIDEO_BUG) {
    const snapshot = database.prepare('SELECT * FROM sys_task WHERE id=?').get(tasks[0].id)
    const repeated = await page.request.post(`${base}/api/v1/tasks/${tasks[0].id}/video-reconciliation`, { data: {
      command: 'attach-task', expectedUpdatedAt: at, note: 'Old request must not overwrite', upstreamTaskId: 'wrong-task' } })
    assert.equal(repeated.status(), 400)
    assert.deepEqual(database.prepare('SELECT * FROM sys_task WHERE id=?').get(tasks[0].id), snapshot)
    result.repeatedOldRequestRejected = true
    for (const [locale, title] of [['en', 'Reconcile or cancel video task'], ['ja', '元の動画タスク確認・取消'], ['ko', '기존 영상 작업 확인 및 취소']]) {
      await page.evaluate(value => localStorage.setItem('huobao:locale', value), locale)
      await open()
      await expect(row(tasks[2].id).locator('summary')).toHaveText(title)
      await row(tasks[2].id).locator('summary').click()
      await page.screenshot({ path: path.join(output, `recorded-${locale}-390.png`) })
    }
    result.localizedControls = ['zh', 'en', 'ja', 'ko']
  }
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, process.env.EXPECT_VIDEO_BUG ? 'before-fix.json' : 'results.json'), JSON.stringify(result, null, 2))
  database.close()
  await browser.close()
}
