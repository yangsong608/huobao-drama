import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(path.resolve('backend/package.json'))
const Database = require('better-sqlite3')
const root = path.resolve(process.env.ASSET_ACCEPTANCE_ROOT || 'tmp/asset-state-ui-runtime')
const output = path.resolve('docs/audits/2026-11-27-full-workflow/closure-ui/asset-state-2026-11-30')
if (process.argv[2] === 'seed') {
  await fs.mkdir(root, { recursive: true })
  for (const folder of ['workspace', 'static']) await fs.mkdir(path.join(root, folder), { recursive: true })
  const source = new Database('C:/Users/Administrator/AppData/Roaming/HuobaoDrama/data/huobao.sqlite3', { readonly: true })
  assert.equal(await fs.stat(path.join(root, 'db.sqlite3')).then(() => true, () => false), false, 'Use a fresh isolated runtime')
  await source.backup(path.join(root, 'db.sqlite3')); source.close()
  const database = new Database(path.join(root, 'db.sqlite3'))
  for (const table of ['characters', 'scenes', 'props']) {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all().map(row => row.name)
    for (const name of ['canonical_name', 'identity_key', 'asset_state']) if (!columns.includes(name)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} TEXT`)
  }
  // An isolated project exercises all requested state dimensions without changing user projects.
  const at = new Date().toISOString()
  const dramaId = Number(database.prepare('INSERT INTO dramas(title,created_at,updated_at) VALUES(?,?,?)').run('资产状态集成验收', at, at).lastInsertRowid)
  const episodeId = Number(database.prepare('INSERT INTO episodes(drama_id,episode_number,title,content,script_content,created_at,updated_at) VALUES(?,1,?,?,?,?,?)').run(dramaId, '状态连续性', '陆昭从少年成长为青年，返回昼夜码头。', '## S01 | 码头 | 夜\n陆昭检查步枪。', at, at).lastInsertRowid)
  const kinds = [
    ['characters', '陆昭', '', [{ age: '16岁' }, { age: '26岁' }]],
    ['scenes', '码头', '', [{ time: '白天' }, { time: '夜晚' }]],
    ['props', '侦察步枪', '武器', [{ decoration: '黑色缠带', usageDuration: '1年' }, { decoration: '更换木护手', usageDuration: '10年' }]],
    ['props', '通信终端', '道具', [{ decoration: '无挂饰', usageDuration: '1年' }, { decoration: '挂有金属徽章', usageDuration: '5年' }]],
    ['props', '雪狼', '动物/野生', [{ growthStage: '幼体' }, { growthStage: '成体' }]],
    ['props', '装甲车', '物品/载具', [{ condition: '全新', usageDuration: '0年' }, { condition: '战损', usageDuration: '8年' }]],
    ['props', '战术系统', '系统/界面', [{ environment: '训练环境' }, { environment: '战场环境' }]],
  ]
  for (const [table, name, type, states] of kinds) {
    for (const state of states) {
      const common = [dramaId, name, name, `acceptance-${name}`, JSON.stringify(state)]
      let assetId
      if (table === 'characters') assetId = database.prepare('INSERT INTO characters(drama_id,name,canonical_name,identity_key,asset_state,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(...common, '同一主体的年龄状态', at, at).lastInsertRowid
      else if (table === 'scenes') assetId = database.prepare('INSERT INTO scenes(drama_id,location,canonical_name,identity_key,asset_state,time,prompt,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(...common, state.time, '同一地点的时段背景', at, at).lastInsertRowid
      else assetId = database.prepare('INSERT INTO props(drama_id,name,canonical_name,identity_key,asset_state,type,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(...common, type, '同一主体的不同状态', at, at).lastInsertRowid
      const [junction, column] = table === 'characters' ? ['episode_characters', 'character_id'] : table === 'scenes' ? ['episode_scenes', 'scene_id'] : ['episode_props', 'prop_id']
      database.prepare(`INSERT INTO ${junction}(episode_id,${column},created_at) VALUES(?,?,?)`).run(episodeId, assetId, at)
    }
  }
  database.close()
  await fs.writeFile(path.join(root, 'fixture.json'), JSON.stringify({ dramaId, episodeId }))
  console.log(JSON.stringify({ root, dramaId, episodeId, externalProvider: false })); process.exit(0)
}
const { chromium, expect } = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'playwright/package.json'))('playwright/test')
const fixture = JSON.parse(await fs.readFile(path.join(root, 'fixture.json'), 'utf8'))
const base = process.env.ASSET_ACCEPTANCE_BASE || 'http://127.0.0.1:5724'
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const result = { isolated: true, userDatabaseModified: false, externalProviders: false, fixture, screenshots: [], errors: [] }
page.on('pageerror', error => result.errors.push(String(error)))
await page.addInitScript(() => { localStorage.setItem('huobao:locale', 'zh'); localStorage.setItem('huobao:tours', JSON.stringify(['episode', 'drama-detail'])) })
try {
  await page.goto(`${base}/drama/${fixture.dramaId}`, { waitUntil: 'networkidle' })
  const close = page.locator('.driver-popover-close-btn'); if (await close.isVisible()) await close.click()
  await page.getByRole('button', { name: /素材库/ }).click()
  await expect(page.locator('.asset-state-label').filter({ hasText: '16岁' })).toBeVisible()
  await expect(page.locator('.asset-state-label').filter({ hasText: '26岁' })).toBeVisible()
  await expect(page.locator('.asset-state-label').filter({ hasText: '战场环境' })).toBeVisible()
  await expect(page.locator('.asset-state-label').filter({ hasText: '幼体' })).toBeVisible()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    const file = `project-states-${width}.png`; await page.screenshot({ path: path.join(output, file), fullPage: true }); result.screenshots.push(file)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${base}/drama/${fixture.dramaId}/episode/1`, { waitUntil: 'networkidle' })
  if (await close.isVisible()) await close.click()
  await page.locator('.pipe-item').filter({ hasText: '资产' }).first().click()
  await expect(page.locator('.asset-state-label').filter({ hasText: '16岁' })).toBeVisible()
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
    const file = `episode-states-${width}.png`; await page.screenshot({ path: path.join(output, file), fullPage: true }); result.screenshots.push(file)
  }
  assert.equal(await page.locator('.asset-resolution-panel').count(), 0)
  assert.deepEqual(result.errors, [])
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(result, null, 2)); await browser.close()
}
