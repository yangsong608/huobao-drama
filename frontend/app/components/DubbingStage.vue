<template>
  <div class="dubbing-stage">
    <header class="dub-head">
      <div class="dub-steps" ref="stepsEl">
        <button
          v-for="(step, index) in stepDefs"
          :key="step.key"
          type="button"
          :class="['dub-step', { active: currentStep === index, done: stepDone(index) }]"
          @click="goStep(index)"
        >
          <span class="dub-step-no">{{ index + 1 }}</span>
          <component :is="step.icon" :size="12" />
          <span class="dub-step-label">{{ step.label }}</span>
          <CheckCircle2 v-if="stepDone(index)" :size="11" class="dub-step-check" />
        </button>
      </div>
      <div class="dub-head-actions">
        <span v-if="lines.length" :class="['dub-chip', `is-${statusTone}`]">{{ statusLabel }}</span>
        <button class="btn btn-sm" type="button" :disabled="loading" @click="load">
          <RefreshCw :size="11" :class="{ 'animate-spin': loading }" />
          {{ t('common.refresh') }}
        </button>
        <button
          v-if="dubDrawer"
          class="btn btn-sm"
          type="button"
          :aria-expanded="inspectorOpen"
          aria-controls="dub-inspector"
          @click="toggleInspector"
        >
          <SlidersHorizontal :size="11" />
          {{ t('tablet.drawers.params') }}
        </button>
        <button class="btn btn-sm" type="button" @click="emit('open-preview')">
          {{ t('workbench.quickPreview') }}
        </button>
      </div>
    </header>

    <div v-if="serviceBanner" :class="['dub-banner', `is-${serviceBanner.kind}`]">
      <AlertCircle :size="14" class="dub-banner-icon" />
      <span class="dub-banner-text">{{ serviceBanner.text }}</span>
      <button v-if="serviceBanner.action" class="dub-banner-btn" type="button" @click="emit('open-settings')">
        {{ t('workbench.goSettings') }}
      </button>
    </div>

    <div :class="['dub-body', { 'is-generate': currentStep === 2 }]">
      <section class="dub-main">
        <!-- 1. 台词准备 -->
        <template v-if="currentStep === 0">
          <div class="dub-toolbar">
            <div class="dub-filters">
              <button
                v-for="filter in lineFilters"
                :key="filter.key"
                type="button"
                :class="['dub-filter', { on: lineFilter === filter.key }]"
                @click="lineFilter = filter.key"
              >
                {{ filter.label }}
                <span class="dub-filter-count">{{ filter.count }}</span>
              </button>
            </div>
            <div class="dub-toolbar-actions">
              <button
                class="btn btn-sm"
                type="button"
                :disabled="busy || !episodeId || !workflowActionEnabled('storyboard.lines_prepare')"
                :title="workflowActionReason('storyboard.lines_prepare')"
                @click="showLineEditor = true"
              >
                <Plus :size="11" />
                {{ t('workbench.addLine') }}
              </button>
              <button
                class="btn btn-sm is-primary"
                type="button"
                :disabled="busy || !episodeId || mergePreviewing || !workflowActionEnabled('storyboard.lines_prepare')"
                :title="workflowActionReason('storyboard.lines_prepare')"
                @click="openExtractPreview"
              >
                <Loader2 v-if="mergePreviewing" :size="11" class="animate-spin" />
                <ScanSearch v-else :size="11" />
                {{ t('workbench.extractPreview') }}
              </button>
            </div>
          </div>

          <div v-if="!lines.length" class="dub-empty">
            <ListTodo :size="28" />
            <div class="dub-empty-title">{{ t('workbench.stepEmptyLines') }}</div>
            <div class="dub-empty-desc">{{ t('workbench.empty') }}</div>
            <div class="dub-empty-actions">
              <button
                class="btn btn-primary btn-sm"
                type="button"
                :disabled="!workflowActionEnabled('storyboard.lines_prepare')"
                :title="workflowActionReason('storyboard.lines_prepare')"
                @click="showLineEditor = true"
              >{{ t('workbench.addLine') }}</button>
              <button class="btn btn-sm" type="button" @click="emit('go-stage', 'videos')">
                {{ t('workbench.gotoVideos') }}
              </button>
            </div>
          </div>
          <template v-else>
            <div v-if="voiceFallbackNotice" class="dub-notice is-warn">
              <AlertCircle :size="13" />
              <span>{{ t('workbench.voiceFallback') }}</span>
            </div>
            <LineList
              :lines="filteredLines"
              :busy="busy"
              :saving="saving"
              :empty-text="t('workbench.empty')"
              show-issues
              mode="script"
              speaker-filter
              :missing-voice-character-ids="missingVoiceCharacterIds"
              :narrator-missing-voice="narratorMissingVoice"
              :voice-groups="voiceProfiles"
              :narrator-voice="narratorVoice"
              @play="playLine"
              @save="handleSaveLineText"
              @locate="locateLine"
              @move="handleMove"
              @remove="handleRemoveLine"
              @toggle-lock="handleToggleLock"
            />
            <div class="dub-next-bar">
              <span class="dub-next-copy">
                {{ t('workbench.lineSummary', { total: lines.length, empty: emptyLines.length, long: longLines.length }) }}
              </span>
              <button class="btn btn-sm is-primary" type="button" @click="nextStep">
                {{ t('workbench.nextStep', { step: stepDefs[1].label }) }}
                <ArrowRight :size="11" />
              </button>
            </div>
          </template>
        </template>

        <!-- 2. 音色分配 -->
        <template v-else-if="currentStep === 1">
          <div class="dub-toolbar">
            <span class="dub-toolbar-title">{{ t('workbench.voiceSummary', { ready: voiceReadyCount, total: voiceTotalCount }) }}</span>
            <div class="dub-tabs">
              <button
                type="button"
                :class="['dub-tab', { on: voiceView === 'profiles' }]"
                @click="voiceView = 'profiles'"
              >{{ t('workbench.voiceViewProfiles') }}</button>
              <button
                type="button"
                :class="['dub-tab', { on: voiceView === 'lines' }]"
                @click="voiceView = 'lines'"
              >{{ t('workbench.voiceViewLines') }}</button>
            </div>
            <div class="dub-toolbar-actions">
              <button class="btn btn-sm" type="button" :disabled="voiceLoading" @click="loadVoices">
                <Loader2 v-if="voiceLoading" :size="11" class="animate-spin" />
                {{ t('common.refresh') }}
              </button>
              <button
                class="btn btn-sm is-primary"
                type="button"
                :disabled="voiceGeneratingAll || !missingVoiceSpeakers.length || !workflowActionEnabled('storyboard.voice_assign')"
                :title="workflowActionReason('storyboard.voice_assign')"
                @click="handleGenerateMissingVoices"
              >
                <Loader2 v-if="voiceGeneratingAll" :size="11" class="animate-spin" />
                {{ t('workbench.voiceGenerateMissing') }}
              </button>
              <button
                class="btn btn-sm"
                type="button"
                :disabled="speakerActionBusy || !workflowActionEnabled('storyboard.voice_assign')"
                :title="workflowActionReason('storyboard.voice_assign')"
                @click="onResetVoices"
              >{{ t('workbench.voiceReset') }}</button>
            </div>
          </div>

          <template v-if="voiceView === 'profiles'">
            <div v-if="!voiceTotalCount" class="dub-empty">
              <Mic :size="28" />
              <div class="dub-empty-title">{{ t('workbench.stepEmptyVoices') }}</div>
              <div class="dub-empty-desc">{{ t('workbench.empty') }}</div>
              <button class="btn btn-primary btn-sm" type="button" @click="goStep(0)">{{ t('workbench.stepLines') }}</button>
            </div>
            <div v-else class="dub-voice-list">
              <VoiceProfileCard
                v-if="narratorLineCount"
                scope="narrator"
                :drama-id="dramaId"
                :episode-id="episodeId"
                :name="t('workbench.narrator')"
                :line-count="narratorLineCount"
                :readonly="!workflowActionEnabled('storyboard.voice_assign')"
                @updated="onVoiceChanged"
              />
              <VoiceProfileCard
                v-for="speaker in dialogueSpeakers"
                :key="speaker.characterId"
                scope="character"
                :drama-id="dramaId"
                :episode-id="episodeId"
                :character-id="speaker.characterId"
                :name="speaker.name"
                :line-count="speaker.lineCount"
                :readonly="!workflowActionEnabled('storyboard.voice_assign')"
                @updated="onVoiceChanged"
                @delete-character="onDetachSpeaker(speaker.characterId, speaker.name)"
              />
            </div>
            <div v-if="unassignedSpeakers.length" class="dub-unassigned">
              <div class="dub-unassigned-head">
                <span class="dub-unassigned-title">{{ t('workbench.unassignedGroupTitle', { n: unassignedSpeakers.length }) }}</span>
                <span class="dub-unassigned-desc">{{ t('workbench.unassignedGroupDesc') }}</span>
              </div>
              <div v-for="speaker in unassignedSpeakers" :key="speaker.name" class="dub-unassigned-row">
                <span class="dub-unassigned-name">{{ speaker.name }}</span>
                <span class="dub-unassigned-count">{{ t('workbench.lineCount', { n: speaker.lineCount }) }}</span>
                <template v-if="bindingSpeakerName === speaker.name">
                  <BaseSelect
                    v-model="bindingCharacterId"
                    :options="bindCharacterOptions"
                    :placeholder="t('workbench.speakerPickCharacter')"
                    class="dub-unassigned-select"
                  />
                  <button
                    class="btn btn-sm is-primary"
                    type="button"
                    :disabled="speakerActionBusy || !workflowActionEnabled('storyboard.voice_assign')"
                    :title="workflowActionReason('storyboard.voice_assign')"
                    @click="onConfirmBindExisting"
                  >
                    <Loader2 v-if="speakerActionBusy" :size="11" class="animate-spin" />
                    {{ t('common.confirm') }}
                  </button>
                  <button class="btn btn-sm" type="button" @click="bindingSpeakerName = ''">{{ t('common.cancel') }}</button>
                </template>
                <template v-else>
                  <button
                    class="btn btn-sm is-primary"
                    type="button"
                    :disabled="speakerActionBusy || !workflowActionEnabled('storyboard.voice_assign')"
                    :title="workflowActionReason('storyboard.voice_assign')"
                    @click="onSetAsCharacter(speaker.name)"
                  >
                    <Loader2 v-if="speakerActionBusy" :size="11" class="animate-spin" />
                    <UserPlus v-else :size="11" />
                    {{ t('workbench.setAsCharacter') }}
                  </button>
                  <button
                    class="btn btn-sm"
                    type="button"
                    :disabled="speakerActionBusy || !workflowActionEnabled('storyboard.voice_assign')"
                    :title="workflowActionReason('storyboard.voice_assign')"
                    @click="onBindExisting(speaker.name)"
                  >
                    {{ t('workbench.bindExisting') }}
                  </button>
                </template>
              </div>
            </div>
          </template>
          <template v-else>
            <div class="dub-filters">
              <button
                v-for="filter in lineFilters"
                :key="filter.key"
                type="button"
                :class="['dub-filter', { on: lineFilter === filter.key }]"
                @click="lineFilter = filter.key"
              >
                {{ filter.label }}
                <span class="dub-filter-count">{{ filter.count }}</span>
              </button>
            </div>
            <div class="dub-batch-bar">
              <span class="dub-batch-count">{{ t('workbench.batchSelectHint', { n: selectedLineIds.length }) }}</span>
              <BaseSelect v-model="batchVoiceId" :options="allVoiceOptions" class="dub-batch-select" />
              <button
                class="btn btn-sm"
                type="button"
                :disabled="!selectedLineIds.length || batchAssigning || !workflowActionEnabled('storyboard.voice_assign')"
                :title="workflowActionReason('storyboard.voice_assign')"
                @click="applyBatchVoice"
              >
                <Loader2 v-if="batchAssigning" :size="11" class="animate-spin" />
                {{ t('workbench.batchAssign') }}
              </button>
            </div>
            <LineList
              ref="lineListRef"
              :lines="filteredLines"
              :busy="busy"
              :saving="saving"
              :empty-text="t('workbench.empty')"
              mode="voice"
              selectable
              show-issues
              :missing-voice-character-ids="missingVoiceCharacterIds"
              :narrator-missing-voice="narratorMissingVoice"
              :voice-groups="voiceProfiles"
              :narrator-voice="narratorVoice"
              @play="playLine"
              @save="handleSaveLineText"
              @locate="locateLine"
              @assign-voice="handleLineVoiceAssign"
              @selection-change="selectedLineIds = $event"
            />
          </template>
          <div class="dub-next-bar">
            <span class="dub-next-copy">
              {{ missingVoiceSpeakers.length ? t('workbench.voiceMissingBatchHint', { n: missingVoiceSpeakers.length }) : t('workbench.voiceAllReady') }}
            </span>
            <button class="btn btn-sm is-primary" type="button" @click="nextStep">
              {{ t('workbench.nextStep', { step: stepDefs[2].label }) }}
              <ArrowRight :size="11" />
            </button>
          </div>
        </template>

        <!-- 3. 生成 -->
        <template v-else-if="currentStep === 2">
          <div v-if="dubTextMode" class="dub-text-sheet">
            <div class="dub-text-head">
              <div>
                <strong>{{ t('workbench.dialogueSheet') }}</strong>
                <p class="dub-hint">{{ t('workbench.dialogueSheetHint') }}</p>
              </div>
              <button class="btn btn-sm" type="button" :disabled="dialogueSheetLoading" @click="loadDialogueSheet(true)">
                <Loader2 v-if="dialogueSheetLoading" :size="11" class="animate-spin" />
                {{ t('workbench.dialogueSheetRefresh') }}
              </button>
            </div>
            <div class="dub-text-summary">
              <span>{{ dialogueSheet?.summary?.lineCount || 0 }} · {{ t('workbench.sheetLine') }}</span>
              <span>{{ dialogueSheet?.summary?.speakerCount || 0 }} · {{ t('workbench.sheetSpeaker') }}</span>
              <span>{{ sheetSeconds(dialogueSheet?.summary?.estimatedMs) }}s</span>
              <span v-if="dialogueSheet?.summary?.needsReviewCount" class="dub-text-warn">
                {{ dialogueSheet.summary.needsReviewCount }} · {{ t('workbench.filterNoVoice') }}
              </span>
            </div>
            <div v-if="dialogueSheet?.rows?.length" class="dub-text-table-wrap">
              <table class="dub-text-table">
                <thead>
                  <tr>
                    <th>{{ t('workbench.sheetShot') }}</th>
                    <th>{{ t('workbench.sheetSpeaker') }}</th>
                    <th>{{ t('workbench.sheetLine') }}</th>
                    <th>{{ t('workbench.sheetSpeakText') }}</th>
                    <th>{{ t('workbench.sheetVoice') }}</th>
                    <th>{{ t('workbench.sheetEmotion') }}</th>
                    <th>{{ t('workbench.sheetEstimate') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in dialogueSheet.rows" :key="row.lineId">
                    <td class="is-mono">{{ row.shotKey || '—' }}</td>
                    <td>{{ row.speaker }}</td>
                    <td>{{ row.text }}</td>
                    <td class="dub-text-muted">{{ row.speakText || '—' }}</td>
                    <td>{{ row.voiceLabel || '—' }}</td>
                    <td class="dub-text-muted">{{ row.emotion || '—' }}</td>
                    <td class="is-mono">{{ sheetSeconds(row.estimatedMs) }}s</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="dub-hint">{{ t('workbench.sheetEmpty') }}</p>
            <div class="dub-next-bar">
              <span class="dub-next-copy">{{ t('workbench.dialogueSheetDone') }}</span>
              <button class="btn btn-sm is-primary" type="button" @click="nextStep">
                {{ t('workbench.nextStep', { step: stepDefs[3].label }) }}
                <ArrowRight :size="11" />
              </button>
            </div>
          </div>
          <template v-else>
          <div class="dub-toolbar">
            <div class="dub-filters">
              <button
                v-for="filter in genFilters"
                :key="filter.key"
                type="button"
                :class="['dub-filter', { on: genFilter === filter.key }]"
                @click="genFilter = filter.key"
              >
                {{ filter.label }}
                <span class="dub-filter-count">{{ filter.count }}</span>
              </button>
            </div>
            <div class="dub-toolbar-actions">
              <button
                v-if="failedCount"
                class="btn btn-sm"
                type="button"
                :disabled="generationRunning || retryingFailed || !workflowActionEnabled('storyboard.sound_generate')"
                :title="workflowActionReason('storyboard.sound_generate')"
                @click="retryFailed"
              >
                <Loader2 v-if="retryingFailed" :size="11" class="animate-spin" />
                {{ t('workbench.retryFailed') }}
              </button>
            </div>
          </div>

          <div class="dub-gen-batch">
            <div class="dub-gen-batch-row">
              <label class="dub-gen-field">
                <span>{{ t('generate.filter') }}</span>
                <BaseSelect v-model="batchFilter" :options="batchFilterOptions" />
              </label>
              <label class="dub-gen-field">
                <span>{{ t('generate.contextMode') }}</span>
                <BaseSelect v-model="batchContextMode" :options="batchContextOptions" />
              </label>
              <label class="dub-gen-field is-narrow">
                <span>{{ t('generate.concurrency') }}</span>
                <BaseSelect v-model="batchConcurrency" :options="batchConcurrencyOptions" />
              </label>
              <div class="dub-gen-batch-actions">
                <button
                  v-if="!generationRunning"
                  class="btn btn-sm is-primary"
                  type="button"
                  :disabled="!lines.length || !workflowActionEnabled('storyboard.sound_generate')"
                  :title="workflowActionReason('storyboard.sound_generate')"
                  @click="startGenerationBatch"
                >
                  <Play :size="11" />
                  {{ t('generate.start') }}
                </button>
                <button v-else class="btn btn-sm" type="button" @click="cancelGenerationBatch">
                  {{ t('generate.cancel') }}
                </button>
              </div>
            </div>
            <div v-if="batchJob" class="dub-gen-batch-progress">
              <div class="dub-bar"><span :style="{ width: batchProgress + '%' }" /></div>
              <div class="dub-gen-batch-copy">
                <span>{{ t('generate.summary', {
                  done: batchJob.done,
                  total: batchJob.total,
                  ok: batchJob.ok,
                  failed: batchJob.failed,
                  skipped: batchJob.skipped,
                }) }}</span>
                <span v-if="batchJob.status === 'running' && batchJob.currentLineId">
                  {{ t('generate.progressNote', { id: batchJob.currentLineId }) }}
                </span>
                <span v-else-if="batchJob.status === 'cancelled'">{{ t('generate.cancelled') }}</span>
                <span v-else-if="batchJob.status === 'done'">{{ t('generate.done') }}</span>
              </div>
            </div>
            <p v-else class="dub-hint">{{ t('generate.startHint') }}</p>
          </div>

          <div class="dub-generation-summary">
            <span>{{ t('workbench.generateSummary', {
              candidate: candidateReadyCount,
              adopted: readyCount,
              total: lines.length,
            }) }}</span>
            <span class="dub-hint">{{ t('workbench.longHint') }}</span>
            <button
              v-if="candidateReadyCount > readyCount"
              class="btn btn-sm is-primary"
              type="button"
              :disabled="adoptingReady || !workflowActionEnabled('storyboard.dub')"
              :title="workflowActionReason('storyboard.dub')"
              @click="adoptReadyTakes"
            >
              <Loader2 v-if="adoptingReady" :size="11" class="animate-spin" />
              {{ t('workbench.adoptReady') }}
            </button>
          </div>
          <LineList
            :lines="genLines"
            :busy="busy"
            :saving="saving"
            :empty-text="t('workbench.genEmpty')"
            mode="generate"
            speaker-filter
            :active-line-id="activeLineId"
            :take-counts="takeCounts"
            :generating-ids="generatingLineIds"
            @play="playLine"
            @synthesize="handleSynthesizeLine"
            @inspect="inspectLine"
            @locate="locateLine"
          />
          <div class="dub-next-bar">
            <span class="dub-next-copy">{{ t('workbench.generateDoneHint', {
              ready: candidateReadyCount,
              adopted: readyCount,
              total: lines.length,
            }) }}</span>
            <button class="btn btn-sm is-primary" type="button" @click="nextStep">
              {{ t('workbench.nextStep', { step: stepDefs[3].label }) }}
              <ArrowRight :size="11" />
            </button>
          </div>
          </template>
        </template>

        <!-- 4. 预览与混音 -->
        <template v-else-if="currentStep === 3">
          <div class="dub-mix-stage">
            <MixStage
              ref="mixStageRef"
              :episode-id="episodeId"
              :drama-id="dramaId"
              :duration-ms="timelineTotalMs"
              :line-texts="mixLineTexts"
              :line-numbers="mixLineNumbers"
              :video-url="videoUrl"
              :cues="timelineCues"
              :episode-number="episodeNumber"
              :drama-aspect="dramaAspect"
              @soundscape-busy="mixSoundscapeBusy = $event"
              @locate-line="locateMixLine"
              @regenerate-line="regenerateMixLine"
              @timeline-retimed="loadTimeline"
            >
              <template #actions>
                <button class="btn btn-sm" type="button" :disabled="loading" @click="loadTimeline">
                  <Loader2 v-if="loading" :size="11" class="animate-spin" />
                  {{ t('workbench.refreshTimeline') }}
                </button>
              </template>
            </MixStage>
            <div class="dub-next-bar">
              <span class="dub-next-copy">{{ mixSoundscapeBusy ? t('workbench.soundscapeBusy') : t('workbench.previewDoneHint') }}</span>
              <button class="btn btn-sm is-primary" type="button" :disabled="mixSoundscapeBusy" @click="emit('go-stage', 'export')">
                {{ t('workbench.stepExport') }}
                <ArrowRight :size="11" />
              </button>
            </div>
          </div>
        </template>
      </section>

      <div v-if="dubDrawer && inspectorOpen" class="dub-drawer-mask" @click="closeInspector" />
      <aside
        v-if="!dubDrawer || inspectorOpen"
        id="dub-inspector"
        ref="inspectorEl"
        :class="['dub-inspector', { 'is-take': currentStep === 2, 'is-drawer': dubDrawer, 'is-bottom-drawer': dubBottomDrawer }]"
        :role="dubDrawer ? 'dialog' : undefined"
        :aria-modal="dubDrawer ? 'true' : undefined"
        :aria-labelledby="dubDrawer ? 'dub-inspector-title' : undefined"
        @keydown="onInspectorKeydown"
      >
        <div v-if="dubDrawer" class="dub-inspector-bar">
          <span id="dub-inspector-title" class="dub-inspector-bar-title">{{ t('tablet.drawers.inspector') }}</span>
          <button class="btn btn-icon" type="button" :title="t('tablet.close')" :aria-label="t('tablet.close')" @click="closeInspector">
            <X :size="16" />
          </button>
        </div>
        <TakeInspector
          v-if="currentStep === 2"
          :line="activeLine"
          :takes="activeTakes"
          :preview="activePreview"
          :generating="generatingActive"
          :analyzing="analyzingLine"
          :activating-take-id="activatingTakeId"
          :removing-take-id="removingTakeId"
          :voice-options="allVoiceOptions"
          :voice-groups="voiceProfiles"
          :voice-meta="voiceMetaById"
          :narrator-voice="narratorVoice"
          :capabilities="voiceCapabilities"
          :cast-options="bindCharacterOptions"
          @preview="requestTakePreview"
          @analyze="analyzeTakeContext"
          @generate="generateActiveTake"
          @activate="activateTake"
          @remove="removeTake"
          @assign-voice="onInspectorAssignVoice"
          @bind-speaker="onInspectorBindSpeaker"
          @bind-character="onInspectorBindCharacter"
        />
        <template v-else>
          <section class="dub-inspector-card">
            <div class="dub-inspector-head">
              <h4>{{ stepDefs[currentStep].label }}</h4>
              <span v-if="lines.length" :class="['dub-chip', `is-${statusTone}`]">{{ statusLabel }}</span>
            </div>
            <p class="dub-inspector-hint">{{ stepDefs[currentStep].hint }}</p>
            <dl class="dub-metrics">
              <div><dt>{{ t('workbench.stepLines') }}</dt><dd>{{ lines.length }}</dd></div>
              <div><dt>{{ t('workbench.stepVoices') }}</dt><dd>{{ voiceReadyCount }}/{{ voiceTotalCount }}</dd></div>
              <div><dt>{{ t('workbench.candidateProgress') }}</dt><dd>{{ candidateReadyCount }}/{{ lines.length }}</dd></div>
              <div><dt>{{ t('workbench.adoptedProgress') }}</dt><dd>{{ readyCount }}/{{ lines.length }}</dd></div>
              <div><dt>{{ t('workbench.stepPreview') }}</dt><dd>{{ timelineCues.length }}</dd></div>
            </dl>
          </section>

          <section class="dub-inspector-card">
            <h4>{{ t('workbench.progressTitle') }}</h4>
            <ol class="dub-checklist">
              <li
                v-for="(step, index) in stepDefs"
                :key="step.key"
                :class="{ done: stepDone(index), current: currentStep === index }"
                @click="goStep(index)"
              >
                <span class="dub-check-dot">
                  <CheckCircle2 v-if="stepDone(index)" :size="11" />
                  <span v-else>{{ index + 1 }}</span>
                </span>
                <span class="dub-check-label">{{ step.label }}</span>
              </li>
            </ol>
          </section>

          <section v-if="candidatePendingCount" class="dub-inspector-card">
            <h4>{{ t('workbench.candidateProgress') }}</h4>
            <p class="dub-hint">{{ t('workbench.candidateGap', {
              pending: candidatePendingCount,
              total: lines.length,
            }) }}</p>
          </section>

          <section class="dub-inspector-card">
            <button class="btn btn-sm" type="button" @click="emit('open-preview')">{{ t('workbench.quickPreview') }}</button>
            <p class="dub-hint">{{ t('workbench.quickPreviewHint') }}</p>
          </section>
        </template>
      </aside>
    </div>

    <footer class="dub-player">
      <div class="dub-player-info">
        <div class="dub-player-title">
          <template v-if="selectedLine">
            #{{ selectedLine.lineNo }} · {{ selectedLine.speakerName || t('workbench.narrator') }}
          </template>
          <template v-else>{{ t('workbench.selectedLine') }}</template>
        </div>
        <div class="dub-player-text">
          <template v-if="selectedLine">{{ selectedLine.text }}</template>
          <template v-else>{{ t('workbench.noSelectedLine') }}</template>
        </div>
      </div>
      <audio ref="player" class="dub-player-audio" controls preload="none" />
    </footer>

    <LineEditorDialog
      :open="showLineEditor"
      :episode-id="episodeId"
      :lines="lines"
      :submitting="saving"
      @close="showLineEditor = false"
      @submit="submitNewLine"
    />
    <DialogueMergeDialog
      :open="showMergeDialog"
      :plan="mergePlan"
      :applying="mergeApplying"
      @close="closeMergeDialog"
      @apply="applyMerge"
    />
  </div>
</template>

<script setup lang="ts">
import {
  AlertCircle,
  ArrowRight,
  AudioLines,
  CheckCircle2,
  Clapperboard,
  ListTodo,
  Loader2,
  Mic,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  SlidersHorizontal,
  UserPlus,
  X,
} from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'
import { episodeAPI, type MergeDecision, type StoryboardLine, type TakeOverrides } from '~/composables/useApi'
import type { NewLinePayload } from '~/composables/useDubbingSession'
import { useViewport } from '~/composables/useViewport'
import { useOverlayHistory } from '~/composables/useOverlayHistory'
import { useVoiceProfiles } from '~/composables/useVoiceProfiles'
import BaseSelect from '~/components/BaseSelect.vue'
import DialogueMergeDialog from '~/components/DialogueMergeDialog.vue'
import LineEditorDialog from '~/components/LineEditorDialog.vue'
import LineList from '~/components/LineList.vue'
import MixStage from '~/components/MixStage.vue'
import TakeInspector from '~/components/TakeInspector.vue'

const props = withDefaults(defineProps<{
  episodeId: number | null
  dramaId: number
  step: number
  /** 导出成片弹窗需要：集数与画幅（预设跟随画幅） */
  episodeNumber?: number
  dramaAspect?: string
  workflowNode?: Record<string, any> | null
  workflowLoading?: boolean
  workflowError?: string
}>(), {
  episodeNumber: 0,
  dramaAspect: '16:9',
  workflowNode: null,
  workflowLoading: false,
  workflowError: '',
})

const emit = defineEmits<{
  'update:step': [step: number]
  'open-preview': []
  'open-settings': []
  'go-stage': [stage: string]
  summary: [payload: Record<string, any>]
  'workflow-changed': []
}>()

const { t } = useI18n()

const session = useDubbingSession({
  episodeId: () => props.episodeId,
  dramaId: () => props.dramaId,
  onUpdated: () => emit('summary', summaryPayload.value),
})

const {
  lines,
  loading,
  synthesizing,
  saving,
  busy,
  candidateReadyCount,
  readyCount,
  candidatePendingCount,
  failedCount,
  statusLabel,
  statusTone,
  serviceBanner,
  serviceError,
  dialogueSpeakers,
  unassignedSpeakers,
  unassignedLineCount,
  narratorLineCount,
  voiceProfiles,
  narratorVoice,
  narratorMissingVoice,
  missingVoiceSpeakers,
  missingVoiceCharacterIds,
  longLines,
  emptyLines,
  voiceFallbackNotice,
  voiceReadyCount,
  voiceTotalCount,
  allVoiceOptions,
  voiceLoading,
  voiceGeneratingAll,
  timelineCues,
  timelineTotalMs,
  videoUrl,
  mergePlan,
  mergePreviewing,
  mergeApplying,
  load,
  loadVoices,
  loadTimeline,
  addLine,
  removeLine,
  moveLine,
  toggleLock,
  previewExtract,
  applyExtract,
  clearMergePlan,
  synthesizeAll,
  synthesizeLine,
  takes,
  saveLineText,
  assignLineVoice,
  assignVoiceToLines,
  generateMissingVoices,
  bindSpeaker,
  resetVoices,
  detachSpeaker,
} = session

const stepDefs = computed(() => [
  { key: 'lines', label: t('workbench.stepLines'), hint: t('workbench.stepHintLines'), icon: ListTodo },
  { key: 'voices', label: t('workbench.stepVoices'), hint: t('workbench.stepHintVoices'), icon: Mic },
  { key: 'generate', label: t('workbench.stepGenerate'), hint: t('workbench.stepHintGenerate'), icon: AudioLines },
  { key: 'preview', label: t('workbench.stepPreview'), hint: t('workbench.stepHintPreview'), icon: SlidersHorizontal },
])

const currentStep = computed(() => Math.max(0, Math.min(props.step || 0, stepDefs.value.length - 1)))

// ===== 配音文本模式：交付「配音对白表」，不合成语音 =====
const dubTextMode = ref(false)
const dialogueSheet = ref<any | null>(null)
const dialogueSheetLoading = ref(false)
let dialogueSheetLoadedFor = 0
async function loadDialogueSheet(force = false) {
  const id = props.episodeId
  if (!id) return
  if (!force && dialogueSheetLoadedFor === id && dialogueSheet.value) return
  dialogueSheetLoading.value = true
  try {
    const episode: any = await episodeAPI.get(id)
    dubTextMode.value = String(episode?.dub_mode || 'audio') === 'text'
    dialogueSheet.value = dubTextMode.value ? await episodeAPI.dialogueSheet(id) : null
    dialogueSheetLoadedFor = id
  } catch {
    // 文本模式信息不可用时保持原有录音生成界面，不影响已有流程
  } finally {
    dialogueSheetLoading.value = false
  }
}
watch(
  () => [props.episodeId, currentStep.value] as const,
  ([, step]) => { if (step === 2) void loadDialogueSheet() },
  { immediate: true },
)
// SSR 首屏时相对路径请求不可用；挂载后强制按客户端再取一次。
onMounted(() => {
  if (currentStep.value === 2) void loadDialogueSheet(true)
})
function sheetSeconds(ms: number | undefined) {
  return ((Number(ms) || 0) / 1000).toFixed(1)
}

// ===== 平板：步骤条横向滚动 + 检查器抽屉 =====
const { isTablet, isCompact } = useViewport()
// 平板（≤1180）检查器变抽屉；紧凑（≤900）再变底部抽屉
const dubDrawer = computed(() => isTablet.value)
const dubBottomDrawer = computed(() => isCompact.value)
const inspectorOpen = ref(false)
const inspectorEl = ref<HTMLElement | null>(null)
const stepsEl = ref<HTMLElement | null>(null)
const drawerHistory = useOverlayHistory(closeInspector)

function focusInspector() {
  const root = inspectorEl.value
  if (!root) return
  const focusables = Array.from(root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
  focusables[0]?.focus()
}

function openInspector() {
  if (!dubDrawer.value) return
  inspectorOpen.value = true
  drawerHistory.open()
  nextTick(focusInspector)
}

function closeInspector() {
  if (!inspectorOpen.value) return
  inspectorOpen.value = false
  drawerHistory.close()
}

function toggleInspector() {
  inspectorOpen.value ? closeInspector() : openInspector()
}

function onInspectorKeydown(event: KeyboardEvent) {
  if (!dubDrawer.value || !inspectorOpen.value || event.key !== 'Tab') return
  const root = inspectorEl.value
  if (!root) return
  const focusables = Array.from(root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true')
  if (!focusables.length) return
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function scrollActiveStepIntoView() {
  void nextTick(() => {
    const root = stepsEl.value
    const active = root?.querySelector('.dub-step.active')
    if (!root || !active) return
    const rootRect = root.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    const left = root.scrollLeft + activeRect.left - rootRect.left - (root.clientWidth - active.clientWidth) / 2
    root.scrollTo({ left, behavior: 'smooth' })
  })
}

watch([currentStep, isTablet], () => {
  if (isTablet.value) scrollActiveStepIntoView()
}, { immediate: true })
watch(dubDrawer, on => {
  if (!on) closeInspector()
})

const mixLineTexts = computed<Record<number, string>>(() => {
  const map: Record<number, string> = {}
  for (const line of lines.value) map[line.id] = line.text
  return map
})
const mixLineNumbers = computed<Record<number, number>>(() => {
  const map: Record<number, number> = {}
  for (const line of lines.value) map[line.id] = line.lineNo
  return map
})
const adoptingReady = computed(() => takes.adoptingReady.value)
const candidateLineIds = computed(() => {
  const summaryIds = takes.statusSummary.value?.candidateLineIds
  if (summaryIds) return summaryIds
  return lines.value.filter(line => Boolean(line.audioUrl)).map(line => line.id)
})
const candidateLineSet = computed(() => new Set(candidateLineIds.value))
const stepDone = (index: number) => {
  if (index === 0) return lines.value.length > 0 && emptyLines.value.length === 0
  if (index === 1) return voiceTotalCount.value > 0 && voiceReadyCount.value === voiceTotalCount.value
  if (index === 2) return lines.value.length > 0 && candidateReadyCount.value === lines.value.length
  return timelineCues.value.length > 0
}

const stageIndex: Record<string, number> = { lines: 0, voices: 1, generate: 2, preview: 3 }
function goStep(index: number | string) {
  if (typeof index === 'string') {
    const mapped = stageIndex[index]
    if (mapped === undefined) {
      emit('go-stage', index)
      return
    }
    index = mapped
  }
  if (index < 0 || index >= stepDefs.value.length) return
  if (mixSoundscapeBusy.value) {
    if (index !== currentStep.value) {
      toast.error(t('workbench.soundscapeBusy'))
      return
    }
  }
  emit('update:step', index)
  if (index === 3) void loadTimeline()
}
function nextStep() { goStep(currentStep.value + 1) }
async function onVoiceChanged() {
  await Promise.all([load(), loadVoices()])
}

async function handleGenerateMissingVoices() {
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  await generateMissingVoices()
}

const castCharacters = ref<{ id: number; name: string }[]>([])
const castLoadedFor = ref(0)
async function loadCast() {
  if (!props.episodeId || castLoadedFor.value === props.episodeId) return
  try {
    const rows = await episodeAPI.characters(props.episodeId)
    castCharacters.value = (Array.isArray(rows) ? rows : [])
      .map((row: any) => ({ id: Number(row.id), name: String(row.name || `#${row.id}`) }))
    castLoadedFor.value = props.episodeId
  } catch {
    castCharacters.value = []
  }
}
watch(currentStep, (step) => {
  if (step === 1) void loadCast()
}, { immediate: true })

const bindingSpeakerName = ref('')
const bindingCharacterId = ref('')
const speakerActionBusy = ref(false)
const bindCharacterOptions = computed(() => castCharacters.value.map(item => ({ label: item.name, value: String(item.id) })))

async function onSetAsCharacter(speakerName: string) {
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  speakerActionBusy.value = true
  try {
    const result = await bindSpeaker(speakerName)
    if (result) {
      bindingSpeakerName.value = ''
      await loadCast()
    }
  } finally {
    speakerActionBusy.value = false
  }
}

function onBindExisting(speakerName: string) {
  bindingSpeakerName.value = speakerName
  bindingCharacterId.value = ''
}

async function onConfirmBindExisting() {
  const speakerName = bindingSpeakerName.value
  const characterId = Number(bindingCharacterId.value) || null
  if (!speakerName || !characterId) {
    toast.error(t('workbench.speakerPickCharacter'))
    return
  }
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  speakerActionBusy.value = true
  try {
    const result = await bindSpeaker(speakerName, characterId)
    if (result) {
      bindingSpeakerName.value = ''
      bindingCharacterId.value = ''
      await loadCast()
    }
  } finally {
    speakerActionBusy.value = false
  }
}

async function onResetVoices() {
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  if (!window.confirm(t('workbench.voiceResetConfirm'))) return
  await resetVoices()
}

async function onDetachSpeaker(characterId: number, name: string) {
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  speakerActionBusy.value = true
  try {
    await detachSpeaker(characterId, name)
    castLoadedFor.value = 0
    await loadCast()
  } finally {
    speakerActionBusy.value = false
  }
}

const { capabilities: voiceCapabilities, loadCapabilities: loadVoiceCapabilities } = useVoiceProfiles({
  dramaId: () => props.dramaId,
  episodeId: () => props.episodeId ?? null,
})
onMounted(() => { void loadVoiceCapabilities() })

const voiceMetaById = computed<Record<number, { name: string; isActive: boolean; hasInstruct: boolean }>>(() => {
  const meta: Record<number, { name: string; isActive: boolean; hasInstruct: boolean }> = {}
  for (const group of voiceProfiles.value) {
    for (const voice of group.voices) {
      meta[voice.id] = {
        name: `${group.character_name} · ${voice.name}`,
        isActive: voice.isActive,
        hasInstruct: Boolean(voice.designInstruct),
      }
    }
  }
  if (narratorVoice.value) {
    meta[narratorVoice.value.id] = {
      name: `${t('workbench.narrator')} · ${narratorVoice.value.name}`,
      isActive: true,
      hasInstruct: Boolean(narratorVoice.value.designInstruct),
    }
  }
  return meta
})

async function onInspectorAssignVoice(voiceId: number | null) {
  if (!activeLine.value) return
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  await assignLineVoice(activeLine.value, voiceId)
}

async function onInspectorBindSpeaker() {
  const name = activeLine.value?.speakerName
  if (!name) return
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  await bindSpeaker(name)
  castLoadedFor.value = 0
  await loadCast()
}

async function onInspectorBindCharacter(characterId: number) {
  const name = activeLine.value?.speakerName
  if (!name) return
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  await bindSpeaker(name, characterId)
  castLoadedFor.value = 0
  await loadCast()
}

const lineFilter = ref<'all' | 'noVoice' | 'long' | 'empty'>('all')
const lineFilters = computed(() => [
  { key: 'all' as const, label: t('workbench.filterAll'), count: lines.value.length },
  { key: 'noVoice' as const, label: t('workbench.filterNoVoice'), count: lines.value.filter(lineMissingVoice).length },
  { key: 'long' as const, label: t('workbench.filterLong'), count: longLines.value.length },
  { key: 'empty' as const, label: t('workbench.filterEmpty'), count: emptyLines.value.length },
])
function lineMissingVoice(line: StoryboardLine) {
  if (line.speakerType !== 'dialogue') return narratorMissingVoice.value
  return Boolean(line.characterId && missingVoiceCharacterIds.value.includes(line.characterId))
}
const filteredLines = computed(() => {
  if (lineFilter.value === 'noVoice') return lines.value.filter(lineMissingVoice)
  if (lineFilter.value === 'long') return longLines.value
  if (lineFilter.value === 'empty') return emptyLines.value
  return lines.value
})

const selectedLineIds = ref<number[]>([])
const batchVoiceId = ref('')
const batchAssigning = ref(false)
const lineListRef = ref<{ clearSelection?: () => void } | null>(null)
async function applyBatchVoice() {
  if (!selectedLineIds.value.length) return
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  batchAssigning.value = true
  try {
    await assignVoiceToLines(selectedLineIds.value, batchVoiceId.value ? Number(batchVoiceId.value) : null)
    lineListRef.value?.clearSelection?.()
  } finally {
    batchAssigning.value = false
  }
}

async function handleLineVoiceAssign(line: StoryboardLine, voiceId: number | null) {
  if (!requireWorkflowAction('storyboard.voice_assign')) return
  await assignLineVoice(line, voiceId)
}

const voiceView = ref<'profiles' | 'lines'>('profiles')
const showLineEditor = ref(false)
const showMergeDialog = ref(false)

function handleMove(line: StoryboardLine, direction: -1 | 1) {
  if (!requireWorkflowAction('storyboard.lines_prepare')) return
  void moveLine(line, direction, filteredLines.value.map(item => item.id))
}

async function handleSaveLineText(line: StoryboardLine, text: string) {
  if (!requireWorkflowAction('storyboard.lines_prepare')) return
  await saveLineText(line, text)
}

async function handleRemoveLine(line: StoryboardLine) {
  if (!requireWorkflowAction('storyboard.lines_prepare')) return
  await removeLine(line)
}

async function handleToggleLock(line: StoryboardLine) {
  if (!requireWorkflowAction('storyboard.lines_prepare')) return
  await toggleLock(line)
}

async function submitNewLine(payload: NewLinePayload) {
  if (!requireWorkflowAction('storyboard.lines_prepare')) return
  const ok = await addLine(payload)
  if (ok) showLineEditor.value = false
}

async function openExtractPreview() {
  if (!requireWorkflowAction('storyboard.lines_prepare')) return
  const plan = await previewExtract()
  if (plan) showMergeDialog.value = true
}

async function applyMerge(decisions: MergeDecision[]) {
  const ok = await applyExtract(decisions)
  if (ok) showMergeDialog.value = false
}

function closeMergeDialog() {
  if (mergeApplying.value) return
  showMergeDialog.value = false
  clearMergePlan()
}

const genFilter = ref<'all' | 'pending' | 'failed' | 'ready'>('all')
const genFilters = computed(() => [
  { key: 'all' as const, label: t('workbench.filterAll'), count: lines.value.length },
  { key: 'pending' as const, label: t('workbench.statusPending'), count: candidatePendingCount.value },
  { key: 'failed' as const, label: t('workbench.filterFailed'), count: failedCount.value },
  { key: 'ready' as const, label: t('workbench.filterReady'), count: candidateReadyCount.value },
])
const genLines = computed(() => {
  if (genFilter.value === 'failed') {
    return lines.value.filter(line => line.status === 'failed' && !candidateLineSet.value.has(line.id))
  }
  if (genFilter.value === 'ready') return lines.value.filter(line => candidateLineSet.value.has(line.id))
  if (genFilter.value === 'pending') return lines.value.filter(line => !candidateLineSet.value.has(line.id))
  return lines.value
})

const batchFilter = ref<'pending' | 'failed' | 'audio_stale' | 'all'>('pending')
const batchFilterOptions = computed(() => [
  { label: t('generate.filterPending'), value: 'pending' },
  { label: t('generate.filterFailed'), value: 'failed' },
  { label: t('generate.filterStale'), value: 'audio_stale' },
  { label: t('generate.filterAll'), value: 'all' },
])
const batchContextMode = ref<'off' | 'light' | 'deep'>('light')
const batchContextOptions = computed(() => [
  { label: t('take.modeOff'), value: 'off' },
  { label: t('take.modeLight'), value: 'light' },
  { label: t('take.modeDeep'), value: 'deep' },
])
const batchConcurrency = ref(2)
const batchConcurrencyOptions = [1, 2, 3, 4].map(value => ({
  label: t('generate.concurrencyValue', { n: value }),
  value,
}))
const retryingFailed = ref(false)
const batchJob = computed(() => takes.batchJob.value)
const batchProgress = computed(() => takes.batchProgress.value)
const generationRunning = computed(() =>
  synthesizing.value || takes.batchRunning.value || retryingFailed.value)

function workflowAction(actionId: string) {
  const substageActions = (props.workflowNode?.substages || [])
    .flatMap((stage: Record<string, any>) => stage.actions || [])
  return props.workflowNode?.actions?.find((item: Record<string, any>) => item.id === actionId)
    || substageActions.find((item: Record<string, any>) => item.id === actionId)
    || null
}

function workflowActionEnabled(actionId: string) {
  if (props.workflowLoading || props.workflowError || !props.workflowNode) return false
  return Boolean(workflowAction(actionId)?.enabled)
}

function workflowActionReason(actionId: string) {
  if (props.workflowLoading) return t('episode.workflowState.loading')
  if (props.workflowError) return props.workflowError
  return workflowAction(actionId)?.reason || ''
}

function requireWorkflowAction(actionId: string) {
  if (workflowActionEnabled(actionId)) return true
  toast.warning(workflowActionReason(actionId) || t('episode.workflowState.actionBlocked'))
  return false
}

function startGenerationBatch() {
  if (!lines.value.length || generationRunning.value) return
  if (!requireWorkflowAction('storyboard.sound_generate')) return
  void synthesizeAll({
    filter: batchFilter.value,
    contextMode: batchContextMode.value,
    concurrency: batchConcurrency.value,
  })
}
function cancelGenerationBatch() {
  void takes.cancelBatch()
}

const activeLineId = ref<number | null>(null)
const activeLine = computed(() => lines.value.find(line => line.id === activeLineId.value) || null)
const activeTakes = computed(() => activeLine.value ? takes.takesFor(activeLine.value.id) : [])
const activePreview = computed(() => activeLine.value ? takes.previewFor(activeLine.value.id) : null)
const generatingActive = computed(() => activeLine.value ? takes.isGenerating(activeLine.value.id) : false)
const generatingLineIds = computed(() => takes.generatingLineIds.value)
const activatingTakeId = computed(() => takes.activatingTakeId.value)
const removingTakeId = computed(() => takes.removingTakeId.value)
const analyzingLine = ref(false)
const takeCounts = computed(() => {
  const counts: Record<number, number> = {}
  for (const line of lines.value) {
    const count = takes.takesFor(line.id).length
    if (count) counts[line.id] = count
  }
  return counts
})

function inspectLine(line: StoryboardLine) {
  activeLineId.value = line.id
  selectedLine.value = line
  void Promise.all([
    takes.loadTakes(line.id),
    takes.previewContext(line.id, 'light'),
  ])
  if (dubDrawer.value) openInspector()
}

async function requestTakePreview(mode: 'off' | 'light' | 'deep') {
  if (!activeLine.value) return
  analyzingLine.value = mode === 'deep'
  try {
    await takes.previewContext(activeLine.value.id, mode)
  } finally {
    analyzingLine.value = false
  }
}

async function analyzeTakeContext() {
  await requestTakePreview('deep')
}

async function generateActiveTake(payload: { mode: 'off' | 'light' | 'deep'; overrides: TakeOverrides }) {
  if (!activeLine.value) return
  if (!requireWorkflowAction('storyboard.sound_generate')) return
  const result = await takes.generate(activeLine.value.id, {
    contextMode: payload.mode,
    overrides: payload.overrides,
  })
  if (!result) return
  serviceError.value = ''
  await Promise.all([load(), loadTimeline()])
  emit('workflow-changed')
}

async function handleSynthesizeLine(line: StoryboardLine) {
  if (!requireWorkflowAction('storyboard.sound_generate')) return
  await synthesizeLine(line)
  emit('workflow-changed')
}

async function activateTake(takeId: number) {
  if (!requireWorkflowAction('storyboard.dub')) return
  const take = await takes.activate(takeId)
  if (take) {
    await Promise.all([load(), loadTimeline()])
    emit('workflow-changed')
  }
}

async function adoptReadyTakes() {
  if (!requireWorkflowAction('storyboard.dub')) return
  const result = await takes.adoptReady()
  if (!result) return
  await Promise.all([load(), loadTimeline()])
  if (result.adopted) {
    toast.success(t('workbench.adoptReadyDone', {
      adopted: result.adopted,
      skipped: result.skipped,
    }))
  } else {
    toast.info(t('workbench.adoptReadyCurrent'))
  }
  emit('workflow-changed')
}

async function removeTake(takeId: number) {
  if (!requireWorkflowAction('storyboard.dub')) return
  const removed = await takes.remove(takeId)
  if (removed) {
    await Promise.all([load(), loadTimeline()])
    emit('workflow-changed')
  }
}

watch(
  [() => currentStep.value, () => genLines.value.map(line => line.id).join(',')],
  ([step]) => {
    if (step === 2) void takes.loadTakesForLines(genLines.value.map(line => line.id))
  },
  { immediate: true },
)
watch(lines, (list) => {
  if (activeLineId.value && !list.some(line => line.id === activeLineId.value)) {
    activeLineId.value = null
  }
})

async function retryFailed() {
  if (!requireWorkflowAction('storyboard.sound_generate')) return
  const failed = lines.value.filter(line =>
    line.status === 'failed' && !candidateLineSet.value.has(line.id))
  if (!failed.length) return
  retryingFailed.value = true
  try {
    for (const line of failed) await synthesizeLine(line)
  } finally {
    retryingFailed.value = false
    emit('workflow-changed')
  }
}

const player = ref<HTMLAudioElement | null>(null)
const mixStageRef = ref<{ seekTo: (ms: number) => void } | null>(null)
const mixSoundscapeBusy = ref(false)
const selectedLine = ref<StoryboardLine | null>(null)

function mediaUrl(url: string) {
  return url.startsWith('/') || /^https?:\/\//i.test(url) ? url : `/${url}`
}
function playLine(line: StoryboardLine) {
  if (!line.audioUrl || !player.value) return
  selectedLine.value = line
  player.value.src = mediaUrl(line.audioUrl)
  void player.value.play().catch(() => {})
}
function locateLine(line: StoryboardLine) {
  const cue = timelineCues.value.find(item => item.lineId === line.id)
  if (!cue) {
    toast.error(t('workbench.locateMissing'))
    return
  }
  goStep(3)
  nextTick(() => mixStageRef.value?.seekTo(cue.subtitleStartMs))
}
function locateMixLine(lineId: number) {
  const cue = timelineCues.value.find(item => item.lineId === lineId)
  if (!cue) {
    toast.error(t('workbench.locateMissing'))
    return
  }
  mixStageRef.value?.seekTo(cue.subtitleStartMs)
}
function regenerateMixLine(lineId: number) {
  const line = lines.value.find(item => item.id === lineId)
  if (!line) return
  inspectLine(line)
  goStep(2)
}

const summaryPayload = computed(() => ({
  total: lines.value.length,
  ready: readyCount.value,
  candidateReady: candidateReadyCount.value,
  candidatePending: candidatePendingCount.value,
  failed: failedCount.value,
  status: statusTone.value,
  missingVoice: missingVoiceSpeakers.value.length + (narratorMissingVoice.value ? 1 : 0),
  hasOutput: Boolean(videoUrl.value),
  voiceReady: voiceReadyCount.value,
  voiceTotal: voiceTotalCount.value,
}))
watch(summaryPayload, payload => emit('summary', payload), { immediate: true })

onMounted(() => { void load() })
watch(() => props.episodeId, (id, previous) => {
  if (id && id !== previous) {
    activeLineId.value = null
    takes.resetBatch()
    void load()
  }
})
watch(() => props.step, step => {
  if (step === 3) void loadTimeline()
})
</script>

<style scoped>
.dubbing-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 12px; }
.dub-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dub-steps { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; flex-wrap: wrap; }
.dub-step {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px;
  border: 1px solid var(--border); border-radius: var(--radius-pill);
  background: var(--bg-1); color: var(--text-3); font: inherit; font-size: 11.5px;
  cursor: pointer; transition: all .15s;
}
.dub-step:hover { color: var(--text-1); border-color: var(--text-3); }
.dub-step.active { color: var(--accent); border-color: var(--accent); background: var(--accent-bg); }
.dub-step.done { color: var(--success); border-color: var(--success-bg); background: var(--success-bg); }
.dub-step-no { width: 16px; height: 16px; border-radius: 50%; background: var(--overlay-track); display: inline-flex; align-items: center; justify-content: center; font-size: 9.5px; font-weight: 700; }
.dub-step.active .dub-step-no { background: var(--accent); color: var(--on-accent, #fff); }
.dub-step-check { flex-shrink: 0; }
.dub-head-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dub-chip { font-size: 10px; padding: 2px 8px; border-radius: 999px; background: var(--overlay-track); color: var(--text-2); white-space: nowrap; }
.dub-chip.is-done { color: var(--success); background: var(--success-bg); }
.dub-chip.is-running { color: var(--accent); background: var(--accent-bg); }
.dub-chip.is-failed { color: var(--action-danger); background: var(--danger-bg, rgba(217,83,79,.14)); }
.dub-chip.is-stale, .dub-chip.is-review { color: #c48a1b; background: rgba(196,138,27,.16); }
.dub-banner { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); font-size: 11.5px; line-height: 1.5; }
.dub-banner.is-warn { color: #8a5a00; background: rgba(196, 138, 27, .1); border-color: rgba(196, 138, 27, .35); }
.dub-banner.is-error { color: #a3312d; background: rgba(217, 83, 79, .09); border-color: rgba(217, 83, 79, .35); }
.dub-banner.is-info { color: var(--text-2); background: rgba(127, 127, 127, .07); }
.dub-banner-icon { flex: none; }
.dub-banner-text { flex: 1; min-width: 0; }
.dub-banner-btn { background: none; border: 1px solid currentColor; border-radius: 6px; padding: 2px 9px; font: inherit; font-size: 11px; color: inherit; cursor: pointer; white-space: nowrap; }
.dub-banner-btn:hover { background: rgba(127, 127, 127, .1); }
.dub-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 288px; gap: 8px; }
.dub-body.is-generate { grid-template-columns: minmax(0, 1fr) 372px; }
.dub-main {
  min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 8px;
  border: 1px solid var(--surface-outline); border-radius: var(--radius-lg);
  background: var(--surface-raised); padding: 10px 12px; overflow-y: auto;
}
.dub-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dub-batch-bar { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-2); }
.dub-batch-count { font-size: 11px; color: var(--text-3); }
.dub-batch-select { min-width: 180px; }
.dub-gen-batch { display: flex; flex-direction: column; gap: 7px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-2); }
.dub-gen-batch-row { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; }
.dub-gen-field { display: flex; flex-direction: column; gap: 3px; min-width: 120px; font-size: 10px; color: var(--text-3); }
.dub-gen-field.is-narrow { min-width: 84px; }
.dub-gen-check { display: flex; align-items: center; gap: 5px; padding-bottom: 5px; font-size: 10.5px; color: var(--text-2); cursor: pointer; }
.dub-gen-check input { margin: 0; accent-color: var(--accent); }
.dub-gen-batch-actions { margin-left: auto; display: flex; align-items: center; gap: 6px; }
.dub-gen-batch-progress { display: flex; flex-direction: column; gap: 4px; }
.dub-gen-batch-copy { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 10.5px; color: var(--text-3); }
.dub-toolbar-title { font-size: 11.5px; color: var(--text-2); font-weight: 600; }
.dub-tabs { display: inline-flex; gap: 3px; padding: 2px; border-radius: var(--radius-pill); background: var(--bg-0); }
.dub-tab {
  padding: 3px 10px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.dub-tab:hover { color: var(--text-1); }
.dub-tab.on { color: var(--accent); background: var(--accent-bg); }
.dub-toolbar-actions { margin-left: auto; display: flex; align-items: center; gap: 6px; }
.dub-filters { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.dub-filter {
  display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px;
  border: 1px solid transparent; border-radius: var(--radius-pill);
  background: var(--bg-0); color: var(--text-3); font: inherit; font-size: 11px; cursor: pointer;
}
.dub-filter:hover { color: var(--text-1); }
.dub-filter.on { color: var(--accent); background: var(--accent-bg); border-color: var(--accent-glow); }
.dub-filter-count { font-variant-numeric: tabular-nums; opacity: .8; }
.dub-empty { flex: 1; min-height: 240px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--text-3); text-align: center; }
.dub-empty-title { font-size: 14px; font-weight: 700; color: var(--text-1); }
.dub-empty-desc { font-size: 12px; max-width: 420px; line-height: 1.7; }
.dub-empty-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: center; }
.dub-notice { display: flex; align-items: center; gap: 7px; padding: 7px 10px; border-radius: 8px; font-size: 11.5px; }
.dub-notice.is-warn { color: #8a5a00; background: rgba(196, 138, 27, .1); }
.dub-next-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 2px; }
.dub-text-sheet { display: flex; flex-direction: column; gap: 10px; flex: 1; min-height: 0; overflow: auto; }
.dub-text-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.dub-text-summary { display: flex; gap: 14px; flex-wrap: wrap; font-size: 11.5px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.dub-text-warn { color: #b45309; }
.dub-text-table-wrap { border: 1px solid var(--border); border-radius: var(--radius-lg, 10px); overflow: auto; }
.dub-text-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.dub-text-table th { position: sticky; top: 0; z-index: 1; text-align: left; font-weight: 600; color: var(--text-3); background: var(--bg-1); padding: 7px 9px; border-bottom: 1px solid var(--border); white-space: nowrap; }
.dub-text-table td { padding: 7px 9px; border-bottom: 1px solid var(--border); color: var(--text-1); vertical-align: top; }
.dub-text-table tr:last-child td { border-bottom: none; }
.dub-text-table td:nth-child(3), .dub-text-table td:nth-child(4) { min-width: 180px; }
.dub-text-muted { color: var(--text-3); }
.dub-text-table .is-mono { font-variant-numeric: tabular-nums; font-family: var(--font-mono, ui-monospace, monospace); color: var(--text-2); }
.dub-next-copy { flex: 1; min-width: 0; font-size: 11px; color: var(--text-3); line-height: 1.5; }
.dub-voice-list { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.dub-unassigned { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border: 1px dashed var(--border); border-radius: var(--radius-lg); background: var(--bg-1); }
.dub-unassigned-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dub-unassigned-title { font-size: 12px; font-weight: 700; color: var(--text-1); }
.dub-unassigned-desc { font-size: 10.5px; color: var(--text-3); line-height: 1.5; }
.dub-unassigned-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 8px; border-radius: var(--radius-sm, 6px); background: var(--bg-2); }
.dub-unassigned-name { font-size: 12px; font-weight: 600; color: var(--text-0); }
.dub-unassigned-count { font-size: 10.5px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.dub-unassigned-select { width: 160px; }
.dub-generation-summary { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 11.5px; color: var(--text-2); }
.dub-hint { margin: 0; font-size: 11px; line-height: 1.6; color: var(--text-3); }
.dub-progress { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--text-2); }
.dub-bar { height: 6px; border-radius: 3px; background: var(--overlay-track); overflow: hidden; }
.dub-bar span { display: block; height: 100%; background: var(--accent); transition: width .3s; }
.dub-mix-stage { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.dub-mix-stage :deep(.mx-stage) { flex: 1; height: auto; min-height: 480px; }
.dub-mix-stage > .dub-next-bar { flex: none; }
.dub-mix-card { min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-1); }
.dub-mix-card.is-inline { gap: 8px; padding: 0; border: none; border-radius: 0; background: transparent; overflow: visible; }
.dub-card-title { margin: 0; font-size: 12.5px; font-weight: 700; color: var(--text-0); }
.dub-field { display: flex; flex-direction: column; gap: 4px; }
.dub-field-label { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: var(--text-2); }
.dub-field-hint { font-size: 10px; color: var(--text-3); line-height: 1.5; }
.dub-range { width: 100%; accent-color: var(--accent); }
.dub-mix-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dub-upload { cursor: pointer; }
.dub-upload.disabled { opacity: .55; cursor: default; }
.dub-upload input { display: none; }
.dub-export-grid { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; align-content: start; }
.dub-export-card { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-1); }
.dub-export-status { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dub-export-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dub-link { color: var(--accent); font-size: 11.5px; text-decoration: none; }
.dub-link:hover { text-decoration: underline; }
.dub-error { margin: 0; color: var(--action-danger); font-size: 11px; line-height: 1.5; }
.dub-ok { margin: 0; color: var(--success); font-size: 11px; line-height: 1.5; }
.dub-inspector { min-width: 0; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
.dub-inspector-card { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-1); }
.dub-inspector-card h4 { margin: 0; font-size: 11px; font-weight: 700; color: var(--text-2); text-transform: uppercase; letter-spacing: .04em; }
.dub-inspector-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.dub-inspector-hint { margin: 0; font-size: 11px; line-height: 1.6; color: var(--text-2); }
.dub-metrics { margin: 0; display: flex; flex-direction: column; gap: 5px; }
.dub-metrics > div { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; }
.dub-metrics dt { color: var(--text-3); margin: 0; }
.dub-metrics dd { margin: 0; color: var(--text-1); font-variant-numeric: tabular-nums; font-weight: 600; }
.dub-checklist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.dub-checklist li { display: flex; align-items: center; gap: 7px; padding: 4px 6px; border-radius: 6px; font-size: 11px; color: var(--text-2); cursor: pointer; }
.dub-checklist li:hover { background: var(--bg-0); }
.dub-checklist li.current { color: var(--accent); background: var(--accent-bg); }
.dub-checklist li.done { color: var(--success); }
.dub-check-dot { width: 16px; height: 16px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; background: var(--overlay-track); font-size: 9.5px; font-weight: 700; flex-shrink: 0; }
.dub-checklist li.current .dub-check-dot { background: var(--accent); color: var(--on-accent, #fff); }
.dub-checklist li.done .dub-check-dot { background: var(--success-bg); color: var(--success); }
.dub-check-label { min-width: 0; }
.dub-player { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg-1); }
.dub-player-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dub-player-title { font-size: 11.5px; font-weight: 600; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dub-player-text { font-size: 11px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dub-player-audio { width: min(360px, 50%); height: 34px; }
.mono { font-family: var(--font-mono); color: var(--text-1); }
@media (max-width: 900px) and (min-height: 701px) {
  .dub-mix-stage :deep(.mx-stage) { min-height: 720px; }
}
/* 短横屏：混音台交给外层滚动，480px 最小高度在这里让位 */
@media (max-width: 1180px) and (max-height: 700px) {
  .dub-mix-stage :deep(.mx-stage) { min-height: 0; }
}
@media (max-width: 1180px) {
  .dub-body, .dub-body.is-generate { grid-template-columns: minmax(0, 1fr); }
  .dub-steps { flex-wrap: nowrap; overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: thin; }
  .dub-step { flex: 0 0 auto; min-height: var(--tap-min, 44px); }
  .dub-head-actions .btn { min-height: var(--tap-min, 44px); }
  .dub-inspector.is-drawer {
    position: fixed; top: var(--safe-top, 0px); right: 0; bottom: 0; z-index: 60;
    width: min(360px, calc(100vw - 24px));
    max-height: var(--app-vvh, 100dvh);
    overflow-y: auto;
    padding: 12px calc(12px + var(--safe-right, 0px)) calc(12px + var(--safe-bottom, 0px)) 12px;
    border-left: 1px solid var(--border);
    background: var(--surface-raised);
    box-shadow: var(--shadow-elevated, 0 8px 28px rgba(0, 0, 0, .28));
  }
  .dub-drawer-mask { position: fixed; inset: 0; z-index: 55; background: rgba(0, 0, 0, .36); }
  .dub-inspector-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .dub-inspector-bar-title { font-size: 12px; font-weight: 700; color: var(--text-1); }
  .dub-player { position: sticky; bottom: 0; z-index: 30; padding-bottom: calc(8px + var(--safe-bottom, 0px)); background: var(--bg-1); }
  .dub-player-audio { min-height: 44px; }
}
@media (max-width: 900px) {
  .dub-head { flex-direction: column; align-items: stretch; }
  .dub-steps { flex: 0 0 auto; width: 100%; }
  .dub-head-actions { justify-content: flex-end; }
  .dub-inspector.is-drawer.is-bottom-drawer {
    top: auto; left: 0; right: 0; width: auto;
    bottom: calc(128px + var(--safe-bottom, 0px));
    max-height: min(70vh, calc(var(--app-vvh, 100dvh) - 128px - var(--safe-bottom, 0px) - 16px));
    border-left: none; border-top: 1px solid var(--border);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  }
  .dub-player { flex-wrap: wrap; }
  .dub-player-audio { width: 100%; }
}
</style>
