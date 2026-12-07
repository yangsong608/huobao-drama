import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import path from 'node:path'
import { distinctAssetStates } from '../frontend/app/utils/asset-state-display.js'

const dependencyRoot = process.env.CODEX_NODE_MODULES
if (!dependencyRoot) throw new Error('Set CODEX_NODE_MODULES to the browser test dependency directory')

const require = createRequire(path.join(dependencyRoot, 'playwright-core/package.json'))
const { chromium } = require('playwright-core')
const base = process.env.FLOW_UI_BASE || 'http://localhost:3014'
const configuredApiBase = process.env.FLOW_UI_API_BASE || 'http://127.0.0.1:5681'
const installed = process.env.FLOW_UI_INSTALLED === 'true'
const output = path.resolve(
  process.env.FLOW_UI_OUTPUT
  || 'docs/audits/2026-11-27-full-workflow/closure-ui/flow-cutover-2026-12-01',
)
const expectedNodes = ['source', 'd0', 'script', 'assets', 'd1', 'storyboard']
const expectedStages = [
  'rewrite',
  'extract',
  'voices',
  'asset_images',
  'storyboard_plan',
  'sound_plan',
  'plan_pair',
  'storyboards',
  'video_prompts',
  'videos',
  'dub',
]
const expectedSubstages = [
  'plan',
  'specialists',
  'sound_plan',
  'approve_pair',
  'split',
  'first_frames',
  'video_prompts',
  'videos',
  'lines_prepare',
  'voice_assign',
  'sound_generate',
  'dub',
  'mix',
  'subtitles',
  'edit',
  'export',
  'confirm',
]
const expectedViewports = [
  ['desktop', 1440, 900],
  ['tablet', 768, 900],
  ['mobile', 390, 844],
]

await fs.mkdir(output, { recursive: true })
const browser = installed
  ? await chromium.connectOverCDP(process.env.FLOW_UI_CDP || 'http://127.0.0.1:9339')
  : await chromium.launch({ headless: true, channel: 'chrome' })
const evidence = {
  source: process.env.FLOW_UI_SOURCE || 'normal-source-ui',
  installed,
  externalProviders: false,
  apiBase: installed ? null : configuredApiBase,
  projectId: null,
  episodeId: null,
  assertions: [],
  nodeAudit: [],
  stageAudit: [],
  substageAudit: [],
  assets: {},
  screenshots: [],
  viewports: {},
  expectedMissingResponses: [],
  errors: [],
}
let currentPage = null

function pass(name, details = null) {
  evidence.assertions.push({ name, ok: true, details })
}

function normalizeItems(value) {
  if (Array.isArray(value)) return value
  return value?.items || value?.list || []
}

function narratorCharacter(row) {
  const text = `${row?.name || ''} ${row?.role || ''}`.toLowerCase()
  return ['旁白', '画外音', 'narrator', 'ナレーター', 'ナレーション', '내레이션', '해설']
    .some(token => text.includes(token))
}

function actionRows(locator) {
  return locator.evaluateAll(nodes => nodes.map(node => ({
    id: node.dataset.actionId,
    enabled: node.dataset.enabled === 'true',
    reason: node.getAttribute('title') || '',
  })))
}

async function assertActionParity(locator, expected, label) {
  const expectedIds = expected.map(item => item.id)
  const deadline = Date.now() + 5000
  let rows = []
  do {
    rows = await actionRows(locator).catch(() => [])
    if (rows.map(item => item.id).join('\u0000') === expectedIds.join('\u0000')) break
    await new Promise(resolve => setTimeout(resolve, 50))
  } while (Date.now() < deadline)
  assert.deepEqual(
    rows.map(item => item.id),
    expectedIds,
    `${label}: action ids`,
  )
  const visible = rows
  for (const item of expected) {
    const row = visible.find(candidate => candidate.id === item.id)
    assert.ok(row, `${label}: missing UI action ${item.id}`)
    assert.equal(row.enabled, Boolean(item.enabled), `${label}: ${item.id} enabled mismatch`)
    if (item.reason) assert.equal(row.reason, item.reason, `${label}: ${item.id} reason mismatch`)
  }
}

