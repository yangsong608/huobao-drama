import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))
const { chromium, expect } = require('playwright/test')
const log = await fs.readFile('C:/Users/Administrator/AppData/Roaming/HuobaoDrama/logs/startup.log', 'utf8')
const port = [...log.matchAll(/port=(\d+) userData=/g)].at(-1)[1]
const base = `http://127.0.0.1:${port}`
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/crew-defaults-2026-11-30')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const evidence = { installedBackend: true, externalModelCalls: false, errors: [], roles: [] }
page.on('pageerror', error => evidence.errors.push(String(error)))
await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode'])) })
async function data(route) { const response = await page.request.get(base + '/api/v1' + route); assert.equal(response.status(), 200); return (await response.json()).data }
try {
  const directory = await data('/crew/directory')
  for (const { type } of directory.executors) {
    const state = await data(`/crew/${type}/state`)
    assert.ok(state.head?.versionId, type)
    assert.ok(state.draft.content.locales.zh.skills)
    assert.ok(state.draft.content.locales.zh.knowledgeIds.length)
    evidence.roles.push({ type, versionId: state.head.versionId, bindings: state.draft.content.modelBindings })
  }
  const response = await page.request.post(base + '/api/v1/crew/defaults')
  assert.equal(response.status(), 200)
  assert.ok((await response.json()).data.every(row => row.status === 'preserved'))
  for (const role of evidence.roles) assert.equal((await data(`/crew/${role.type}/state`)).head.versionId, role.versionId)
  evidence.repeatPreservedVersions = true
  await page.goto(base + '/settings?tab=agents', { waitUntil: 'networkidle' })
  const items = page.locator('.skills-agent-item')
  await expect(items).toHaveCount(12)
  for (const type of ['photography', 'script_supervisor', 'prompt_generator']) {
    const item = items.filter({ hasText: type === 'photography' ? '摄影' : type === 'script_supervisor' ? '场记' : '提示词' })
    await item.click()
    await expect(page.locator('.crew-versions')).toContainText('工作包版本')
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.locator('.crew-versions').scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      await page.screenshot({ path: path.join(output, `${type}-${width}.png`) })
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
  }
  assert.deepEqual(evidence.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
