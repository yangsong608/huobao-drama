import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 计划点6b：AI 服务域（含网关工作流加载/收集逻辑）已组件化迁入 AiServiceSettings.vue，
// 源码断言随迁改为「页面 + 面板」拼接读取（断言本身零改动）
const settingsPage = [
  readFileSync(new URL('../app/pages/settings.vue', import.meta.url), 'utf8'),
  readFileSync(new URL('../app/components/settings/AiServiceSettings.vue', import.meta.url), 'utf8'),
].join('\n')

test('gateway workflow loading unwraps the API envelope', () => {
  assert.match(settingsPage, /const result = await aiConfigAPI\.comfyWorkflows\(/)
  assert.match(
    settingsPage,
    /const workflows = Array\.isArray\(result\)\s*\n?\s*\? result\s*\n?\s*: \(Array\.isArray\(result\?\.workflows\) \? result\.workflows : \[\]\)/,
  )
  assert.match(settingsPage, /gwWorkflows\.value = workflows/)
})

test('gateway workflow selection falls back to the first returned workflow', () => {
  assert.match(settingsPage, /cfgForm\.provider_settings\.workflow_slug = gwWorkflows\.value\[0\]\.slug/)
  assert.match(settingsPage, /const current = cfgForm\.provider_settings\.workflow_slug/)
  assert.match(settingsPage, /!gwWorkflows\.value\.some\(item => item\.slug === current\)/)
})

test('gateway config persists slug and drops legacy JSON fields', () => {
  assert.match(settingsPage, /: \['workflow_slug', 'negative_prompt', 'seed'\]/)
  assert.match(settingsPage, /\? \['workflow_slug', 'negative_prompt', 'seed', 'fps', 'client_id'\]/)
  assert.match(settingsPage, /\? \['workflow', 'output_node', 'output_key'\]\s*\n?\s*: \['workflow_slug'\]/)
  assert.match(settingsPage, /throw new Error\(t\('settings\.cfg\.gatewayWorkflowRequired'\)\)/)
})
