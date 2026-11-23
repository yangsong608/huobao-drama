import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

// 计划点8：声音计划域迁至 composables/useSoundPlan.js，末帧资产/提示词引用域迁至 composables/useFrameAssets.js；
// 计划点9：视频生成门禁/单镜与批量生成/模型能力迁至 composables/useVideoGeneration.js；
// 断言零改动，源按页面 + 迁出文件拼接读取
const episode = [
  readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8'),
  readFileSync(new URL('../app/composables/useSoundPlan.js', import.meta.url), 'utf8'),
  readFileSync(new URL('../app/composables/useFrameAssets.js', import.meta.url), 'utf8'),
  readFileSync(new URL('../app/composables/useVideoGeneration.js', import.meta.url), 'utf8'),
].join('\n')
const editor = readFileSync(new URL('../app/components/PromptSectionEditor.vue', import.meta.url), 'utf8')
// 计划点7：流水线追踪抽屉迁至 components/episode/PipelineTraceDrawer.vue
const traceDrawer = readFileSync(new URL('../app/components/episode/PipelineTraceDrawer.vue', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/composables/useApi.ts', import.meta.url), 'utf8')
const mixStage = readFileSync(new URL('../app/components/MixStage.vue', import.meta.url), 'utf8')
const mixLibrary = readFileSync(new URL('../app/components/MixStemLibrary.vue', import.meta.url), 'utf8')
const locales = ['zh', 'en', 'ja', 'ko'].map(lang => [
  lang,
  JSON.parse(readFileSync(new URL(`../app/locales/${lang}.json`, import.meta.url), 'utf8')),
])

test('视频制作页使用独立的拆分进度面板，不再用 banner + 空状态重复进度', () => {
  assert.match(episode, /['"]video-split-panel['"]/)
  assert.match(episode, /v-if="splitPanelAvailable && !splitPanelCollapsed"/)
  assert.match(episode, /class="video-split-progress-track"/)
  assert.match(episode, /class="video-split-chunk-list"/)
  assert.match(episode, /@click="pauseSplit"/)
  assert.match(episode, /splitPausing/)
  assert.match(api, /pause: \(runId: number\) => api\.post\(`\/pipelines\/runs\/\$\{runId\}\/pause`/)
  // 模板里不应再出现旧的 banner 进度条
  const workbenchAt = episode.indexOf('class="video-task-workbench has-player"')
  const workbenchTail = episode.slice(workbenchAt)
  assert.ok(!workbenchTail.includes('video-split-banner'), '拆分进度不应再挂在 workbench 顶部')
})

test('提示词改为固定五分区编辑器，支持 @/# 资产与时间帧分段', () => {
  assert.match(episode, /<PromptSectionEditor/)
  assert.match(editor, /class="prompt-section"/)
  for (const label of ['cast', 'scene', 'blocking', 'segments', 'negative']) {
    assert.match(editor, new RegExp(`copy\\.${label}`), `缺少 ${label} 分区`)
  }
  assert.match(editor, /MentionTextarea/)
  assert.match(editor, /adjustSegment\(index, -0\.5\)/)
  assert.match(editor, /adjustSegment\(index, 0\.5\)/)
  assert.match(editor, /lockTotal/)
  assert.match(editor, /按台词分配|fitDialogue/)
  assert.match(editor, /emit\('duration', totalDuration\.value\)/)
  assert.match(editor, /watch\(\(\) => props\.modelValue/)
})

test('总时长由分段自动计算，右下角不再手动输入 duration', () => {
  assert.match(episode, /durationAutoHint/)
  assert.ok(!episode.includes('@change="onVideoDurationChange"'), '不应再保留手动时长输入')
  assert.match(episode, /<span class="video-param-value">\{\{ Number\(selectedSb\.duration\) \|\| 10 \}\}s<\/span>/)
})

test('旧检验图标已移除，失败镜通过人工处理区块操作', () => {
  assert.doesNotMatch(episode, /<AuditStateBadge/)
  assert.match(episode, /video-split-manual/)
  assert.match(episode, /focusPipelineShotNumber/)
  assert.match(episode, /episode\.sb\.manualEdit/)
  assert.match(episode, /episode\.sb\.manualContinue/)
})

test('四语言补齐拆分暂停与时长自动计算文案', () => {
  for (const [lang, bundle] of locales) {
    const sb = bundle.episode?.sb || {}
    const inspector = bundle.episode?.inspector || {}
    assert.equal(typeof sb.splitPause, 'string', `${lang} 缺少 episode.sb.splitPause`)
    assert.equal(typeof sb.splitPauseRequested, 'string', `${lang} 缺少 episode.sb.splitPauseRequested`)
    assert.equal(typeof inspector.durationAutoHint, 'string', `${lang} 缺少 episode.inspector.durationAutoHint`)
  }
})

const coverageBoard = readFileSync(new URL('../app/components/CoverageBoard.vue', import.meta.url), 'utf8')
const geographyDialog = readFileSync(new URL('../app/components/SceneGeographyDialog.vue', import.meta.url), 'utf8')

test('覆盖板按场景分组，显示覆盖类型/缺口/轴线信息并可打开地理卡', () => {
  assert.match(coverageBoard, /class="coverage-board"/)
  assert.match(coverageBoard, /v-for="group in groups"/)
  assert.match(coverageBoard, /class="coverage-chip"/)
  assert.match(coverageBoard, /open-geography/)
  assert.match(coverageBoard, /inferCoverageType/)
  assert.match(coverageBoard, /screenLeft/)
  assert.match(coverageBoard, /planningAPI\.deriveCoveragePlan/)
  assert.match(coverageBoard, /planningAPI\.coveragePlans/)
})

test('场景地理卡支持布局/地标/机位/轴线编辑并保存到规划 API', () => {
  assert.match(geographyDialog, /场景地理卡/)
  assert.match(geographyDialog, /v-model="form\.layout"/)
  assert.match(geographyDialog, /v-for="\(landmark, index\) in form\.landmarks"/)
  assert.match(geographyDialog, /机位 A/)
  assert.match(geographyDialog, /轴\s*线|主轴线/)
  assert.match(geographyDialog, /planningAPI\.saveSceneGeography/)
})

test('视频制作页接入覆盖板、地理卡和规划 API，并保留列表切换', () => {
  assert.match(episode, /<CoverageBoard/)
  assert.match(episode, /<SceneGeographyDialog/)
  assert.match(episode, /planningAPI\.sceneGeography/)
  assert.match(episode, /coverageMode/)
  assert.match(episode, /episode\.vid\.coverageMode/)
  assert.match(api, /export const planningAPI = \{/)
  for (const [lang, bundle] of locales) {
    assert.equal(typeof bundle.episode?.vid?.coverageMode, 'string', `${lang} 缺少 episode.vid.coverageMode`)
    assert.equal(typeof bundle.episode?.vid?.listMode, 'string', `${lang} 缺少 episode.vid.listMode`)
  }
})

test('生成前置门禁：单镜和批量生成前读取最新审计错误并阻断', () => {
  assert.match(api, /generationGate: \(id: number\) => api\.get\(`\/storyboards\/\$\{id\}\/generation-gate`\)/)
  assert.match(episode, /async function fetchGenerationGate\(sb\)/)
  assert.match(episode, /async function ensureGenerationGate\(sb, opts = \{\}\)/)
  assert.match(episode, /if \(!opts\.skipGate && !\(await ensureGenerationGate\(sb, opts\)\)\) return/)
  assert.match(episode, /const gateResults = await Promise\.all\(targets\.map/)
  assert.match(episode, /不能开始批量生成/)
  assert.match(episode, /toast\.error\(`不能生成：/)
  assert.match(episode, /if \(Number\(sb\.plan_id \|\| sb\.planId\) > 0\)/)
  assert.match(episode, /allowed: false,[\s\S]*generationGateUnavailable/)
  for (const [lang, bundle] of locales) {
    assert.equal(typeof bundle.episode?.visualCheck?.generationGateUnavailable, 'string', `${lang} 缺少 V3 门禁不可用提示`)
  }
})

test('首帧只在显式设置时使用；未设置时不再自动使用上一镜末帧', () => {
  assert.match(episode, /function getFirstFrameImageForGeneration\(sb\)/)
  assert.match(episode, /return isWan3Video\.value \? '' : explicitFirst/)
  assert.doesNotMatch(episode, /const autoTail =/)
  assert.match(episode, /const firstFrameImage = isWan3Video\.value \? '' : explicitFirst/)
  assert.match(episode, /if \(previous && !isLocalH3Video\.value\) push\(previous\.token, previous\.url\)/)
  assert.match(episode, /if \(isLocalH3Video\.value\) return prompt/)
  assert.doesNotMatch(episode, /episode\.frameAssets\.autoFirstFrame/)
  assert.match(episode, /params\.first_frame_url = firstFrameImage/)
  assert.match(episode, /const pictureEntries = getPromptReferenceEntries\(sb\)/)
  assert.match(episode, /isLocalH3Video/)
})

test('提示词显式引用 @镜头N末帧 时作为普通参考图，不自动变首帧', () => {
  assert.match(episode, /function getPromptReferencedFrameEntries\(sb\)/)
  assert.match(episode, /@镜头\(\\d\+\)末帧/g)
  assert.match(episode, /frameAssets\.value\.find\(item => Number\(frameAssetShotNumber\(item\)\) === number\)/)
  assert.match(episode, /for \(const entry of getPromptReferencedFrameEntries\(sb\)\) \{\s*push\(entry\.name, entry\.url\)/)
  assert.match(episode, /function injectFrameReferenceIntoBlocking\(prompt, token\)/)
  assert.match(episode, /分镜首帧：\$\{token\}/)
  assert.match(episode, /function getAutoFrameReference\(sb\)/)
  assert.match(episode, /async function ensureAutoFrameAssets\(targets\)/)
  assert.match(episode, /getFirstFrameImageForGeneration\(sb\)/)
  assert.match(episode, /await ensureAutoFrameAssets\(\[sb\]\)/)
  // 批量在下发前不抽帧：批内后续镜头还没有上一镜视频，改由后端派发时抽取
  assert.doesNotMatch(episode, /await ensureAutoFrameAssets\(targets\)/)
})

test('声音设计抽屉支持单条 cue 生成、试听、下载和加入音轨', () => {
  assert.match(episode, /soundPlanAPI\.generate/)
  assert.match(episode, /soundPlanAPI\.status/)
  assert.match(episode, /soundPlanAPI\.attach/)
  assert.match(episode, /generateAllSoundCues/)
  assert.match(episode, /toggleSoundCuePreview/)
  assert.match(episode, /downloadSoundCue/)
  assert.match(episode, /soundPlanAPI\.downloadUrl/)
  assert.match(episode, /\{ kind: 'crowd' \}/)
  assert.match(api, /\/episodes\/\$\{episodeId\}\/sound-plan\/generate/)
  assert.match(api, /\/episodes\/\$\{episodeId\}\/sound-plan\/cues\/\$\{cueId\}\/attach/)
  assert.match(mixStage, /meta\?\.source === 'sound-plan'/)
  assert.match(mixLibrary, /mix\.stems\.soundDesign/)
  for (const [lang, bundle] of locales) {
    const panel = bundle.episode?.soundPanel || {}
    for (const key of ['generate', 'regenerate', 'preview', 'download', 'attach', 'generateAll', 'needMerge', 'generationBasis']) {
      assert.equal(typeof panel[key], 'string', `${lang} 缺少 episode.soundPanel.${key}`)
    }
    for (const key of ['ambience', 'crowd', 'sfx']) {
      assert.equal(typeof panel.track?.[key], 'string', `${lang} 缺少 episode.soundPanel.track.${key}`)
    }
    assert.equal(typeof bundle.mix?.stems?.soundDesign, 'string', `${lang} 缺少 mix.stems.soundDesign`)
  }
})

test('覆盖板刷新计划后同步镜头合同，旧分镜也能参与成对校验', () => {
  assert.match(api, /syncContracts: \(episodeId: number\) => api\.post\('\/storyboards\/contracts\/sync', \{ episode_id: episodeId \}\)/)
  assert.match(coverageBoard, /storyboardAPI\.syncContracts\(props\.episodeId\)/)
})

test('覆盖板可直接修改覆盖类型并保存本场计划', () => {
  assert.match(coverageBoard, /class="coverage-type-select"/)
  assert.match(coverageBoard, /changeCoverageType\(group, shot, \$event\.target\.value\)/)
  assert.match(coverageBoard, /planningAPI\.saveCoveragePlan\(props\.episodeId, group\.sceneId/)
  assert.match(coverageBoard, /function summarizeUnits\(units\)/)
})

test('视频页显示原剧本摘录与计划台词，衔接转场移出折叠区', () => {
  assert.match(episode, /class="video-inspector-section video-script-source"/)
  assert.match(episode, /selectedSourceExcerpt/)
  assert.match(episode, /selectedPlanSpeech/)
  assert.match(episode, /episode\.sb\.sourceExcerpt/)
  assert.match(episode, /episode\.sb\.planSpeech/)
  const transitionAt = episode.indexOf("t('episode.sb.transition')")
  const detailsAt = episode.indexOf('class="video-legacy-fields"')
  assert.ok(transitionAt > 0 && transitionAt < detailsAt, '衔接转场必须在折叠区之前直接可见')
  assert.match(episode, /episode\.sb\.descAiHint/)
  assert.match(episode, /episode\.sb\.advancedFields/)
  for (const [lang, bundle] of locales) {
    const sb = bundle.episode?.sb || {}
    for (const key of ['sourceExcerpt', 'sourceExcerptTag', 'sourceExcerptHint', 'planSpeech', 'descAiHint', 'transitionHint', 'advancedFields']) {
      assert.equal(typeof sb[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
  }
})

test('四语言画面描述提示禁止镜头编号', () => {
  for (const [lang, bundle] of locales) {
    const hint = bundle.episode?.sb?.descHint || ''
    assert.doesNotMatch(hint, /逐子镜头|【镜头2】|【Shot 2】|【ショット2】|【샷2】/, `${lang} 仍在提示逐子镜头`)
    assert.match(hint, /不写【镜头1】|do not write 【Shot 1】|【ショット1】などの番号は書きません|【샷1】 같은 번호는 쓰지 않습니다/, `${lang} 未提示禁止镜头编号`)
  }
})

test('拆分面板可手动收起展开，完成态带问题分镜也能收起', () => {
  assert.match(episode, /splitPanelCollapsed/)
  assert.match(episode, /function toggleSplitPanel\(\)/)
  assert.match(episode, /aria-controls="video-split-panel-body"/)
  assert.match(episode, /video-split-collapsed-btn/)
  assert.match(episode, /splitCollapsedLabel/)
  assert.match(episode, /splitIssueCount/)
  assert.match(episode, /huobao:split-panel-collapsed:/)
  for (const [lang, bundle] of locales) {
    const sb = bundle.episode?.sb || {}
    for (const key of ['splitPanelCollapse', 'splitPanelExpand', 'splitPanelIssues', 'splitPanelRunning']) {
      assert.equal(typeof sb[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
    for (const key of ['manualSkip', 'manualSkipReason', 'skippedSummary', 'skippedTag', 'skippedNumbers', 'skippedHint', 'skippedView', 'skippedShort']) {
      assert.equal(typeof sb[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
    assert.equal(bundle.settings?.ai?.skippedTag, undefined, `${lang} 的跳过文案不应留在 settings.ai`)
  }
})

test('步骤追踪使用本地化步骤名、状态、范围与定位', () => {
  // 计划点7：流水线追踪抽屉迁至 components/episode/PipelineTraceDrawer.vue
  const trace = traceDrawer
  assert.match(trace, /traceStepLabel\(step\.step_key\)/)
  assert.match(trace, /traceStatusLabel\(step\.status\)/)
  assert.match(trace, /traceItemLabel\(step\)/)
  assert.match(episode, /traceScopeLabel\(step\?\.scope\)/)
  assert.doesNotMatch(episode, /traceScopeLabel\(step\.scope\)/)
  assert.doesNotMatch(trace, /\{\{ step\.step_key \}\}/)
  assert.doesNotMatch(trace, /\{\{ step\.status \}\}/)
  assert.match(episode, /Number\(chunk\[1\]\) \+ 1/)
  const steps = ['prepare', 'skeleton-split', 'skeleton-gate', 'shot-intent-plan', 'shot-repair', 'shot-validate', 'sound-design', 'sound-validate', 'finalize']
  const statuses = ['pending', 'running', 'passed', 'failed', 'skipped', 'manual', 'done', 'interrupted']
  const scopes = ['episode', 'chunk', 'shot']
  for (const [lang, bundle] of locales) {
    const labels = bundle.settings?.pipeline?.traceLabels || {}
    for (const key of steps) assert.equal(typeof labels.steps?.[key], 'string', `${lang} 缺少 traceLabels.steps.${key}`)
    for (const key of statuses) assert.equal(typeof labels.status?.[key], 'string', `${lang} 缺少 traceLabels.status.${key}`)
    for (const key of scopes) assert.equal(typeof labels.scope?.[key], 'string', `${lang} 缺少 traceLabels.scope.${key}`)
    for (const key of ['itemEpisode', 'itemChunk', 'itemShot', 'empty']) {
      assert.equal(typeof labels[key], 'string', `${lang} 缺少 traceLabels.${key}`)
    }
  }
})

test('拆分面板支持失败自动跳过，问题显示在最终提示词下方', () => {
  assert.match(episode, /class="video-auto-skip"/)
  assert.match(episode, /v-model="autoSkipEnabled"/)
  assert.match(episode, /@change="persistAutoSkip"/)
  assert.match(episode, /parameters: \{ autoSkipAfterAttempts: autoSkipEnabled\.value \? autoSkipAttempts\.value : 0 \}/)
  assert.match(episode, /pipelineChainAPI\.setAutoSkip\(job\.id, attempts\)/)
  assert.match(api, /setAutoSkip: \(runId: number, attempts: number\)/)
  assert.match(episode, /const selectedPipelineIssues = computed\(\(\) => selectedPipelineShot\.value\?\.issues \|\| \[\]\)/)
  assert.match(episode, /class="video-final-prompt-issues"/)
  assert.match(episode, /t\('episode\.sb\.finalPromptIssues', \{ n: selectedPipelineIssues\.length \}\)/)
  for (const [lang, bundle] of locales) {
    for (const key of ['autoSkip', 'autoSkipHint', 'autoSkipSaved', 'autoSkipRunning', 'finalPromptIssues']) {
      assert.equal(typeof bundle.episode?.sb?.[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
  }
})

test('旁白形态双轨制：项目设置切换形态，拆分工具栏显示形态，最终提示词下方可按旁白重算时长', () => {
  const detail = readFileSync(new URL('../app/views/drama/detail.vue', import.meta.url), 'utf8')
  assert.match(detail, /v-model="narrationFormDraft"/)
  assert.match(detail, /narration_form: narrationFormDraft\.value/)
  assert.match(detail, /t\('detail\.narrationForm\.field'\)/)
  assert.match(episode, /dramaNarrationFormLabel/)
  assert.match(episode, /t\('episode\.sb\.narrationFormHint'\)/)
  assert.match(episode, /class="video-recalc-timing"/)
  assert.match(episode, /@click="previewRecalcTiming"/)
  assert.match(episode, /@click="applyRecalcTiming"/)
  assert.match(episode, /storyboardAPI\.recalcTimingPreview\(sb\.id\)/)
  assert.match(episode, /storyboardAPI\.recalcTimingApply\(sb\.id\)/)
  assert.match(api, /recalcTimingPreview: \(id: number\)/)
  assert.match(api, /recalcTimingApply: \(id: number\)/)
  for (const [lang, bundle] of locales) {
    for (const key of ['field', 'dialogue', 'narration', 'hint']) {
      assert.equal(typeof bundle.detail?.narrationForm?.[key], 'string', `${lang} 缺少 detail.narrationForm.${key}`)
    }
    for (const key of ['narrationFormDialogue', 'narrationFormNarration', 'narrationFormHint', 'recalcTiming', 'recalcTimingHint', 'recalcTimingSummary', 'recalcTimingSplit', 'recalcTimingSync', 'recalcTimingApply', 'recalcTimingNoChange', 'recalcTimingApplied', 'recalcTimingFailed']) {
      assert.equal(typeof bundle.episode?.sb?.[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
  }
})

test('声音计划抽屉可只重跑声音设计', () => {
  assert.match(api, /rerunSound: \(runId: number\) => api\.post\(`\/pipelines\/runs\/\$\{runId\}\/rerun-sound`/)
  assert.match(episode, /function rerunSoundDesign\(\)/)
  assert.match(episode, /pipelineChainAPI\.rerunSound\(job\.id\)/)
  assert.match(episode, /episode\.soundPanel\.rerunConfirm/)
  for (const [lang, bundle] of locales) {
    const panel = bundle.episode?.soundPanel || {}
    for (const key of ['rerun', 'rerunHint', 'rerunConfirm', 'rerunStarted', 'rerunFailed']) {
      assert.equal(typeof panel[key], 'string', `${lang} 缺少 episode.soundPanel.${key}`)
    }
  }
})

test('每个分镜提供优化按钮，按第二步修补与第三步校验重跑', () => {
  assert.match(api, /optimize: \(id: number\) => api\.post\(`\/storyboards\/\$\{id\}\/optimize`/)
  assert.match(episode, /async function optimizeShot\(sb\)/)
  assert.match(episode, /storyboardAPI\.optimize\(sb\.id\)/)
  assert.match(episode, /class="btn btn-icon btn-sm video-task-action video-task-optimize"/)
  assert.match(episode, /function pipelineShotFor\(sb\)/)
  for (const [lang, bundle] of locales) {
    const sb = bundle.episode?.sb || {}
    for (const key of ['optimize', 'optimizeHint', 'optimizeNoPlan', 'optimizeRunning', 'optimizeDone', 'optimizeWarnings', 'optimizeFailed']) {
      assert.equal(typeof sb[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
  }
})

test('最终提示词预览可编辑，生成使用覆盖值，上游变化单向刷新', () => {
  assert.match(episode, /function finalGenerationPrompt\(sb\)/)
  assert.match(episode, /const generationPrompt = finalGenerationPrompt\(sb\)/)
  assert.match(episode, /prompt: generationPrompt,/)
  assert.match(episode, /finalPromptOverrideValue\(sb\) \|\| autoFinalPromptFor\(sb\)/)
  assert.match(episode, /const finalPromptDraft = ref\(''\)/)
  assert.match(episode, /function commitFinalPrompt\(\)/)
  assert.match(episode, /final_prompt_override/)
  assert.match(episode, /class="textarea video-final-prompt-textarea"/)
  assert.match(episode, /auto === lastFinalPromptAuto/)
  for (const [lang, bundle] of locales) {
    const sb = bundle.episode?.sb || {}
    for (const key of ['finalPromptSection', 'finalPromptHint', 'finalPromptManual', 'finalPromptAuto', 'finalPromptReset', 'finalPromptRefreshed']) {
      assert.equal(typeof sb[key], 'string', `${lang} 缺少 episode.sb.${key}`)
    }
  }
})

test('视频提示词分区自动保存：文字防抖、失焦立即存、分段/时长操作立即存', () => {
  assert.match(editor, /function scheduleAutoSave\(\)/)
  assert.match(editor, /setTimeout\(\(\) => \{[\s\S]*?commitAll\(\)[\s\S]*?\}, 700\)/)
  assert.match(editor, /function commitAll\(\) \{\s*cancelAutoSave\(\)/)
  assert.match(editor, /onBeforeUnmount\(cancelAutoSave\)/)
  const commitFn = editor.slice(editor.indexOf('function emitPrompt()'), editor.indexOf('function commitAll()'))
  assert.match(commitFn, /scheduleAutoSave\(\)/)
  for (const fn of ['adjustSegment', 'addSegment', 'removeSegment', 'evenSegments', 'fitDialogue']) {
    const start = editor.indexOf(`function ${fn}(`)
    const next = editor.indexOf('\nfunction ', start + 10)
    const block = editor.slice(start, next > 0 ? next : editor.length)
    assert.ok(block.includes('commitAll()'), `${fn} 必须立即保存`)
  }
})

test('本地 H3 首帧占 Picture1，场景复用首帧，人物参考从 Picture2 起', () => {
  assert.match(episode, /function getPromptReferenceEntries\(sb\)/)
  assert.match(episode, /function getFirstFrameImageForGeneration\(sb\)/)
  assert.match(episode, /const isLocalH3Video = computed/)
  assert.match(episode, /entries\.unshift\(\{ name: sceneName \|\| '首帧', url: firstFrame \}\)/)
  assert.match(episode, /entries = entries\.filter\(entry => entry\.name !== sceneName && entry\.url !== sceneImage\)/)
  assert.match(episode, /const pictureEntries = getPromptReferenceEntries\(sb\)/)
  assert.match(episode, /const pictureLimit = referenceImages\.length \+ \(isLocalH3Video\.value && firstFrameImage \? 1 : 0\)/)
  assert.match(episode, /badPictureRefs/)
  assert.match(episode, /firstFrameContinuation/)
  assert.match(episode, /prompt = prompt\.split\(`@\$\{previous\.token\}`\)\.join\(''\)/)
  for (const [lang, bundle] of locales) {
    assert.equal(typeof bundle.episode?.frameAssets?.firstFrameContinuation, 'string', `${lang} 缺少首帧承接文案`)
  }
})

test('生成视频时可开关声音设计写入提示词', () => {
  assert.match(episode, /includeSoundDesign/)
  assert.match(episode, /include_sound_design: includeSoundDesign\.value/)
  for (const [lang, bundle] of locales) {
    assert.equal(typeof bundle.episode?.inspector?.includeSoundDesign, 'string', `${lang} 缺少声音设计开关文案`)
    assert.equal(typeof bundle.episode?.inspector?.includeSoundDesignHint, 'string', `${lang} 缺少声音设计开关提示`)
  }
})
