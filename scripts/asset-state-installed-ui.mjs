import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright-core/package.json'))('playwright-core')
const output = path.resolve(process.env.ACCEPTANCE_OUTPUT || 'docs/audits/2026-11-27-full-workflow/closure-ui/asset-state-2026-11-30')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.connectOverCDP('http://127.0.0.1:9339')
const page = browser.contexts()[0].pages().find(page => page.url().includes('127.0.0.1'))
assert.ok(page)
const base = new URL(page.url()).origin
const evidence = {
  installed: true,
  mainWindow: true,
  realProvider: false,
  changedBusinessData: false,
  base,
  activeRows: {},
  visibleSubjects: {},
  multiStateSubjects: {},
  screenshots: [],
  viewports: {},
  errors: [],
}
page.on('pageerror', error => evidence.errors.push(String(error)))
try {
  const health = await page.request.get(base + '/api/v1/health')
  assert.equal(health.status(), 200)
  const listed = (await (await page.request.get(base + '/api/v1/dramas')).json()).data
  const projects = Array.isArray(listed) ? listed : listed.items || listed.list
  const candidates = await Promise.all(projects.map(async project => (await (await page.request.get(base + '/api/v1/dramas/' + project.id)).json()).data))
  const data = candidates.sort((a, b) => b.characters.length + b.scenes.length + b.props.length - a.characters.length - a.scenes.length - a.props.length)[0]
  const active = Object.fromEntries(['characters', 'scenes', 'props'].map(table => [
    table,
    data[table].filter(row => !row.deleted_at),
  ]))
  const groups = table => {
    const result = new Map()
    for (const row of active[table]) {
      const key = row.identity_key || row.identityKey || `row:${row.id}`
      result.set(key, [...(result.get(key) || []), row])
    }
    return [...result.values()]
  }
  const stateOf = row => {
    const raw = row.asset_state || row.assetState || row.time || '{}'
    try {
      const value = typeof raw === 'string' ? JSON.parse(raw) : raw
      return JSON.stringify(Object.entries(value || {}).filter(([, item]) => String(item ?? '').trim()))
    } catch {
      return String(raw)
    }
  }
  const grouped = Object.fromEntries(['characters', 'scenes', 'props'].map(table => [table, groups(table)]))
  evidence.activeRows = Object.fromEntries(Object.entries(active).map(([table, rows]) => [table, rows.length]))
  evidence.visibleSubjects = Object.fromEntries(Object.entries(grouped).map(([table, rows]) => [table, rows.length]))
  evidence.multiStateSubjects = Object.fromEntries(Object.entries(grouped).map(([table, rows]) => [
    table,
    rows.filter(group => new Set(group.map(stateOf)).size > 1).length,
  ]))
  assert.deepEqual(evidence.activeRows, { characters: 5, scenes: 3, props: 12 })
  assert.deepEqual(evidence.visibleSubjects, { characters: 3, scenes: 3, props: 11 })
  assert.ok([...data.characters, ...data.scenes, ...data.props].every(row => row.identity_key && row.canonical_name && row.asset_state))

  await page.goto(base + '/drama/' + data.id, { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn'); if (await close.isVisible()) await close.click()
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.locator('.asset-groups').waitFor({ state: 'visible' })
  const cardCounts = {
    characters: await page.locator('.asset-groups .character-asset-card').count(),
    scenesAndProps: await page.locator('.asset-groups .asset-card:not(.character-asset-card)').count(),
  }
  evidence.cardCounts = cardCounts
  assert.equal(cardCounts.characters, evidence.visibleSubjects.characters)
  assert.equal(cardCounts.scenesAndProps, evidence.visibleSubjects.scenes + evidence.visibleSubjects.props)
  const multiStateLabels = await page.locator('.asset-groups .asset-state-label').filter({ hasText: '个关联状态' }).count()
  evidence.multiStateLabels = multiStateLabels
  assert.equal(
    multiStateLabels,
    evidence.multiStateSubjects.characters + evidence.multiStateSubjects.scenes + evidence.multiStateSubjects.props,
  )

  for (const [name, width, height] of [
    ['desktop', 1366, 900],
    ['tablet', 768, 900],
    ['mobile', 390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    const metrics = await page.evaluate(() => ({
      innerWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    }))
    assert.equal(metrics.overflow, false, `${name}: asset page root overflow`)
    const file = `installed-assets-${name}-${width}.png`
    await page.screenshot({ path: path.join(output, file), fullPage: true })
    evidence.screenshots.push(file)
    evidence.viewports[name] = metrics
  }

  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'installed-ui.json'), JSON.stringify(evidence, null, 2)); await browser.close()
}
