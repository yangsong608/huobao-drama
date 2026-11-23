import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

const page = read('app/views/drama/episode.vue')
const component = read('app/components/ScriptSegmentView.vue')
const useApi = read('app/composables/useApi.ts')
const useAgent = read('app/composables/useAgent.ts')
const zh = JSON.parse(read('app/locales/zh.json'))
const en = JSON.parse(read('app/locales/en.json'))

test('script panel renders segmented scene cards with mapped shots', () => {
  assert.match(page, /import ScriptSegmentView from '~\/components\/ScriptSegmentView\.vue'/)
  assert.match(page, /<ScriptSegmentView/)
  assert.match(page, /:segments="scriptSegments"/)
  assert.match(page, /:storyboards="sbs"/)
  assert.match(page, /:unassigned-shots="unassignedScriptShots"/)
  assert.match(page, /@shot-updated="onScriptShotUpdated"/)
  assert.match(page, /:bindable-assets="refBindableAssets"/)
  assert.match(page, /:video-pending-ids="pendingVideoIds"/)
  assert.match(page, /@toggle-shot-asset="onScriptShotAssetToggle"/)
  assert.match(page, /@generate-asset="onScriptAssetGenerate"/)
  assert.match(page, /@generate-video="onScriptShotGenerateVideo"/)
  assert.match(page, /void genCharImg\(asset\.id\)/)
  assert.match(page, /void genSceneImg\(asset\.id\)/)
  assert.match(page, /void genPropImg\(asset\.id\)/)
  assert.match(page, /function onScriptShotGenerateVideo[\s\S]*?void genVid\(sb\)/)
  assert.match(page, /@open-shot="focusScriptSegmentShot"/)
  assert.match(page, /@split-segment="doSegmentBreakdown"/)
  assert.match(page, /@extract-assets="doSegmentExtract"/)
  assert.match(page, /episodeAPI\.scriptSegments\(/)
  assert.match(component, /script-segment-key/)
  assert.match(component, /script-segment-list-card/)
  assert.match(component, /script-segment-detail/)
  assert.match(component, /script-segment-shot-rows/)
  assert.match(component, /script-shot-inspector/)
  assert.match(component, /selectedSegment\.shots/)
  assert.match(component, /@click="selectShot\(shot\)"/)
  assert.match(component, /unassignedShots/)
  assert.match(component, /:style="shellStyle"/)
  assert.match(component, /script-pane-resizer/)
  assert.match(component, /PromptSectionEditor/)
  assert.match(component, /@commit="saveShotPrompt"/)
  assert.match(component, /script-segment-assets/)
  assert.match(component, /selectedShotAssets/)
  assert.match(component, /emit\('generate-asset'/)
  assert.match(component, /emit\('generate-video'/)
  assert.match(component, /episode\.vid\.generateVideo/)
  assert.match(component, /SIMULTANEOUS_RE/)
  assert.match(component, /block\.simultaneous/)
})

test('刷新分段时保留已选中的分段，不卸载分段组件', () => {
  assert.match(page, /scriptSegmentsLoading && !scriptSegments\.length/)
  assert.match(page, /<ScriptSegmentView\s+v-else/)
  assert.doesNotMatch(page, /<div v-if="scriptSegmentsLoading"[\s\S]{0,240}<ScriptSegmentView\s+v-else/)
})

test('each scene can be rewritten or edited without touching other scenes', () => {
  assert.match(component, /emit\('rewrite-segment', selectedSegment\.value\)/)
  assert.match(component, /episodeAPI\.updateScriptSegment\(/)
  assert.match(page, /function doRewriteSegment\(segment\)/)
  assert.match(page, /requireTool: 'save_script_segment'/)
  assert.match(page, /extraBody: \{ segment_key: segment\.key \}/)
  assert.match(page, /function doSegmentBreakdown\(segment\)/)
  assert.match(page, /segment_key: segment\.key/)
  assert.match(page, /function doSegmentExtract\(segment\)/)
  assert.match(page, /episodeAPI\.extract\(epId\.value, target, chatModelOverride\(\), chatConfigId\(\), segment\.key\)/)
  assert.match(component, /rewriteSegmentHint/)
  assert.match(component, /splitSegmentHint/)
  assert.match(component, /extractAssetsHint/)
  assert.match(component, /saveSegment/)
})

test('script segment API and agent extra body are wired', () => {
  assert.match(useApi, /scriptSegments: \(id: number\) => api\.get\(`\/episodes\/\$\{id\}\/script-segments`\)/)
  assert.match(useApi, /updateScriptSegment: \(id: number, key: string, content: string\)/)
  assert.match(useAgent, /extraBody\?: Record<string, any>/)
  assert.match(useAgent, /\.\.\.\(options\.extraBody \|\| \{\}\)/)
})

test('segment view labels exist in Chinese and English locales', () => {
  for (const locale of [zh, en]) {
    const block = locale.episode.script
    assert.ok(locale.episode.vid.regenerateVideo, 'missing episode.vid.regenerateVideo')
    for (const key of [
      'segmentView', 'fullView', 'rewriteEpisode', 'rewriteSegment', 'segmentSummary',
      'segmentShots', 'noSegmentShots', 'editSegment', 'saveSegment', 'staleHint', 'splitStatus',
      'segmentList', 'formattedText', 'plainText', 'splitSegment', 'extractAssets', 'shotList',
      'shotInspector', 'shotInspectorEmpty', 'shotDescription', 'shotSource', 'openInProduction',
      'resizePanes', 'shotPromptDurationHint', 'assets', 'assetPanelHint', 'selectedAssets',
      'noSelectedAssets', 'removeAsset', 'noAssets', 'generateVideoHint', 'simultaneous',
    ]) {
      assert.ok(block[key], `missing episode.script.${key}`)
    }
  }
})
