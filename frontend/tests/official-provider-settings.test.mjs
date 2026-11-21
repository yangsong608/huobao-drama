import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 计划点6b：AI 服务域（供应商预设/火宝快捷/连接测试）已组件化迁入 AiServiceSettings.vue，
// 源码断言随迁改为「页面 + 面板」拼接读取（断言本身零改动）
const settingsPage = [
  readFileSync(new URL('../app/pages/settings.vue', import.meta.url), 'utf8'),
  readFileSync(new URL('../app/components/settings/AiServiceSettings.vue', import.meta.url), 'utf8'),
].join('\n')
const useApi = readFileSync(new URL('../app/composables/useApi.ts', import.meta.url), 'utf8')

function providerPresetBlock(serviceType) {
  const presetsStart = settingsPage.indexOf('const providerPresets = {')
  assert.notEqual(presetsStart, -1, 'missing providerPresets')
  const marker = `  ${serviceType}: {`
  const start = settingsPage.indexOf(marker, presetsStart)
  assert.notEqual(start, -1, `missing ${serviceType} provider presets`)
  const end = settingsPage.indexOf('\n  },', start)
  assert.notEqual(end, -1, `unterminated ${serviceType} provider presets`)
  return settingsPage.slice(start, end)
}

test('settings page exposes official provider templates only', () => {
  assert.doesNotMatch(settingsPage, /provider:\s*'chatfire'/i)
  assert.doesNotMatch(settingsPage, /openrouter/i)
  assert.doesNotMatch(settingsPage, /huobaoPreset/i)
  assert.doesNotMatch(settingsPage, /applyHuobaoPreset/i)
  assert.doesNotMatch(settingsPage, /\/huobao-preset/)
  assert.doesNotMatch(useApi, /api\.firemux\.com/i)
  assert.doesNotMatch(useApi, /applyHuobaoPreset/i)
  assert.doesNotMatch(useApi, /openrouter/i)
  assert.doesNotMatch(useApi, /huobaoPreset/i)
  assert.doesNotMatch(useApi, /\/huobao-preset/)

  assert.match(settingsPage, /const providers = \['gemini', 'openai', 'volcengine', 'minimax', 'aliyun', 'qwen3-tts', 'openai-compatible', 'comfyui'\]/)
  assert.match(settingsPage, /https:\/\/generativelanguage\.googleapis\.com/)
  assert.match(settingsPage, /https:\/\/api\.openai\.com/)
  assert.match(settingsPage, /https:\/\/ark\.cn-beijing\.volces\.com/)
  assert.match(settingsPage, /https:\/\/dashscope\.aliyuncs\.com/)
  assert.match(settingsPage, /https:\/\/openspeech\.bytedance\.com/)
  assert.match(settingsPage, /http:\/\/127\.0\.0\.1:8188/)
  assert.doesNotMatch(settingsPage, /https:\/\/api\.deepseek\.com/)
  assert.doesNotMatch(settingsPage, /https:\/\/api\.vidu\.com/)
  assert.doesNotMatch(settingsPage, /\['ali'|'ali',|, 'ali'\]/)
  assert.match(settingsPage, /火宝快捷配置/)
  assert.match(settingsPage, /applyHuobaoQuickConfig/)
  assert.doesNotMatch(settingsPage, /https:\/\/api\.minimax\.io/)
})