async function assertNoRawWorkflowKeys(locator, label) {
  assert.equal(
    (await locator.innerText()).includes('episode.workflowState.'),
    false,
    `${label}: raw workflow i18n key is visible`,
  )
}

try {
  const context = installed
    ? browser.contexts()[0]
    : await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = installed
    ? context.pages().find(item => /^https?:/.test(item.url()))
    : await context.newPage()
  currentPage = page
  assert.ok(page, installed ? 'installed episode window must be available' : 'source page must be available')

  const runtimeBase = installed ? new URL(page.url()).origin : base
  const apiBase = installed ? runtimeBase : configuredApiBase
  evidence.apiBase = apiBase
  page.on('pageerror', error => evidence.errors.push(String(error)))
  page.on('console', message => {
    const text = message.text()
    if (message.type() === 'error' && !text.includes('Failed to load resource: the server responded with a status of 404')) {
      evidence.errors.push(`console: ${text}`)
    }
  })
  page.on('requestfailed', request => {
    evidence.errors.push(`requestfailed: ${request.method()} ${request.url()} ${request.failure()?.errorText || ''}`)
  })
  page.on('response', response => {
    if (response.status() < 400) return
    const pathname = new URL(response.url()).pathname
    const expectedMissing = response.status() === 404 && (
      pathname === '/api/v1/remote/status'
      || /^\/api\/v1\/storyboard-v2\/(?:director-)?plans\/latest\/\d+$/.test(pathname)
    )
    const row = {
      status: response.status(),
      method: response.request().method(),
      path: pathname,
    }
    if (expectedMissing) {
      evidence.expectedMissingResponses.push(row)
    } else {
      evidence.errors.push(`http: ${row.method} ${row.path} -> ${row.status}`)
    }
  })

  if (!installed) {
    await page.addInitScript(() => {
      localStorage.setItem('huobao:locale', 'zh')
      localStorage.setItem('huobao:tours', JSON.stringify(['settings', 'episode']))
    })
    await page.route('**/api/**', async route => {
      const incoming = new URL(route.request().url())
      const target = new URL(`${incoming.pathname}${incoming.search}`, apiBase)
      const response = await route.fetch({ url: target.href })
      await route.fulfill({ response })
    })
    await page.route('**/static/**', async route => {
      const incoming = new URL(route.request().url())
      const target = new URL(`${incoming.pathname}${incoming.search}`, apiBase)
      const response = await route.fetch({ url: target.href })
      await route.fulfill({ response })
    })
  }

  async function apiJson(resource) {
    const response = await page.request.get(`${apiBase}/api/v1${resource}`)
    assert.equal(response.status(), 200, `GET ${resource} -> ${response.status()}`)
    return (await response.json()).data
  }

  const listed = await apiJson('/dramas')
  const projects = normalizeItems(listed)
  const project = projects.find(item => item.episodes?.length)
  assert.ok(project, 'at least one project with an episode is required')

  const candidates = []
  for (const episode of project.episodes) {
    const workflowState = await apiJson(`/episodes/${episode.id}/workflow-state`)
    const productionFlow = await apiJson(`/episodes/${episode.id}/production-flow`)
    candidates.push({ episode, workflowState, productionFlow })
  }
  candidates.sort((left, right) => {
    const score = candidate =>
      Number(candidate.productionFlow.records?.length || 0) * 100
      + (candidate.productionFlow.roles || []).filter(role => role.records?.length).length * 10
    return score(right) - score(left)
  })
  const selected = candidates[0]
  evidence.projectId = project.id
  evidence.episodeId = selected.episode.id

  const stateResponse = await page.goto(
    `${runtimeBase}/drama/${project.id}/episode/${selected.episode.episode_number}`,
    { waitUntil: 'networkidle' },
  )
  assert.ok(stateResponse?.ok(), `episode page HTTP ${stateResponse?.status()}`)
  await page.locator('.production-flow').waitFor()

  const workflowState = await apiJson(`/episodes/${selected.episode.id}/workflow-state`)
  const productionFlow = await apiJson(`/episodes/${selected.episode.id}/production-flow`)
  assert.deepEqual(workflowState.nodeOrder, expectedNodes)
  assert.deepEqual(workflowState.executionOrder, expectedStages)
  assert.deepEqual(workflowState.substageOrder, expectedSubstages)
  assert.deepEqual(productionFlow.stageOrder, expectedStages)
  pass('authoritative order', { nodes: 6, stages: 11, substages: 17 })

  const workflowActionIds = new Set()
  for (const node of Object.values(workflowState.nodes || {})) {
    for (const action of node.actions || []) workflowActionIds.add(action.id)
    if (node.recovery?.action) workflowActionIds.add(node.recovery.action)
    for (const stage of node.substages || []) {
      for (const action of stage.actions || []) workflowActionIds.add(action.id)
      if (stage.recovery?.action) workflowActionIds.add(stage.recovery.action)
    }
  }
  for (const stage of workflowState.executionStages || []) {
    for (const action of stage.actions || []) workflowActionIds.add(action.id)
    if (stage.recovery?.action) workflowActionIds.add(stage.recovery.action)
  }
  const actionTranslationAudit = {}
  for (const locale of ['zh', 'en', 'ja', 'ko']) {
    const messages = JSON.parse(await fs.readFile(
      path.resolve(`frontend/app/locales/${locale}.json`),
      'utf8',
    ))
    const actions = messages.episode?.workflowState?.actions || {}
    const missing = [...workflowActionIds].filter(id => typeof actions[id] !== 'string').sort()
    assert.deepEqual(missing, [], `${locale}: missing workflow action labels`)
    actionTranslationAudit[locale] = { count: workflowActionIds.size, missing }
  }
  evidence.actionTranslationAudit = actionTranslationAudit
  pass('workflow actions have labels in all four locales', actionTranslationAudit)

  const menu = page.locator('.pipeline [data-workflow-node-id]')
  await menu.first().waitFor()
  assert.deepEqual(
    await menu.evaluateAll(nodes => nodes.map(node => node.dataset.workflowNodeId)),
    expectedNodes,
    'six-object menu order',
  )
  pass('six-object menu')

  const flowStages = page.locator('.production-flow [data-stage-id]')
  assert.deepEqual(
    await flowStages.evaluateAll(nodes => nodes.map(node => node.dataset.stageId)),
    expectedStages,
    'production-flow stage order',
  )
  for (const stage of workflowState.executionStages) {
    const locator = page.locator(`.production-flow [data-stage-id="${stage.id}"]`)
    assert.equal(await locator.getAttribute('data-state'), stage.state, `${stage.id}: stage state`)
    assert.equal(await locator.getAttribute('data-current-role'), stage.currentRole || '')
    assert.equal(await locator.getAttribute('data-result-summary'), stage.result?.summary || '')
    assert.equal(await locator.getAttribute('data-recovery-status'), stage.recovery?.status || 'not_needed')
    assert.equal(await locator.getAttribute('data-recovery-mode'), stage.recovery?.mode || 'none')
    assert.equal(await locator.getAttribute('data-recovery-action'), stage.recovery?.action || '')
    evidence.stageAudit.push({
      id: stage.id,
      state: stage.state,
      role: stage.currentRole,
      result: stage.result?.summary || null,
      recovery: stage.recovery,
    })
  }
  pass('eleven production stages match API', { count: evidence.stageAudit.length })

  const nodeAudit = []
  for (const nodeId of expectedNodes) {
    const node = workflowState.nodes[nodeId]
    assert.ok(node, `${nodeId}: workflow node missing`)
    const button = page.locator(`.pipeline [data-workflow-node-id="${nodeId}"]`)
    await button.click()
    const status = page.locator(`.workflow-page-status-shell[data-node-id="${nodeId}"]`)
    await status.waitFor()
    assert.equal(await status.getAttribute('data-state'), node.state, `${nodeId}: page state`)
    assert.equal(await status.getAttribute('data-current-role'), node.currentRole || '', `${nodeId}: role`)
    assert.equal(await status.getAttribute('data-result-summary'), node.result?.summary || '', `${nodeId}: result`)
    assert.equal(await status.getAttribute('data-invalidates'), (node.invalidation || []).join(','), `${nodeId}: invalidation`)
    assert.equal(await status.getAttribute('data-recovery-status'), node.recovery?.status || 'not_needed')
    assert.equal(await status.getAttribute('data-recovery-mode'), node.recovery?.mode || 'none')
    assert.equal(await status.getAttribute('data-recovery-action'), node.recovery?.action || '')

    await assertActionParity(
      page.locator('.workflow-page-status .workflow-status-actions [data-action-id]'),
      node.actions || [],
      `${nodeId} page actions`,
    )
    if (node.recovery?.status === 'ready' && node.recovery?.automatic && node.recovery?.action) {
      const recoveryAction = page.locator(
        `.workflow-page-status [data-recovery-action-id="${node.recovery.action}"]`,
      )
      await recoveryAction.waitFor()
    }
    await assertNoRawWorkflowKeys(status, `${nodeId} page`)
    const row = {
      id: nodeId,
      state: node.state,
      currentRole: node.currentRole,
      result: node.result?.summary || null,
      actions: (node.actions || []).map(item => ({
        id: item.id,
        enabled: item.enabled,
        reason: item.reason,
        invalidates: item.invalidates,
      })),
      invalidation: node.invalidation,
      recovery: node.recovery,
    }
    nodeAudit.push(row)
    evidence.nodeAudit.push(row)
  }
  pass('six node pages match status, role, result, actions, invalidation and recovery', { count: nodeAudit.length })

  await page.locator('.pipeline [data-workflow-node-id="assets"]').click()
  await page.locator('.workflow-page-status-shell[data-node-id="assets"]').waitFor()
  const assetSources = {
    character: await apiJson(`/episodes/${selected.episode.id}/characters`),
    scene: await apiJson(`/episodes/${selected.episode.id}/scenes?scope=all`),
    prop: await apiJson(`/episodes/${selected.episode.id}/props?scope=all`),
  }
  const expectedAssetRows = [
    ...distinctAssetStates(assetSources.character.filter(item => !narratorCharacter(item))),
    ...distinctAssetStates(assetSources.scene),
    ...distinctAssetStates(assetSources.prop),
  ]
  const assetCards = page.locator('.content-panel [data-asset-kind]')
  await page.waitForTimeout(150)
  const cards = await assetCards.evaluateAll(nodes => nodes.map(node => ({
    kind: node.dataset.assetKind,
    id: Number(node.dataset.assetId),
    identity: node.dataset.assetIdentityKey || '',
    stateCount: Number(node.dataset.assetStateCount || 1),
  })))
  assert.equal(cards.length, expectedAssetRows.length, 'asset card count must use identity grouping')
  const cardIdentities = cards.map(card => card.identity ? `identity:${card.identity}` : `row:${card.id}`)
  assert.equal(new Set(cardIdentities).size, cardIdentities.length, 'same identity must not render twice')
  assert.deepEqual(
    [...new Set(cards.map(card => card.id))].sort((left, right) => left - right),
    [...new Set(expectedAssetRows.map(item => Number(item.id)))].sort((left, right) => left - right),
  )
  const characterMeta = page.locator('.studio-meta-inline[data-character-count]').first()
  await characterMeta.waitFor()
  assert.equal(
    Number(await characterMeta.getAttribute('data-character-count')),
    distinctAssetStates(assetSources.character.filter(item => !narratorCharacter(item))).length,
    'topbar character count must use identity grouping',
  )
  assert.equal(
    Number(await characterMeta.getAttribute('data-character-row-count')),
    assetSources.character.length,
    'topbar raw character row count must remain observable',
  )
  evidence.assets = {
    rawRows: {
      character: assetSources.character.length,
      scene: assetSources.scene.length,
      prop: assetSources.prop.length,
    },
    groupedCards: cards.length,
    cards,
  }
  pass('asset history rows are grouped by identity and not duplicated in UI', evidence.assets)
  await screenshotViewports('assets')
  await page.setViewportSize({ width: 1440, height: 900 })

  await page.locator('.pipeline [data-workflow-node-id="storyboard"]').click()
  const storyboard = page.locator('.v3-workflow')
  await storyboard.waitFor()
  const substageCards = page.locator('.v3-step[data-substage-id]')
  assert.deepEqual(
    await substageCards.evaluateAll(nodes => nodes.map(node => node.dataset.substageId)),
    expectedSubstages,
    '17 storyboard substages',
  )
  const storyboardState = workflowState.nodes.storyboard.substages
  for (const substage of storyboardState) {
    const card = page.locator(`.v3-step[data-substage-id="${substage.id}"]`)
    assert.equal(await card.getAttribute('data-state'), substage.state, `${substage.id}: state`)
    assert.equal(await card.getAttribute('data-current-role'), substage.currentRole || '', `${substage.id}: role`)
    assert.equal(await card.getAttribute('data-result-summary'), substage.result?.summary || '', `${substage.id}: result`)
    assert.equal(await card.getAttribute('data-invalidates'), (substage.invalidation || []).join(','), `${substage.id}: invalidation`)
    assert.equal(await card.getAttribute('data-recovery-status'), substage.recovery?.status || 'not_needed')
    assert.equal(await card.getAttribute('data-recovery-mode'), substage.recovery?.mode || 'none')
    assert.equal(await card.getAttribute('data-recovery-action'), substage.recovery?.action || '')
    await assertActionParity(
      card.locator('.v3-action-list [data-action-id]'),
      substage.actions || [],
      `${substage.id} actions`,
    )
    if (substage.recovery?.status === 'ready' && substage.recovery?.automatic && substage.recovery?.action) {
      const recoveryAction = card.locator(`[data-recovery-action-id="${substage.recovery.action}"]`)
      await recoveryAction.waitFor()
    }
    await assertNoRawWorkflowKeys(card, substage.id)
    evidence.substageAudit.push({
      id: substage.id,
      state: substage.state,
      role: substage.currentRole,
      result: substage.result?.summary || null,
      actions: (substage.actions || []).map(item => ({
        id: item.id,
        enabled: item.enabled,
        reason: item.reason,
        invalidates: item.invalidates,
      })),
      invalidation: substage.invalidation,
      recovery: substage.recovery,
    })
  }
  pass('seventeen storyboard substages match state, actions, invalidation and recovery', { count: 17 })

  async function screenshotViewports(prefix) {
    for (const [name, width, height] of expectedViewports) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(100)
      const metrics = await page.evaluate(() => ({
        innerWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      }))
      assert.equal(metrics.overflow, false, `${prefix}/${name}: root overflow`)
      const file = `${prefix}-${name}-${width}.png`
      await page.screenshot({ path: path.join(output, file), fullPage: true })
      evidence.screenshots.push(file)
      evidence.viewports[`${prefix}-${name}`] = metrics
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await screenshotViewports('storyboard')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('.studio-actions [data-open-production-flow]').click()
  await page.locator('.production-flow').waitFor()
  const flowStageCards = page.locator('.production-flow [data-stage-id]')
  await flowStageCards.nth(expectedStages.length - 1).waitFor()
  assert.equal(await flowStageCards.count(), expectedStages.length, 'production-flow must finish loading before evidence')
  await assertNoRawWorkflowKeys(page.locator('.production-flow'), 'production flow')
  await page.setViewportSize({ width: 1440, height: 900 })
  await screenshotViewports('flow')

  assert.deepEqual(evidence.errors, [])
  pass('browser page errors', { count: 0 })

  await fs.writeFile(
    path.join(output, 'api-snapshots.json'),
    JSON.stringify({ workflowState, productionFlow, assetSources }, null, 2),
  )
} catch (error) {
  evidence.error = error instanceof Error ? error.stack || error.message : String(error)
  if (currentPage) {
    await currentPage.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {})
    await currentPage.content()
      .then(html => fs.writeFile(path.join(output, 'failure.html'), html))
      .catch(() => {})
  }
  throw error
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2))
  await browser.close()
}
