import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/delivery-review-2026-11-29')
const base = 'http://127.0.0.1:5696'
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
const result = { controlledMedia: true, realContentReview: false, errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
async function get(route) {
  const response = await page.request.get(base + '/api/v1' + route)
  assert.equal(response.status(), 200)
  return (await response.json()).data
}
try {
  await page.addInitScript(() => { if (!localStorage.getItem('huobao:locale')) localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode'])) })
  const filmsBefore = await get('/episodes/1/films')
  const exportsBefore = await get('/episodes/1/exports')
  await page.goto(base + '/drama/1/episode/1?panel=export', { waitUntil: 'networkidle' })
  const review = page.locator('.delivery-review')
  await review.locator(':scope > summary').click()
  const pending = page.waitForEvent('download')
  await review.getByRole('button', { name: '下载交付清单', exact: true }).click()
  const download = await pending
  assert.equal(download.suggestedFilename(), 'episode-1-delivery.json')
  const saved = path.join(output, download.suggestedFilename())
  await download.saveAs(saved)
  const manifest = JSON.parse(await fs.readFile(saved, 'utf8'))
  const current = await get('/episodes/1/delivery-handoff')
  const { createdAt: downloadedAt, ...downloaded } = manifest
  const { createdAt: fetchedAt, ...fetched } = current
  assert.deepEqual(downloaded, fetched)
  assert.equal(manifest.format, 'huobao-delivery-handoff')
  assert.equal(manifest.episode.id, 1)
  assert.equal(manifest.review, null)
  assert.equal(manifest.evidenceStatus.persistedDelivery, 'incomplete')
  assert.equal(manifest.evidenceStatus.realProviderAcceptance, 'not-certified-by-this-manifest')
  assert.ok(manifest.blockers.length)
  await expect(review.locator('.handoff-actions')).toContainText('当前成片缺失或无法读取')
  await expect(review.locator('.handoff-actions')).toContainText('当前成片没有有效的冻结交付记录')
  assert.deepEqual(await get('/episodes/1/films'), filmsBefore)
  assert.deepEqual(await get('/episodes/1/exports'), exportsBefore)
  assert.equal(/apiKey|api_key|authorization|password|[A-Z]:[\\/]/i.test(JSON.stringify(manifest)), false)
  result.downloadMatchesPersistentState = true
  result.staleReviewNotCertified = true
  result.filmAndExportUnchanged = true
  result.noCredentialsOrHostPath = true
  result.blockers = manifest.blockers
  await review.getByLabel('混音试听起点（毫秒）', { exact: true }).fill('1000')
  await review.getByLabel('试听终点（毫秒）', { exact: true }).fill('500')
  let previewResponse = page.waitForResponse(response => response.url().endsWith('/episodes/1/mix/preview') && response.request().method() === 'POST')
  await review.getByRole('button', { name: '生成该段试听', exact: true }).click()
  assert.equal((await previewResponse).status(), 400)
  await expect(review.locator(':scope > [role="alert"]')).toBeVisible()
  await review.getByLabel('混音试听起点（毫秒）', { exact: true }).fill('0')
  await review.getByLabel('试听终点（毫秒）', { exact: true }).fill('1500')
  previewResponse = page.waitForResponse(response => response.url().endsWith('/episodes/1/mix/preview') && response.request().method() === 'POST')
  await review.getByRole('button', { name: '生成该段试听', exact: true }).click()
  assert.equal((await previewResponse).status(), 200)
  await expect(review.locator(':scope > [role="alert"]')).toHaveCount(0)
  const audio = review.locator(':scope > audio')
  await audio.evaluate(element => { element.muted = true; element.load(); return element.play() })
  result.previewAudio = await audio.evaluate(element => ({ duration: element.duration, readyState: element.readyState, error: element.error?.code || null }))
  assert.ok(Math.abs(result.previewAudio.duration - 1.5) < 0.1)
  assert.equal(result.previewAudio.error, null)
  await audio.evaluate(element => element.pause())
  result.previewInvalidRangeRecovered = true
  const legacy = review.locator('details').filter({ has: page.locator('summary', { hasText: '历史成片审核迁移' }) }).last()
  await legacy.locator(':scope > summary').click()
  const film = filmsBefore.films.find(row => row.title === 'Closure controlled export source')
  await legacy.locator('select').selectOption(String(film.id))
  const video = legacy.locator('video')
  await expect(video).toBeVisible()
  await video.evaluate(element => { element.muted = true; element.load(); return element.play() })
  await expect.poll(() => video.evaluate(element => element.readyState)).toBeGreaterThanOrEqual(2)
  result.media = await video.evaluate(async element => {
    element.muted = true
    await element.play()
    return { readyState: element.readyState, duration: element.duration, width: element.videoWidth, height: element.videoHeight, error: element.error?.code || null }
  })
  assert.ok(result.media.width > 0)
  assert.equal(result.media.error, null)
  await video.evaluate(element => element.pause())
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await review.locator('.handoff-actions').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `handoff-${width}.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
  }
  const manifestRoute = '**/api/v1/episodes/1/delivery-handoff'
  await page.route(manifestRoute, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Controlled manifest unavailable' } }) }))
  await review.getByRole('button', { name: '下载交付清单', exact: true }).click()
  await expect(review.locator('.handoff-actions [role="alert"]')).toBeVisible()
  await expect(review.getByRole('button', { name: '下载交付清单', exact: true })).toBeEnabled()
  await page.screenshot({ path: path.join(output, 'handoff-failed-390.png') })
  await page.unroute(manifestRoute)
  const retriedDownload = page.waitForEvent('download')
  await review.getByRole('button', { name: '下载交付清单', exact: true }).click()
  await retriedDownload
  await expect(review.locator('.handoff-actions [role="alert"]')).toHaveCount(0)
  result.failedDownloadRetryRecovered = true
  result.locales = []
  for (const [locale, label] of [['en', 'Download delivery manifest'], ['ja', '納品一覧をダウンロード'], ['ko', '납품 목록 다운로드']]) {
    await page.evaluate(value => localStorage.setItem('huobao:locale', value), locale)
    await page.reload({ waitUntil: 'networkidle' })
    await review.locator(':scope > summary').click()
    const button = review.getByRole('button', { name: label, exact: true })
    await expect(button).toBeVisible()
    const localizedDownload = page.waitForEvent('download')
    await button.click()
    await localizedDownload
    const displayedBlockers = await review.locator('.handoff-actions li').allTextContents()
    assert.equal(displayedBlockers.length, manifest.blockers.length)
    assert.equal(displayedBlockers.some(text => text.includes('当前') || text.includes('请完成')), false)
    await button.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(output, `handoff-${locale}-390.png`) })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    result.locales.push(locale)
  }
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'handoff-results.json'), JSON.stringify(result, null, 2))
  await browser.close()
}