test('settings page offers official default model IDs', () => {
  assert.match(settingsPage, /gemini-3\.1-pro-preview/)
  assert.match(settingsPage, /gemini-3\.8-flash/)
  assert.match(settingsPage, /gemini-3-flash-preview/)
  assert.match(settingsPage, /gpt-5\.6-terra/)
  assert.match(settingsPage, /deepseek-v4-flash/)
  assert.match(settingsPage, /gemini-3-pro-image/)
  assert.match(settingsPage, /gemini-3\.1-flash-image/)
  assert.match(settingsPage, /gpt-image-2/)
  assert.match(settingsPage, /doubao-seedance-2-0-260128/)
  assert.match(settingsPage, /doubao-seedance-2-0-fast-260128/)
  assert.match(settingsPage, /doubao-seedance-2-0-mini-260615/)
  assert.match(settingsPage, /wan3\.0-video-prime/)
  assert.match(settingsPage, /wan3\.0-video/)
  assert.match(settingsPage, /wan2\.5-t2v-preview/)
  assert.match(settingsPage, /doubao-seedance-1-0-pro-250528/)
  assert.match(settingsPage, /doubao-seedream-4-0-250828/)
  assert.match(settingsPage, /qwen-image/)
  assert.match(settingsPage, /cosyvoice-v2/)
  assert.match(settingsPage, /seed-tts-2\.0/)
  assert.match(settingsPage, /deepseek-v4-pro/)
  assert.match(settingsPage, /MiniMax-H3/)
  assert.doesNotMatch(settingsPage, /gpt-5\.4/)
  assert.doesNotMatch(settingsPage, /doubao-seed-1-6/)
  assert.doesNotMatch(settingsPage, /wan2\.6-t2i/)
  assert.doesNotMatch(settingsPage, /wan2\.6-i2v-flash/)
  assert.doesNotMatch(settingsPage, /viduq3-turbo/)
  assert.doesNotMatch(settingsPage, /viduq3-pro/)
  assert.doesNotMatch(settingsPage, /gemini-2\.5-flash/)
  assert.doesNotMatch(settingsPage, /gpt-4\.1-mini/)
  assert.doesNotMatch(settingsPage, /gpt-image-1/)
  assert.doesNotMatch(settingsPage, /gemini-3-pro-image-preview/)
  assert.doesNotMatch(settingsPage, /gemini-3\.1-flash-image-preview/)
  assert.doesNotMatch(settingsPage, /speech-2\.8-hd/)
})

test('all service configs expose the connection test button', () => {
  assert.match(settingsPage, /class="btn btn-ghost btn-sm" @click="testExistingCfg\(c\)">\{\{ t\('settings\.ai\.test'\) \}\}/)
  assert.doesNotMatch(settingsPage, /v-if="st\.type === 'text'" class="btn btn-ghost btn-sm" @click="testExistingCfg/)
})

test('settings page offers the supported official provider presets', () => {
  assert.match(providerPresetBlock('text'), /deepseek-v4-pro/)
  assert.doesNotMatch(providerPresetBlock('text'), /minimax/i)
  assert.doesNotMatch(providerPresetBlock('image'), /minimax/i)
  assert.match(providerPresetBlock('image'), /gpt-image-2/)
  assert.match(providerPresetBlock('image'), /doubao-seedream-4-0-250828/)
  assert.match(providerPresetBlock('image'), /qwen-image/)
  assert.match(providerPresetBlock('image'), /comfyui/)
  assert.match(providerPresetBlock('video'), /volcengine/)
  assert.match(providerPresetBlock('video'), /minimax/)
  assert.match(providerPresetBlock('video'), /aliyun/)
  assert.match(providerPresetBlock('video'), /comfyui/)
  assert.doesNotMatch(providerPresetBlock('video'), /'vidu'/i)
  // V2 语音服务：本地 Qwen3-TTS、阿里云/豆包云语音与 OpenAI 兼容本地服务
  assert.match(providerPresetBlock('audio'), /qwen3-tts/)
  assert.match(providerPresetBlock('audio'), /Qwen3-TTS-12Hz-1\.7B-VoiceDesign/)
  assert.match(providerPresetBlock('audio'), /aliyun/)
  assert.match(providerPresetBlock('audio'), /volcengine/)
  assert.match(providerPresetBlock('audio'), /openai-compatible/)
})

test('Huobao quick config includes Wan 3.0 through the Qwen gateway route', () => {
  const quickStart = settingsPage.indexOf('const huobaoQuickConfigs = computed(() => {')
  assert.notEqual(quickStart, -1)
  const quickConfigs = settingsPage.slice(quickStart, settingsPage.indexOf('\n})', quickStart) + 3)
  assert.match(quickConfigs, /provider:\s*'aliyun'/)
  assert.ok(quickConfigs.includes('base_url: `${base}/qwen`'), 'missing Qwen gateway route')
  assert.match(quickConfigs, /model:\s*\['wan3\.0-video', 'wan3\.0-video-prime'\]/)
  // 节点跟随界面语言：中文 .cn，其他 .com
  assert.match(settingsPage, /const huobaoSiteUrl = computed\(\(\) => `https:\/\/api\.firemux\.\$\{huobaoRegion\.value\}`\)/)
})
