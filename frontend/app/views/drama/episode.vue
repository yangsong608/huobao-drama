<template>
  <div class="studio" v-if="drama">
    <header class="studio-topbar">
      <div class="studio-topbar-main">
        <button class="back-btn topbar-back" @click="navigateTo(`/drama/${dramaId}`)">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
          </svg>
          {{ t('episode.topbar.back') }}
        </button>
        <button v-if="isNarrow" type="button" class="btn topbar-steps-btn" @click="openStepsDrawer">
          {{ t('tablet.drawers.steps') }}
        </button>
        <div class="studio-identity">
          <h1 class="studio-title">{{ drama.title }}</h1>
          <span class="studio-episode-chip">{{ t('episode.topbar.episodeN', { n: episodeNumber }) }}</span>
          <div class="studio-meta-row">
            <span class="studio-meta-pill">{{ currentSubStageLabel }}</span>
            <span class="studio-meta-pill is-progress">{{ pipelineProgress }}/{{ pipelineTotal }}</span>
            <span v-if="remoteReadonly" class="studio-meta-pill is-readonly" :title="t('remote.readonly.notice')">
              {{ t('remote.readonly.badge') }}
            </span>
            <span
              class="studio-meta-inline"
              :data-character-count="visualChars.length"
              :data-character-row-count="chars.length"
            >{{ t('episode.topbar.meta', { roles: visualChars.length, shots: sbs.length }) }}</span>
            <span v-if="showNativeAudioDubbingHint" class="studio-meta-hint" :title="t('episode.topbar.nativeAudioDubbingHintTitle')">
              {{ t('episode.topbar.nativeAudioDubbingHint') }}
            </span>
          </div>
        </div>
      </div>

      <div class="studio-topbar-side">
        <div class="studio-model-picks">
          <WriterProfileStatus v-if="panel === 'script'" @version="writerProfileVersion = $event" />
          <ModelSelect
            v-if="textModelOptions.length && panel !== 'script'"
            v-model="chatModel"
            :label="t('common.serviceType.text')"
            :options="textModelOptions"
            :default-label="t('episode.model.defaultWith', { model: textModelOptions[0].model })"
            :show-config="textModelMultiCfg"
          />
          <ModelSelect
            v-if="imageModelOptions.length"
            v-model="imageModel"
            :label="t('common.serviceType.image')"
            :options="imageModelOptions"
            :default-label="t('episode.model.defaultWith', { model: imageModelOptions[0].model })"
            :show-config="imageModelMultiCfg"
          />
          <ModelSelect
            v-if="videoModelOptions.length"
            v-model="videoModel"
            :label="isComfyVideoMode ? t('episode.comfy.modelLabel') : t('common.serviceType.video')"
            :options="videoModelOptions"
            :default-label="defaultVideoModelLabel"
            :show-config="videoModelMultiCfg"
          />
          <ModelSelect
            v-if="!isComfyVideoMode"
            v-model="episodeResolution"
            :label="t('episode.topbar.resolution')"
            :options="resolutionOptions"
            hide-default
          />
          <ModelSelect
            v-if="videoModelOptions.length"
            v-model="episodeVideoAudioMode"
            :label="t('episode.topbar.videoAudio')"
            :options="videoAudioModeOptions"
            hide-default
          />
        </div>
        <div class="studio-actions">
          <RemoteStatusBadge />
          <LocaleSwitcher />
          <button class="btn" data-open-production-flow @click="goMainStage('flow')">
            <Workflow :size="12" />
            {{ t('episode.productionFlow.title') }}
          </button>
          <button class="btn btn-icon tour-help-btn" :title="t('tour.helpTitle')" @click="startEpisodeTour()">
            <CircleHelp :size="14" :stroke-width="1.8" />
          </button>
          <button class="btn" @click="refresh">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
            {{ t('common.refresh') }}
          </button>
          <button class="btn task-drawer-trigger" @click="openTaskDrawer">
            <ListTodo :size="12" />
            {{ t('episode.topbar.tasks') }}
            <span v-if="taskCenterActiveCount" class="task-drawer-badge">{{ taskCenterActiveCount }}</span>
          </button>
        </div>
      </div>
    </header>

    <div v-if="showDesktopRelayHint" class="remote-relay-hint" role="status">
      <AlertCircle :size="14" class="remote-relay-icon" />
      <span>{{ t('remote.pair.desktopRelayHint') }}</span>
      <button
        type="button"
        class="remote-relay-close"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @click="dismissDesktopRelayHint"
      >
        <X :size="14" />
      </button>
    </div>

    <RemoteChangeNotice :visible="remoteChange" @refresh="applyRemoteChange" @dismiss="keepLocalChanges" />

    <div class="studio-body">
    <!-- ========== LEFT SIDEBAR ========== -->
    <div v-if="isNarrow && stepsDrawerOpen" class="video-steps-scrim" @click="closeStepsDrawer" />
    <aside
      class="sidebar"
      ref="stepsDrawerEl"
      :class="{ collapsed: sidebarCollapsed && !isNarrow, 'is-steps-drawer': isNarrow, open: isNarrow && stepsDrawerOpen }"
      :role="isNarrow && stepsDrawerOpen ? 'dialog' : undefined"
      :aria-modal="isNarrow && stepsDrawerOpen ? 'true' : undefined"
      :aria-label="isNarrow && stepsDrawerOpen ? t('tablet.drawers.steps') : undefined"
      @keydown="onStepsDrawerKeydown"
    >
      <div v-if="isNarrow" class="video-steps-drawer-head">
        <span class="video-steps-drawer-title">{{ t('tablet.drawers.steps') }}</span>
        <button type="button" class="btn btn-icon video-steps-drawer-close" :title="t('tablet.close')" :aria-label="t('tablet.close')" @click="closeStepsDrawer">
          <X :size="16" />
        </button>
      </div>
      <nav class="pipeline" ref="pipelineEl">
        <div
          v-for="section in sidebarSections"
          :key="section.id"
          :class="['pipe-section', 'is-' + section.state]"
        >
          <div v-if="section.label" class="pipe-section-label">
            <span v-if="section.state !== 'none'" class="pipe-section-state">
              <svg v-if="section.state === 'done'" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
              <span v-else-if="section.state === 'active'" class="pipe-section-pulse" />
              <span v-else class="pipe-section-dot" />
            </span>
            <span>{{ section.label }}</span>
            <span v-if="section.state === 'active'" class="pipe-section-tag">{{ t('episode.sidebar.inProgress') }}</span>
          </div>
          <button
            v-for="item in section.items"
            :key="item.key"
            :data-workflow-node-id="item.key"
            :data-state="item.state"
            :aria-current="item.active ? 'page' : undefined"
            :aria-disabled="item.locked ? 'true' : undefined"
            :class="['pipe-item pipe-item-sub', {
              active: item.active,
              done: item.done,
              doing: item.running,
              'is-locked': item.locked,
            }]"
            :title="sidebarCollapsed ? (item.reason || item.label) : item.reason || undefined"
            @click="activateSidebarItem(item)"
          >
            <span class="pipe-icon" :class="item.done ? 'icon-done' : item.active ? 'icon-active' : ''">
              <!-- 收起态：始终显示步骤图标，进行中用右上角小脉冲点表达 -->
              <template v-if="sidebarCollapsed">
                <component :is="item.icon" :size="12" />
                <span v-if="item.running" class="pipe-mini-pulse" />
              </template>
              <svg v-else-if="item.done" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
              <span v-else-if="item.running" class="pipe-item-pulse" />
              <component v-else :is="item.icon" :size="11" />
            </span>
            <span class="pipe-copy">
              <span class="pipe-label">{{ item.label }}</span>
              <span v-if="item.workbench" class="pipe-sub is-visible">{{ item.reason || item.desc }}</span>
            </span>
          </button>
        </div>
      </nav>

      <!-- Bottom: 收起/展开 + Stage marquee + Refresh -->
      <div class="sidebar-bottom">
        <button
          type="button"
          class="sidebar-toggle"
          :title="t(sidebarCollapsed ? 'episode.sidebar.expand' : 'episode.sidebar.collapse')"
          @click="toggleSidebar"
        >
          <svg class="sidebar-toggle-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          <span v-if="!sidebarCollapsed">{{ t('episode.sidebar.collapse') }}</span>
        </button>
        <!-- 制作流程页显示 11 阶段，操作工作区显示四段导航。 -->
        <div class="sidebar-progress">
          <div class="sidebar-progress-head">
            <span class="sidebar-progress-title">{{ currentStageLabel }}</span>
            <span class="sidebar-progress-count">{{ sidebarProgressCount }}</span>
          </div>
          <div class="sidebar-progress-track">
            <button
              v-for="(s, i) in sidebarProgressSteps"
              :key="s.id"
              type="button"
              :class="['sidebar-progress-seg', {
                done: panel === 'flow' ? i < Number(productionFlowSummary?.done || 0) : i < currentMainIdx || mainStageDone(s.id),
                current: panel === 'flow' ? i === Number(productionFlowSummary?.done || 0) : i === currentMainIdx,
              }]"
              :title="s.label"
              @click="goSidebarProgressStep(s.id)"
            ><span class="sidebar-progress-seg-fill" /></button>
          </div>
          <div v-if="panel !== 'flow'" class="sidebar-progress-labels">
            <span
              v-for="(s, i) in mainProgressSteps"
              :key="s.id"
              :class="{ on: i === currentMainIdx, done: i < currentMainIdx || mainStageDone(s.id) }"
            >{{ s.label }}</span>
          </div>
        </div>
        <button class="refresh-btn" @click="refresh">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
          {{ t('episode.sidebar.refreshData') }}
        </button>
      </div>
    </aside>

    <!-- ========== MAIN CONTENT ========== -->
    <main class="main">
      <WorkflowPageStatus
        v-if="panel !== 'flow' && !activeWorkbenchKey"
        :node="currentWorkflowNode"
        :data-node-id="activeMainStage"
        :loading="workflowStateLoading"
        :error="workflowStateError"
        @retry="loadWorkflowState"
        @recover="recoverWorkflowAction"
      />
      <!-- ===== PRODUCTION FLOW OVERVIEW ===== -->
      <div v-if="panel === 'flow'" class="content-panel">
        <EpisodeProductionFlow
          ref="productionFlowRef"
          :episode-id="Number(epId)"
          @open-stage="goProductionFlowStage"
          @recover="recoverWorkflowAction"
          @summary="productionFlowSummary = $event"
        />
      </div>

      <!-- ===== SCRIPT PANEL ===== -->
      <div v-else-if="panel === 'source' || panel === 'script'" class="content-panel">
        <!-- Step 0: Raw Content -->
        <div v-if="panel === 'source'" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">01</span>
                <span class="step-name">{{ t('episode.script.raw') }}</span>
              </div>
            </div>
            <div class="toolbar-right">
              <span v-if="rawLen" class="char-count">{{ t('episode.script.charCount', { n: rawLen }) }}</span>
              <button class="btn btn-sm" :disabled="remoteReadonly || !workflowActionEnabled('source', 'source.save')" @click="saveRaw">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                {{ t('common.save') }}
              </button>
            </div>
          </div>
          <textarea
            class="fill-textarea"
            v-model="localRaw"
            :placeholder="t('episode.script.rawPlaceholder')"
          />
        </div>

        <!-- Step 1: Rewrite -->
        <div v-else-if="panel === 'script'" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">02</span>
                <span class="step-name">{{ t('episode.script.rewrite') }}</span>
              </div>
            </div>
            <div class="toolbar-right">
              <span v-if="scriptLen" class="char-count">{{ t('episode.script.charCount', { n: scriptLen }) }}</span>
              <span v-if="scriptSegmentsMeta?.segment_count" class="char-count script-segment-summary">
                {{ t('episode.script.segmentSummary', { segments: scriptSegmentsMeta.segment_count, shots: scriptSegmentsMeta.shot_count }) }}
                <template v-if="scriptSegmentsMeta.pipeline_status">
                  · {{ t(`episode.script.splitStatus.${scriptSegmentsMeta.pipeline_status}`) }}
                </template>
              </span>
              <div v-if="scriptContent" class="script-view-toggle" role="group">
                <button
                  type="button"
                  :class="{ active: scriptView === 'segments' }"
                  :aria-pressed="scriptView === 'segments'"
                  @click="setScriptView('segments')"
                >{{ t('episode.script.segmentView') }}</button>
                <button
                  type="button"
                  :class="{ active: scriptView === 'full' }"
                  :aria-pressed="scriptView === 'full'"
                  @click="setScriptView('full')"
                >{{ t('episode.script.fullView') }}</button>
              </div>
              <button v-if="rawContent" class="btn btn-sm" @click="skipRewrite" :disabled="v3RunRunning || segmentEditing || !workflowActionEnabled('script', 'script.rewrite')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/><path d="M13 18l6-6-6-6"/></svg>
                {{ t('episode.script.skipRewrite') }}
              </button>
              <button v-if="scriptContent && scriptView === 'full'" class="btn btn-sm" @click="saveScriptFull()" :disabled="rn || v3RunRunning || !scriptDirty || !workflowActionEnabled('script', 'script.save')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                {{ t('episode.script.saveFull') }}
              </button>
              <button
                v-if="workflowActionEnabled('script', 'script.approve')"
                class="btn btn-sm btn-primary"
                :disabled="publishingScript || remoteReadonly"
                title="发布后当前剧本才成为下游可消费的版本，资产提取随后解锁"
                @click="publishScript()"
              >
                <Loader2 v-if="publishingScript" :size="11" class="animate-spin" />
                {{ publishingScript ? '发布中…' : '发布剧本' }}
              </button>
              <button class="btn btn-sm director-gate-btn" :disabled="directorPreview.loading" :title="t('storyboardV2.preview.directorD0EntryHint')" @click="goSubStep('d0')">
                <span class="director-gate-dot" :class="`is-${directorGates.preproduction}`"></span>
                {{ t('storyboardV2.preview.directorD0Entry') }}
              </button>
              <button v-if="scriptContent" class="btn btn-sm" @click="doRewrite" :disabled="rn || v3RunRunning || segmentEditing || !workflowActionEnabled('script', 'script.rewrite')">
                <Loader2 v-if="rn && rt === 'script_rewriter'" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
                {{ t('episode.script.rewriteEpisode') }}
              </button>
            </div>
          </div>

          <div v-if="!scriptContent && !rn" class="step-empty">
            <div class="empty-visual">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>
              </svg>
            </div>
            <div class="empty-title">{{ t('episode.script.emptyTitle') }}</div>
            <div class="empty-desc">{{ t('episode.script.emptyDesc') }}</div>
            <div v-if="!workflowActionEnabled('script', 'script.rewrite')" class="script-prereq-hint" role="note">
              {{ workflowActionReason('script', 'script.rewrite') || t('episode.script.rewritePrereq') }}
            </div>
            <div class="step-empty-actions">
              <button class="btn btn-primary" :disabled="remoteReadonly || !workflowActionEnabled('script', 'script.rewrite')" :title="remoteReadonly ? t('remote.readonly.notice') : (workflowActionReason('script', 'script.rewrite') || t('episode.script.rewritePrereq'))" @click="doRewrite">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                {{ t('episode.script.startRewrite') }}
              </button>
              <button class="btn" @click="skipRewrite">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/><path d="M13 18l6-6-6-6"/></svg>
                {{ t('episode.script.skipRewrite') }}
              </button>
            </div>
          </div>
          <label v-if="scriptContent && !rn" class="form-label">改写要求<textarea v-model="scriptRewriteRequirement" class="input" rows="2" /></label>
          <div v-if="rn && rt === 'script_rewriter' && !rewritingSegmentKey" class="step-loading">
            <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
            <div class="loading-text">{{ t('episode.script.rewriting') }}</div>
          </div>
          <div v-else-if="scriptContent && scriptView === 'segments'" class="script-segment-stage">
            <div v-if="scriptSegmentsLoading && !scriptSegments.length" class="step-loading">
              <Loader2 :size="22" class="animate-spin" style="color:var(--accent)" />
              <div class="loading-text">{{ t('episode.script.loadingSegments') }}</div>
            </div>
            <ScriptSegmentView
              v-else
              :episode-id="epId"
              :script-version="scriptVersion"
              :segments="scriptSegments"
              :storyboards="sbs"
              :unassigned-shots="unassignedScriptShots"
              :busy="rn && rt === 'script_rewriter'"
              :busy-key="rewritingSegmentKey"
              :extracting-key="segmentExtractingKey"
              :readonly="remoteReadonly"
              :bindable-assets="refBindableAssets"
              :video-pending-ids="pendingVideoIds"
              :video-supported="!isComfyVideoMode"
              @rewrite-segment="doRewriteSegment"
              @extract-assets="doSegmentExtract"
              @editing-change="segmentEditing = $event"
              @saved="onScriptSegmentSaved"
              @conflict="(data, retry) => showScriptConflict(data, retry)"
              @generate-asset="onScriptAssetGenerate"
              @generate-video="onScriptShotGenerateVideo"
              @open-shot="focusScriptSegmentShot"
            />
          </div>
          <textarea
            v-else
            class="fill-textarea"
            v-model="localScript"
            :readonly="v3RunRunning"
            :placeholder="t('episode.script.scriptPlaceholder')"
          />
        </div>
      </div>

      <!-- ===== D0 / D1 DIRECTOR STAGES ===== -->
      <div v-else-if="panel === 'd0' || panel === 'd1'" class="content-panel director-stage-panel">
        <DirectorPreviewDialog
          :open="true"
          embedded
          :director-preview="directorPreview"
          :director-plan="directorPlan"
          :director-gate-blocked="directorGateBlocked"
          :director-key-shots="directorKeyShots"
          :director-scenes="directorScenes"
          :director-sketch-urls="directorSketchUrls"
          :director-character-models="directorCharacterModels"
          :drama-aspect-ratio="dramaAspectRatio"
          :director-sketch-busy="directorSketchBusy"
          :workflow-node="workflowState?.nodes?.[panel] || null"
          :workflow-loading="workflowStateLoading"
          :workflow-error="workflowStateError"
          :rn="rn"
          :remote-readonly="remoteReadonly"
          :switch-director-stage="switchDirectorStage"
          :generate-director-plan="generateDirectorPlan"
          :generate-director-sketches="generateDirectorSketches"
          :refresh-director-sketches="refreshDirectorSketches"
          :sketch-src="sketchSrc"
          :repair-director-plan-u-i="repairDirectorPlanUI"
          :seed-legacy-director-draft="seedLegacyDirectorDraft"
          :derive-scene-beats="deriveSceneBeats"
          :scene-beats-repairing="sceneBeatsRepairing"
          :generate-segment-plans="generateSegmentPlans"
        />
      </div>

      <!-- ===== PRODUCTION PANEL ===== -->
      <div v-else-if="panel === 'assets' || (panel === 'storyboard' && prodTab === 'videos')" class="content-panel">
          <!-- 制作子步骤导航（资产/分镜拆分/视频生成）由左侧栏承担，顶部不再重复展示 -->
          <!-- Sub: Assets -->
          <div v-if="panel === 'assets'" class="prod-content">
              <CrewWorkflowStatus :episode-id="Number(epId)" />
              <AssetResolutionPanel
                :episode-id="Number(epId)"
                @resolved="refresh"
                @workflow-changed="loadWorkflowState"
              />
            <!-- 有资产时才出现工具条：默认只露“提取全部/角色设定图”，其余按类别收进下拉 -->
            <div v-if="chars.length || inEpisodeScenes.length || inEpisodeProps.length" id="asset-stage-extract" class="prod-section-bar asset-toolbar">
              <span class="asset-toolbar-kicker">{{ t('episode.prod.assets') }}</span>
              <span class="tag mono">{{ t('episode.prod.readyCount', { ready: assetReadyCount, total: assetTotalCount }) }}</span>
              <div class="ml-auto flex gap-1 asset-bar-actions">
                <button
                  class="btn btn-sm btn-primary"
                  :disabled="!!extractingTargets.length || remoteReadonly || !workflowActionEnabled('assets', 'assets.extract')"
                  :title="remoteReadonly ? t('remote.readonly.notice') : workflowActionReason('assets', 'assets.extract')"
                  @click="doExtractAll"
                >
                  <Loader2 v-if="extractingTargets.length" :size="11" class="animate-spin" />
                  {{ extractingTargets.length ? t('episode.prod.extractingTypesDots', { types: extractingLabels }) : '提取全部资产' }}
                </button>
                <details class="asset-more">
                  <summary class="asset-more-trigger">按类别提取</summary>
                  <div class="asset-more-body">
                    <button
                      v-for="et in EXTRACT_TARGETS"
                      :key="et.key"
                      class="btn btn-sm"
                      :disabled="isExtracting(et.key) || !workflowActionEnabled('assets', 'assets.extract')"
                      @click="doExtract(et.key)"
                    >{{ t('episode.prod.extract', { type: et.label }) }}</button>
                  </div>
                </details>
                <span id="asset-stage-asset_images" class="asset-bar-divider" />
                <button class="btn btn-sm" :disabled="!workflowActionEnabled('assets', 'assets.generate_images')" @click="batchCharImages">
                  {{ t('episode.prod.batchChar') }}
                </button>
                <details class="asset-more">
                  <summary class="asset-more-trigger">其他设定图</summary>
                  <div class="asset-more-body">
                    <button class="btn btn-sm" :disabled="!workflowActionEnabled('assets', 'assets.generate_images')" @click="batchSceneImages">{{ t('episode.prod.batchScene') }}</button>
                    <button class="btn btn-sm" :disabled="!workflowActionEnabled('assets', 'assets.generate_images')" @click="batchPropImages">{{ t('episode.prod.batchProp') }}</button>
                  </div>
                </details>
              </div>
            </div>
            <!-- 导演拍摄方案的门槛只有六类提取；音色与设定图是后续步骤，不能拿来挡按钮 -->
            <div v-if="workflowState && !assetUnlockProgress.d1Ready" class="asset-unlock-hint" role="status">
              <span class="asset-unlock-kicker">距「导演拍摄方案」还差</span>
              <span
                v-for="item in assetUnlockProgress.blocking"
                :key="item.key"
                class="asset-unlock-item"
              >
                <span class="asset-unlock-dot" aria-hidden="true"></span>
                {{ item.label }}<template v-if="item.detail">（{{ item.detail }}）</template>
              </span>
            </div>
            <div v-else-if="workflowState && assetUnlockProgress.optionalPending.length" class="asset-unlock-hint is-ready" role="status">
              <span class="asset-unlock-kicker">「导演拍摄方案」已可生成</span>
              <span v-for="item in assetUnlockProgress.optionalPending" :key="item.key" class="asset-unlock-item is-optional">
                {{ item.label }} 可稍后补（{{ item.detail }}）
              </span>
            </div>
            <div v-if="extractingTargets.length && !chars.length && !inEpisodeScenes.length && !inEpisodeProps.length" class="step-loading">
              <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
              <div class="loading-text">{{ t('episode.prod.extractingTypes', { types: extractingLabels }) }}</div>
            </div>
            <div v-else-if="!chars.length && !inEpisodeScenes.length && !inEpisodeProps.length" class="step-empty asset-empty-state">
              <div class="empty-visual">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              </div>
              <div class="empty-title">{{ t('episode.prod.emptyTitle') }}</div>
              <div class="empty-desc">{{ t('episode.prod.emptyDesc') }}</div>
              <p v-if="!workflowActionEnabled('assets', 'assets.extract') && extractBlocker" class="asset-empty-blocker" role="status">
                {{ extractBlocker }}
              </p>
              <div class="step-empty-actions">
                <button
                  class="btn btn-primary"
                  :disabled="!!extractingTargets.length || remoteReadonly || !workflowActionEnabled('assets', 'assets.extract')"
                  :title="remoteReadonly ? t('remote.readonly.notice') : extractBlocker || undefined"
                  @click="doExtractAll"
                >
                  <Loader2 v-if="extractingTargets.length" :size="13" class="animate-spin" />
                  {{ extractingTargets.length ? t('episode.prod.extractingTypesDots', { types: extractingLabels }) : t('episode.prod.startExtract') }}
                </button>
                <button
                  v-if="canPublishScriptToUnlockAssets"
                  class="btn"
                  :disabled="publishingScript || remoteReadonly"
                  @click="publishScriptThenExtract"
                >
                  <Loader2 v-if="publishingScript" :size="13" class="animate-spin" />
                  {{ publishingScript ? '正在发布剧本…' : '先发布剧本，再提取' }}
                </button>
              </div>
            </div>
            <template v-else>
            <div id="asset-stage-voices" class="asset-section-title">
              {{ t('common.role') }}
              <button class="asset-add-btn" @click="openAssetCreate('character')"><Plus :size="11" /> {{ t('common.add') }}</button>
            </div>
            <template v-if="visualChars.length">
            <div class="character-asset-grid">
              <article
                v-for="c in visualChars"
                :key="c.id"
                class="card character-asset-card"
                data-asset-kind="character"
                :data-asset-id="c.id"
                :data-asset-identity-key="c.identity_key || c.identityKey || ''"
                :data-asset-state-count="c.assetStateCount || 1"
                tabindex="0"
                role="button"
                @click="openAssetDetail('character', c)"
                @keydown.enter.self.prevent="openAssetDetail('character', c)"
                @keydown.space.self.prevent="openAssetDetail('character', c)"
              >
                <button class="asset-del-btn" :title="t('episode.asset.delChar')" @click.stop="askDeleteAsset('character', c)"><X :size="11" /></button>
                <div class="character-asset-main">
                  <div class="character-asset-overview"><div class="character-portrait">
                      <img
                        v-if="c.image_url || c.imageUrl"
                        :src="thumbOf(assetImageSrc(c))"
                        class="previewable-image"
                        loading="lazy"
                        @error="thumbFallback($event, assetImageSrc(c))"
                        @click.stop="openImageViewer(assetImageSrc(c), t('episode.asset.charImageTitle', { name: c.name }))"
                      />
                      <div v-else class="character-portrait-empty">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                      </div>
                      <span class="asset-cover-badge" :class="(c.image_url || c.imageUrl) ? 'is-ready' : (isPendingCharImage(c.id) ? 'is-pending' : '')">
                        {{ (c.image_url || c.imageUrl) ? t('episode.asset.portraitReady') : (isPendingCharImage(c.id) ? t('episode.asset.portraitPending') : t('episode.asset.portraitTodo')) }}
                      </span>
                    </div>

                    <div class="character-asset-head">
                      <div class="character-title-block">
                        <div class="character-name-row">
                          <strong class="character-name">{{ c.canonical_name || c.canonicalName || c.name }}</strong>
                          <span class="tag">{{ c.role || t('common.role') }}</span>
                          <span v-if="c.model3d_url" class="tag tag-success">{{ t('episode.asset.model3dReady') }}</span>
                          <span v-if="assetRefs(c).length" class="tag tag-ref">{{ t('episode.asset.refBadge', { n: assetRefs(c).length }) }}</span>
                        </div>
                        <AssetStateLabel :asset="c" :assets="projectVisualChars" />
                        <div class="character-visual-summary" :title="characterVisualSummary(c)">
                          <span>{{ t('episode.asset.appearance') }}{{ characterAppearanceValue(c) }}</span>
                          <span>{{ t('episode.asset.styling') }}{{ characterStylingValue(c) }}</span>
                        </div>
                      </div>
                      <button class="btn btn-sm character-gen-btn" :disabled="isPendingCharImage(c.id)" @click.stop="genCharImg(c.id)">
                        <Loader2 v-if="isPendingCharImage(c.id)" :size="11" class="animate-spin" />
                        {{ (c.image_url || c.imageUrl) ? t('episode.asset.regen') : (isPendingCharImage(c.id) ? t('episode.asset.generating') : t('episode.asset.generate')) }}
                      </button>
                      <button class="btn btn-sm" :title="t('episode.asset.model3dHint')" :disabled="isPendingCharModel(c.id)" @click.stop="genCharModel(c.id)">
                        <Loader2 v-if="isPendingCharModel(c.id)" :size="11" class="animate-spin" />
                        <template v-else>3D</template>
                      </button>
                      <button class="btn btn-sm" :title="t('episode.asset.uploadCharImage')" :disabled="isUploadingAsset('character', c.id)" @click.stop="uploadAssetImage('character', c.id)">
                        <Loader2 v-if="isUploadingAsset('character', c.id)" :size="11" class="animate-spin" />
                        <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                        {{ t('episode.asset.upload') }}
                      </button>
                    </div>
                  </div>
                  <div class="asset-final-prompt" :title="c.final_prompt || c.finalPrompt || ''">
                    <span class="afp-label">{{ t('episode.asset.finalPromptTurnaround') }}</span>
                    <span :class="['afp-text', !(c.final_prompt || c.finalPrompt) && 'dim']">{{ c.final_prompt || c.finalPrompt || t('episode.asset.finalPromptAutoTurnaround') }}</span>
                  </div>
                </div>
              </article>
            </div>
            </template>

            <div class="asset-section-title">
              {{ t('common.scene') }}
              <span class="asset-shared-hint">{{ t('episode.asset.sharedHint') }}</span>
              <button class="asset-add-btn" @click="openAssetCreate('scene')"><Plus :size="11" /> {{ t('common.add') }}</button>
            </div>
            <template v-if="scenes.length">
            <div class="asset-grid">
              <div
                v-for="s in distinctAssetStates(scenes)"
                :key="s.id"
                class="card asset-card asset-click-card"
                data-asset-kind="scene"
                :data-asset-id="s.id"
                :data-asset-identity-key="s.identity_key || s.identityKey || ''"
                :data-asset-state-count="s.assetStateCount || 1"
                tabindex="0"
                role="button"
                @click="openAssetDetail('scene', s)"
                @keydown.enter.prevent="openAssetDetail('scene', s)"
                @keydown.space.prevent="openAssetDetail('scene', s)"
              >
                <button class="asset-del-btn" :title="t('episode.asset.delScene')" @click.stop="askDeleteAsset('scene', s)"><X :size="11" /></button>
                <div class="asset-cover wide">
                  <img
                    v-if="s.image_url || s.imageUrl"
                    :src="thumbOf(assetImageSrc(s))"
                    class="previewable-image"
                    loading="lazy"
                    @error="thumbFallback($event, assetImageSrc(s))"
                    @click.stop="openImageViewer(assetImageSrc(s), t('episode.asset.sceneImageTitle', { name: s.location }))"
                  />
                  <div v-else class="asset-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  </div>
                  <span class="asset-cover-badge" :class="(s.image_url || s.imageUrl) ? 'is-ready' : (isPendingSceneImage(s.id) ? 'is-pending' : '')">{{ (s.image_url || s.imageUrl) ? t('episode.asset.ready') : (isPendingSceneImage(s.id) ? t('episode.asset.generating') : t('episode.asset.todo')) }}</span>
                </div>
                <div class="asset-body">
                  <div class="prop-name-row">
                    <span class="asset-name" :title="s.location">{{ s.canonical_name || s.canonicalName || s.location }}</span>
                    <AssetStateLabel :asset="s" :assets="projectSceneList" />
                    <span class="asset-ep-badge" :class="isEpisodeScoped(s) ? 'is-current' : 'is-other'">{{ isEpisodeScoped(s) ? t('episode.asset.currentEpisodeBadge') : t('episode.asset.otherEpisodeBadge') }}</span>
                  </div>
                  <div class="asset-meta asset-desc dim" :title="sceneDescriptionValue(s)">{{ sceneDescriptionValue(s) }}</div>
                  <div v-if="sceneLightingValue(s)" class="asset-meta asset-light dim" :title="sceneLightingValue(s)">{{ t('episode.asset.lighting') }}{{ sceneLightingValue(s) }}</div>
                  <div class="asset-meta asset-final" :class="{ dim: !(s.final_prompt || s.finalPrompt) }" :title="s.final_prompt || s.finalPrompt || ''">
                    <span class="afp-label">{{ t('episode.asset.finalPromptFixed') }}</span>
                    {{ s.final_prompt || s.finalPrompt || t('episode.asset.finalPromptAutoFixed') }}
                  </div>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (s.image_url || s.imageUrl) && 'ok', isPendingSceneImage(s.id) && 'pending']" />
                  <span v-if="assetRefs(s).length" class="asset-ref-chip">{{ t('episode.asset.refBadge', { n: assetRefs(s).length }) }}</span>
                  <button class="btn btn-sm ml-auto" :title="t('episode.asset.uploadSceneImage')" :disabled="isUploadingAsset('scene', s.id)" @click.stop="uploadAssetImage('scene', s.id)">
                    <Loader2 v-if="isUploadingAsset('scene', s.id)" :size="11" class="animate-spin" />
                    <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                    {{ t('episode.asset.upload') }}
                  </button>
                  <button class="btn btn-sm" :disabled="isPendingSceneImage(s.id)" @click.stop="genSceneImg(s.id)">
                    <Loader2 v-if="isPendingSceneImage(s.id)" :size="11" class="animate-spin" />
                    {{ (s.image_url || s.imageUrl) ? t('episode.asset.regen') : (isPendingSceneImage(s.id) ? t('episode.asset.generating') : t('episode.asset.generate')) }}
                  </button>
                </div>
              </div>
            </div>
            </template>

            <div class="asset-section-title">
              道具 / 动物 / 物品 / 系统
              <span class="asset-shared-hint">{{ t('episode.asset.sharedHint') }}</span>
              <button class="asset-add-btn" @click="openAssetCreate('prop')"><Plus :size="11" /> {{ t('common.add') }}</button>
            </div>
            <div class="flex gap-1 asset-category-tabs">
              <button v-for="category in assetCategories" :key="category" class="btn btn-sm" :aria-pressed="assetCategory === category" :class="{ 'btn-primary': assetCategory === category }" @click="assetCategory = category">{{ category }}</button>
            </div>
            <div v-if="filteredPropItems.length" class="asset-grid">
              <div
                v-for="p in filteredPropItems"
                :key="p.id"
                class="card asset-card asset-click-card prop-card"
                :data-asset-kind="p.type === '动物' ? 'animal' : p.type === '物品' ? 'item' : p.type === '系统' ? 'system' : 'prop'"
                :data-asset-id="p.id"
                :data-asset-identity-key="p.identity_key || p.identityKey || ''"
                :data-asset-state-count="p.assetStateCount || 1"
                tabindex="0"
                role="button"
                @click="openAssetDetail('prop', p)"
                @keydown.enter.prevent="openAssetDetail('prop', p)"
                @keydown.space.prevent="openAssetDetail('prop', p)"
              >
                <button class="asset-del-btn" :title="t('episode.asset.delProp')" @click.stop="askDeleteAsset('prop', p)"><X :size="11" /></button>
                <div class="asset-cover wide">
                  <img
                    v-if="p.image_url || p.imageUrl"
                    :src="thumbOf(assetImageSrc(p))"
                    class="previewable-image"
                    loading="lazy"
                    @error="thumbFallback($event, assetImageSrc(p))"
                    @click.stop="openImageViewer(assetImageSrc(p), t('episode.asset.propImageTitle', { name: p.name }))"
                  />
                  <div v-else class="asset-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
                  </div>
                  <span class="asset-cover-badge" :class="(p.image_url || p.imageUrl) ? 'is-ready' : (isPendingPropImage(p.id) ? 'is-pending' : '')">{{ (p.image_url || p.imageUrl) ? t('episode.asset.ready') : (isPendingPropImage(p.id) ? t('episode.asset.generating') : t('episode.asset.todo')) }}</span>
                </div>
                <div class="asset-body">
                  <div class="prop-name-row">
                    <span class="asset-name" :title="p.name">{{ p.canonical_name || p.canonicalName || p.name }}</span>
                    <AssetStateLabel :asset="p" :assets="projectPropList" />
                    <span class="tag">{{ p.type || t('common.prop') }}</span>
                    <span class="asset-ep-badge" :class="isEpisodeScoped(p) ? 'is-current' : 'is-other'">{{ isEpisodeScoped(p) ? t('episode.asset.currentEpisodeBadge') : t('episode.asset.otherEpisodeBadge') }}</span>
                  </div>
                  <div class="asset-meta asset-desc dim" :title="p.description || ''">{{ p.description || t('episode.asset.noDescription') }}</div>
                  <div class="asset-meta asset-final" :class="{ dim: !(p.final_prompt || p.finalPrompt) }" :title="p.final_prompt || p.finalPrompt || ''">
                    <span class="afp-label">{{ t('episode.asset.finalPromptWhiteBg') }}</span>
                    {{ p.final_prompt || p.finalPrompt || t('episode.asset.finalPromptAutoWhiteBg') }}
                  </div>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (p.image_url || p.imageUrl) && 'ok', isPendingPropImage(p.id) && 'pending']" />
                  <span v-if="assetRefs(p).length" class="asset-ref-chip">{{ t('episode.asset.refBadge', { n: assetRefs(p).length }) }}</span>
                  <button class="btn btn-sm ml-auto" :title="t('episode.asset.uploadPropImage')" :disabled="isUploadingAsset('prop', p.id)" @click.stop="uploadAssetImage('prop', p.id)">
                    <Loader2 v-if="isUploadingAsset('prop', p.id)" :size="11" class="animate-spin" />
                    <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                    {{ t('episode.asset.upload') }}
                  </button>
                  <button class="btn btn-sm" :disabled="isPendingPropImage(p.id)" @click.stop="genPropImg(p.id)">
                    <Loader2 v-if="isPendingPropImage(p.id)" :size="11" class="animate-spin" />
                    {{ (p.image_url || p.imageUrl) ? t('episode.asset.regen') : (isPendingPropImage(p.id) ? t('episode.asset.generating') : t('episode.asset.generate')) }}
                  </button>
                </div>
              </div>
            </div>
            <div v-else class="asset-props-empty">{{ t('episode.asset.propsEmpty') }}</div>
            </template>
          </div>

          <!-- Sub: Video Production（唯一 V3 计划对落镜 + 视频生成） -->
          <div v-if="panel === 'storyboard' && prodTab === 'videos'" class="prod-content">
            <div class="storyboard-internal-nav" role="tablist" :aria-label="t('episode.workflowState.nodes.storyboard')">
              <button
                v-for="tab in storyboardTabs"
                :key="tab.id"
                type="button"
                role="tab"
                :aria-selected="prodTab === tab.id"
                :class="['storyboard-internal-tab', { active: prodTab === tab.id }]"
                @click="goStoryboardTab(tab.id)"
              >
                <component :is="tab.icon" :size="12" />
                {{ tab.label }}
              </button>
            </div>
            <div class="prod-section-bar">
              <div class="video-mode-tabs" role="tablist" :aria-label="t('episode.comfy.modeLabel')">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="!isComfyVideoMode"
                  :class="['video-mode-tab', { active: !isComfyVideoMode }]"
                  @click="changeEpisodeVideoMode('native')"
                >{{ t('episode.comfy.modeNative') }}</button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="isComfyVideoMode"
                  :class="['video-mode-tab', { active: isComfyVideoMode }]"
                  @click="changeEpisodeVideoMode('comfyui')"
                >{{ t('episode.comfy.modeComfy') }}</button>
              </div>
              <span class="dim" style="font-size:12px">{{ t('episode.prod.videos') }}</span>
              <span class="tag mono">{{ t('episode.sb.segmentStat', { n: sbs.length, dur: totalDuration }) }}</span>
              <span class="tag mono" :title="t('episode.vid.aspectRatio')">{{ dramaAspectRatio }}</span>
              <span class="tag mono" :title="t('episode.sb.narrationFormHint')">{{ dramaNarrationFormLabel }}</span>
              <div class="ml-auto flex gap-1">
                <button class="btn btn-sm director-gate-btn" :disabled="rn || directorPreview.loading" :title="t('storyboardV2.preview.directorD1EntryHint')" @click="goSubStep('d1')">
                  <Loader2 v-if="directorPreview.loading" :size="11" class="animate-spin" />
                  <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16v12H4z"/><path d="m4 16 4-4 3 3 3-3 6 6"/><circle cx="9" cy="8" r="1.5"/></svg>
                  <span class="director-gate-dot" :class="`is-${directorGates.production}`"></span>
                  {{ t('storyboardV2.preview.directorD1Entry') }}
                </button>
                <button class="btn btn-sm" :disabled="videoPromptBatch.running || !sbs.length || !workflowActionEnabled('storyboard', 'storyboard.video_prompts')" :title="workflowActionReason('storyboard', 'storyboard.video_prompts')" @click="batchVideoPrompts">
                  <Loader2 v-if="videoPromptBatch.running" :size="11" class="animate-spin" />
                  <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                  {{ videoPromptBatch.running ? t('episode.sb.promptProgress', { done: videoPromptBatch.completed, total: videoPromptBatch.total }) : (videoSelectMode && selectedVideoSbIds.length ? t('episode.sb.promptSelected', { n: selectedVideoSbIds.length }) : t('episode.sb.batchPrompts')) }}
                </button>
                <button v-if="sbs.length" class="btn btn-sm" :title="t('episode.soundPanel.buttonHint')" @click="openSoundPlan">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                  {{ t('episode.soundPanel.button') }}
                </button>
                <button v-if="recoverableVideoCount && !isComfyVideoMode" class="btn btn-sm video-retry-failed" @click="retryFailedVideos">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                  {{ t('episode.recovery.restoreFailed', { n: recoverableVideoCount }) }}
                </button>
                <button v-if="!isComfyVideoMode" class="btn btn-sm" :class="{ 'is-on': videoSelectMode }" @click="toggleVideoSelectMode">
                  {{ videoSelectMode ? t('episode.vid.selectDone', { n: selectedVideoSbIds.length }) : t('episode.vid.select') }}
                </button>
                <button v-if="!isComfyVideoMode" class="btn btn-sm" :disabled="!sbs.length || !workflowActionEnabled('storyboard', 'storyboard.videos')" :title="workflowActionReason('storyboard', 'storyboard.videos')" @click="batchVideos">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                  {{ videoSelectMode && selectedVideoSbIds.length ? t('episode.vid.batchSelected', { n: selectedVideoSbIds.length }) : t('episode.vid.batchVideos') }}
                </button>
              </div>
            </div>
            <StoryboardV3Workflow
              ref="storyboardWorkflowRef"
              :episode-id="epId"
              :drama-id="dramaId"
              :readonly="remoteReadonly"
              :workflow-state="workflowState"
              :workflow-loading="workflowStateLoading"
              :workflow-error="workflowStateError"
              @preview="openPlanPreviewView"
              @open-sound-plan="openV3SoundPlan"
              @open-stage="openStoryboardSubstage"
              @open-flow="openStoryboardFlow"
              @job-changed="applyV3PipelineJob"
              @completed="onV3PipelineCompleted"
              @workflow-changed="loadWorkflowState"
              @recover="recoverWorkflowAction"
            />
            <div v-if="!sbs.length" class="step-empty video-task-empty-state">
              <div class="empty-visual">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><rect x="2" y="2" width="20" height="20" rx="2.5"/><line x1="7" y1="8" x2="7" y2="16"/><line x1="10" y1="8" x2="10" y2="16"/><line x1="13" y1="8" x2="13" y2="16"/></svg>
              </div>
              <div class="empty-title">{{ t('episode.sb.emptyTitle') }}</div>
              <div class="empty-desc">{{ t('episode.v3.apply.waitReview') }}</div>
              <div class="locked-config-banner">{{ t('episode.vid.lockedModel') }}{{ effectiveVideoModelLabel }}</div>
            </div>
            <div v-if="sbs.length" class="video-task-workbench has-player" ref="videoWorkbenchEl" :data-pane="tabletPane" :style="{ '--vleft': videoLeftW + 'px', '--vright': videoRightW + 'px' }">
              <div v-if="isCompact && !isComfyVideoMode" class="video-tablet-bar">
                <div class="video-tablet-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    id="video-tab-shots"
                    class="video-tablet-tab"
                    :class="{ on: tabletPane === 'shots' }"
                    :aria-selected="tabletPane === 'shots'"
                    aria-controls="video-panel-shots"
                    :tabindex="tabletPane === 'shots' ? 0 : -1"
                    @click="setTabletPane('shots')"
                    @keydown="onTabletTabsKeydown($event, 'shots')"
                  >
                    {{ t('tablet.tabs.shots') }}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    id="video-tab-edit"
                    class="video-tablet-tab"
                    :class="{ on: tabletPane === 'edit' }"
                    :aria-selected="tabletPane === 'edit'"
                    aria-controls="video-panel-edit"
                    :tabindex="tabletPane === 'edit' ? 0 : -1"
                    @click="setTabletPane('edit')"
                    @keydown="onTabletTabsKeydown($event, 'edit')"
                  >
                    {{ t('tablet.tabs.edit') }}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    id="video-tab-preview"
                    class="video-tablet-tab"
                    :class="{ on: tabletPane === 'preview' }"
                    :aria-selected="tabletPane === 'preview'"
                    aria-controls="video-panel-preview"
                    :tabindex="tabletPane === 'preview' ? 0 : -1"
                    @click="setTabletPane('preview')"
                    @keydown="onTabletTabsKeydown($event, 'preview')"
                  >
                    {{ t('tablet.tabs.preview') }}
                  </button>
                </div>
                <button v-if="isNarrow" type="button" class="video-tablet-steps-btn" @click="openStepsDrawer">
                  {{ t('tablet.drawers.steps') }}
                </button>
              </div>
              <section class="video-task-list" data-tablet-pane="shots" :role="isCompact ? 'tabpanel' : undefined" :aria-labelledby="isCompact ? 'video-tab-shots' : undefined" :id="isCompact ? 'video-panel-shots' : undefined" v-show="!isCompact || isComfyVideoMode || tabletPane === 'shots'">
                <div class="video-task-head">
                <div>
                  <div class="video-task-title">{{ t('episode.vid.listTitle') }}</div>
                  <div class="video-task-meta">{{ videoListFilter ? t('episode.vid.listMetaFiltered', { n: videoTaskRows.length, total: allVideoTaskRows.length }) : t('episode.vid.listMeta', { n: videoTaskRows.length }) }}</div>
                </div>
                <div class="video-task-metrics">
                  <button type="button" class="video-task-metric is-pending" :class="{ on: videoListFilter === 'pending' }" @click="toggleVideoFilter('pending')">{{ t('episode.vid.metricPending', { n: pendingVideoIds.length }) }}</button>
                  <button type="button" class="video-task-metric is-done" :class="{ on: videoListFilter === 'done' }" @click="toggleVideoFilter('done')">{{ t('episode.vid.metricDone', { n: videoTaskDoneCount }) }}</button>
                  <button type="button" class="video-task-metric is-failed" :class="{ on: videoListFilter === 'failed' }" @click="toggleVideoFilter('failed')">{{ t('episode.vid.metricFailed', { n: videoTaskFailedCount }) }}</button>
                </div>
                <button class="btn btn-sm" :class="{ 'is-on': coverageMode }" @click="coverageMode = !coverageMode">
                  {{ coverageMode ? t('episode.vid.listMode') : t('episode.vid.coverageMode') }}
                </button>
                </div>
                <div v-if="videoBatch" class="video-batch-strip" :class="'is-' + videoBatch.status">
                  <div class="video-batch-strip-top">
                    <span class="video-batch-strip-title">
                      {{ videoBatch.status === 'running'
                        ? t('episode.vid.batchRunning', { done: videoBatch.completed + videoBatch.failed + videoBatch.stopped, total: videoBatch.total })
                        : t('episode.vid.batchDone', { completed: videoBatch.completed, failed: videoBatch.failed }) }}
                    </span>
                    <span class="video-batch-strip-counts">
                      {{ t('episode.vid.batchCounts', { processing: videoBatch.processing, queued: videoBatch.queued, completed: videoBatch.completed, failed: videoBatch.failed }) }}
                    </span>
                    <button v-if="videoBatch.status === 'running'" type="button" class="btn btn-sm video-batch-stop" @click="stopBatchVideo">
                      {{ t('episode.vid.batchStop') }}
                    </button>
                    <button v-else type="button" class="btn btn-sm btn-ghost" @click="videoBatch = null">
                      {{ t('common.close') }}
                    </button>
                  </div>
                  <div class="video-batch-progress">
                    <div class="video-batch-progress-fill" :style="{ width: videoBatchProgress + '%' }"></div>
                  </div>
                  <p v-if="videoBatch.status === 'stopped'" class="video-batch-strip-note">{{ t('episode.vid.batchStopped') }}</p>
                  <p v-else-if="videoBatch.failed > 0" class="video-batch-strip-note">{{ t('episode.vid.batchFailedNote') }}</p>
                </div>
                <div v-if="videoSelectMode" class="shot-quick-actions video-quick-actions">
                  <button class="shot-quick-btn" @click="toggleSelectAllVideos">{{ t('episode.sb.selectAll') }}</button>
                  <button class="shot-quick-btn" @click="selectMissingVideos">{{ t('episode.vid.selectMissing') }}</button>
                  <button class="shot-quick-btn" @click="selectedVideoSbIds = []">{{ t('episode.sb.clear') }}</button>
                </div>
                <div v-if="!coverageMode" class="video-task-table">
                <div
                  v-for="task in videoTaskRows"
                  :key="task.id"
                  :data-sb-id="task.storyboard.id"
                  :class="['video-task-row', 'is-' + videoTaskState(task.storyboard), { active: !videoSelectMode && selectedSb?.id === task.storyboard.id, 'is-selected': videoSelectMode && isVideoSbSelected(task.id) }]"
                  role="button"
                  tabindex="0"
                  data-long-press
                  @pointerdown="onVideoTaskPointerDown($event, task)"
                  @contextmenu="onVideoTaskContextMenu($event, task)"
                  @click="onVideoTaskRowClick(task.storyboard)"
                  @keydown.enter.prevent="onVideoTaskRowClick(task.storyboard)"
                  @keydown.space.prevent="onVideoTaskRowClick(task.storyboard)"
                >
                  <div class="video-task-preview">
                    <span
                      v-if="videoSelectMode"
                      class="shot-check video-task-check"
                      :class="{ on: isVideoSbSelected(task.id) }"
                    >
                      <svg v-if="isVideoSbSelected(task.id)" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                    </span>
                    <video
                      v-if="hasVid(task.storyboard)"
                      :src="'/' + getVideoUrl(task.storyboard)"
                      :poster="posterOf('/' + getVideoUrl(task.storyboard)) || undefined"
                      preload="none"
                      playsinline
                      webkit-playsinline
                      muted
                      tabindex="-1"
                    />
                    <div v-else class="video-task-empty">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                    </div>
                    <span class="video-task-index" :title="t('episode.vid.dbShotNumber')">#S{{ String(task.shotNumber).padStart(2, '0') }}</span>
                  </div>
                  <div class="video-task-main">
                    <div class="video-task-line">
                      <strong class="video-task-name">{{ task.title }}</strong>
                      <span v-if="task.transitionKind" class="video-task-transition-tag">{{ task.transitionLabel }}</span>
                    </div>
                    <div class="video-task-tags">
                      <span
                        v-for="tag in storyboardTagList(task.storyboard).slice(0, 3)"
                        :key="tag"
                        class="storyboard-tag"
                        :class="'is-' + tag"
                      >{{ storyboardTagLabel(tag) }}</span>
                      <span v-if="storyboardTagList(task.storyboard).length > 3" class="storyboard-tag is-more">
                        +{{ storyboardTagList(task.storyboard).length - 3 }}
                      </span>
                      <button
                        type="button"
                        class="storyboard-tag-add"
                        :title="t('episode.sb.tags.edit')"
                        :aria-label="t('episode.sb.tags.edit')"
                        :aria-expanded="tagMenuSbId === task.storyboard.id"
                        :disabled="remoteReadonly"
                        @click.stop="toggleStoryboardTagMenu(task.storyboard)"
                      >
                        +
                      </button>
                      <div v-if="tagMenuSbId === task.storyboard.id" class="storyboard-tag-menu" @click.stop>
                        <button
                          v-for="key in STORYBOARD_TAG_PRESETS"
                          :key="key"
                          type="button"
                          :class="{ on: storyboardTagList(task.storyboard).includes(key) }"
                          @click.stop="toggleStoryboardTag(task.storyboard, key)"
                        >
                          {{ storyboardTagLabel(key) }}
                        </button>
                      </div>
                    </div>
                    <div class="video-task-meta-line">
                      <span :class="['video-task-state', 'is-' + videoTaskState(task.storyboard)]">
                        <i :class="['dot', videoTaskState(task.storyboard) === 'done' && 'ok', videoTaskState(task.storyboard) === 'pending' && 'pending']" />{{ videoTaskStatusLabel(task.storyboard) }}
                      </span>
                      <span class="video-task-sep">·</span>
                      <span>{{ task.duration }}s</span>
                      <template v-if="task.meta">
                        <span class="video-task-sep">·</span>
                        <span class="video-task-loc truncate">{{ task.meta }}</span>
                      </template>
                    </div>
                    <div v-if="task.error" class="video-task-error" :title="task.error">
                      {{ videoErrorLabel(task.id, task.error) }}
                      <div class="flex gap-2">
                        <button class="btn btn-sm" @click.stop="copyVideoDiagnostics(task.id)">{{ t('episode.recovery.diagnostics') }}</button>
                        <button v-if="canRecoverVideo(task.id)" class="btn btn-sm" @click.stop="genVid(task.storyboard, { forceNew: true })">{{ t('episode.recovery.newGeneration') }}</button>
                      </div>
                      <div v-if="videoModerationHint(task.error)" class="video-task-error-hint">{{ videoModerationHint(task.error) }}</div>
                    </div>
                  </div>
                  <div class="video-task-actions">
                    <button
                      v-if="!isComfyVideoMode"
                      class="btn btn-icon btn-sm video-task-action"
                      :title="videoTaskActionLabel(task.storyboard)"
                      :aria-disabled="videoTaskState(task.storyboard) === 'pending'"
                      @click.stop="clickGenVid(task.storyboard)"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                    </button>
                    <button
                      v-if="!videoSelectMode"
                      type="button"
                      class="btn btn-icon btn-sm video-task-more"
                      :title="t('tablet.more')"
                      :aria-label="t('tablet.more')"
                      @pointerdown.stop
                      @click.stop="openTaskMenu($event, task)"
                    >
                      <Ellipsis :size="12" />
                    </button>
                  </div>
                </div>
                </div>
                <CoverageBoard
                  v-else
                  :episode-id="epId"
                  :storyboards="sbs"
                  :scenes="scenes"
                  :characters="chars"
                  :selected-id="selectedSb?.id || null"
                  @select="onCoverageSelect"
                  @open-geography="openSceneGeography"
                />
                <div v-if="isComfyVideoMode" class="video-task-footer">
                  <div v-if="comfyPendingTaskId" class="video-task-footer-status">
                    <span class="dot pending" />
                    <span>{{ t('episode.comfy.liveRunning', { id: comfyPendingTaskId }) }}</span>
                  </div>
                  <div class="video-task-footer-actions">
                    <button type="button" class="btn" @click="changeEpisodeVideoMode('native')">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                      {{ t('episode.comfy.editNative') }}
                    </button>
                    <button
                      type="button"
                      class="btn btn-primary"
                      :disabled="comfyRunning || !!comfyPendingTaskId || remoteReadonly || !workflowActionEnabled('storyboard', 'storyboard.videos')"
                      :title="remoteReadonly ? t('remote.readonly.notice') : workflowActionReason('storyboard', 'storyboard.videos')"
                      @click="runComfyEpisode"
                    >
                      <Loader2 v-if="comfyRunning" :size="11" class="animate-spin" />
                      <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                      {{ comfyPendingTaskId ? t('episode.comfy.running') : t('episode.comfy.submit') }}
                    </button>
                  </div>
                </div>
              </section>

              <section v-if="isComfyVideoMode" class="comfy-embed-stage">
                <div class="comfy-embed-head">
                  <div class="comfy-embed-heading">
                    <div class="comfy-embed-title">{{ t('episode.comfy.monitorTitle') }}</div>
                    <div class="comfy-embed-sub">
                      {{ comfyConfigName }}<span v-if="comfyUiGateway"> · {{ t('episode.comfy.viaGateway') }}</span>
                    </div>
                  </div>
                  <div v-if="comfyPreview" class="comfy-embed-metrics">
                    <span><b>{{ comfyPreview.timeline.segments.length }}</b>{{ t('episode.comfy.segments') }}</span>
                    <span><b>{{ comfyPreview.timeline.totalFrames }}</b>{{ t('episode.comfy.frames') }}</span>
                    <span><b>{{ comfyPreview.timeline.durationSec }}s</b></span>
                    <span><b>{{ comfyPreview.mapping.width }}×{{ comfyPreview.mapping.height }}</b></span>
                  </div>
                  <span :class="['comfy-embed-live', { running: !!comfyPendingTaskId }]">
                    <i class="dot" />
                    {{ comfyPendingTaskId ? t('episode.comfy.liveRunning', { id: comfyPendingTaskId }) : t('episode.comfy.liveIdle') }}
                  </span>
                  <div class="comfy-embed-actions">
                    <button type="button" class="btn btn-sm" :disabled="comfyUiLoading" @click="reloadComfyUi">
                      <Loader2 v-if="comfyUiLoading" :size="11" class="animate-spin" />
                      <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                      {{ t('common.refresh') }}
                    </button>
                    <button type="button" class="btn btn-sm" :disabled="!comfyUiUrl" @click="openComfyUI">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                      {{ t('episode.comfy.open') }}
                    </button>
                  </div>
                </div>
                <div v-if="comfyPreviewError" class="comfy-embed-notice is-warning">
                  <span>{{ comfyPreviewError }}</span>
                  <button type="button" class="btn btn-sm" @click="goComfySettings">{{ t('episode.comfy.openSettings') }}</button>
                </div>
                <div v-else-if="comfyPreview && comfyPreview.warnings.length" class="comfy-embed-notice is-warning">
                  <span v-for="(warning, wi) in comfyPreview.warnings" :key="wi">· {{ warning }}</span>
                </div>
                <div class="comfy-embed-body">
                  <div v-if="comfyUiLoading && !comfyUiUrl" class="comfy-embed-state">
                    <Loader2 :size="20" class="animate-spin" />
                    <span>{{ t('episode.comfy.monitorLoading') }}</span>
                  </div>
                  <div v-else-if="comfyUiError" class="comfy-embed-state is-error">
                    <div>{{ comfyUiError }}</div>
                    <div class="comfy-embed-state-actions">
                      <button type="button" class="btn btn-sm" @click="reloadComfyUi">{{ t('episode.comfy.retry') }}</button>
                      <button type="button" class="btn btn-sm" @click="goComfySettings">{{ t('episode.comfy.openSettings') }}</button>
                    </div>
                  </div>
                  <iframe
                    v-else-if="comfyUiUrl"
                    :key="comfyUiFrameKey"
                    :src="comfyUiUrl"
                    class="comfy-embed-frame"
                    allow="clipboard-read; clipboard-write; fullscreen"
                    referrerpolicy="no-referrer"
                    allowfullscreen
                  />
                  <div v-else class="comfy-embed-state">{{ t('episode.comfy.noPreview') }}</div>
                </div>
                <div class="comfy-embed-foot">{{ t('episode.comfy.monitorReadonly') }}</div>
              </section>

              <div v-else-if="selectedSb" class="video-task-side" data-tablet-pane="edit" :role="isCompact && tabletPane === 'edit' ? 'tabpanel' : undefined" :aria-labelledby="isCompact && tabletPane === 'edit' ? 'video-tab-edit' : undefined" :id="isCompact ? 'video-panel-edit' : undefined" v-show="!isCompact || tabletPane !== 'shots'">
              <button v-if="isCompact && tabletPane === 'edit'" type="button" class="btn video-tablet-back" @click="setTabletPane('shots')">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                {{ t('tablet.back') }}
              </button>
              <div class="video-main-col" v-show="!isCompact || tabletPane === 'edit'">
              <div class="video-main-scroll">
                <section v-if="selectedSourceExcerpt || selectedPlanSpeech.length" class="video-inspector-section video-script-source">
                  <div class="video-inspector-prompt-head">
                    <span class="video-inspector-label">{{ t('episode.sb.sourceExcerpt') }}</span>
                    <span class="tag mono">{{ t('episode.sb.sourceExcerptTag', { n: storyboardNumberOf(selectedSb) || '?' }) }}</span>
                  </div>
                  <p class="video-script-source-text">{{ selectedSourceExcerpt || t('episode.sb.sourceExcerptEmpty') }}</p>
                  <div v-if="selectedPlanSpeech.length" class="video-script-speech">
                    <span class="video-script-speech-label">{{ t('episode.sb.planSpeech') }}</span>
                    <p v-for="(line, index) in selectedPlanSpeech" :key="index" class="video-script-speech-line">
                      <span v-if="line.speaker" class="video-script-speaker">{{ line.speaker }}：</span>「{{ line.text }}」
                    </p>
                  </div>
                  <p class="voice-reference-hint">{{ t('episode.sb.sourceExcerptHint') }}</p>
                </section>
                <div class="video-main-grid">
                  <section class="video-inspector-section video-shot-basics">
                    <div class="field">
                      <span class="field-label">{{ t('episode.sb.transition') }}</span>
                      <div class="video-readonly-value">{{ storyboardTransitionLabel(selectedSb) }}</div>
                      <span class="voice-reference-hint">{{ t('episode.sb.transitionHint') }}</span>
                    </div>
                    <div class="field">
                      <span class="field-label">{{ t('episode.sb.descLabel') }} <span class="dim">({{ t('episode.sb.descHint') }})</span></span>
                      <div class="video-readonly-value is-multiline">{{ selectedSb.description || t('episode.sb.noDescription') }}</div>
                      <span class="voice-reference-hint">{{ t('episode.sb.descAiHint') }}</span>
                    </div>
                    <details class="video-legacy-fields">
                      <summary class="video-inspector-label">{{ t('episode.sb.advancedFields') }}</summary>
                      <div class="field">
                        <span class="field-label">{{ t('episode.sb.atmosphere') }}</span>
                        <div class="video-readonly-value">{{ selectedSb.atmosphere || t('episode.sb.notSpecified') }}</div>
                      </div>
                      <div class="field">
                        <span class="field-label">{{ t('episode.sb.continuity') }}</span>
                        <div class="video-readonly-value">{{ selectedSb.continuity || t('episode.sb.notSpecified') }}</div>
                      </div>
                    </details>
                    <div class="video-plan-revision-hint">
                      <span>{{ t('episode.sb.readonlyPlanHint') }}</span>
                      <button type="button" class="btn btn-sm" :disabled="remoteReadonly" @click="openSelectedShotPlanRevision">
                        <PencilLine :size="11" />
                        {{ t('episode.sb.openPlanRevision') }}
                      </button>
                    </div>
                  </section>

                  <section class="video-inspector-section">
                    <div class="video-inspector-prompt-head">
                      <span class="video-inspector-label">{{ t('episode.ref.title') }}</span>
                      <span class="tag mono">{{ t('episode.ref.boundCount', { bound: refBindableAssets.filter(a => a.bound).length, total: refBindableAssets.length }) }}</span>
                    </div>
                    <p class="storyboard-ref-scope-hint">{{ t('episode.ref.scopeHint') }}</p>
                    <button type="button" class="btn btn-sm video-ref-plan-action" :disabled="remoteReadonly" @click="openSelectedShotPlanRevision">
                      <PencilLine :size="11" />
                      {{ t('episode.ref.openPlan') }}
                    </button>
                    <StoryboardRefPicker
                      v-if="selectedSb?.id"
                      :key="'ref-picker-' + selectedSb.id"
                      :storyboard-id="Number(selectedSb.id)"
                      :assets="refBindableAssets"
                      :groups="REF_KINDS"
                      :readonly="remoteReadonly"
                      @preview="(src, title) => openImageViewer(src, title)"
                      @goto-assets="prodTab = 'assets'"
                      @changed="refresh"
                    />
                    <div v-else class="storyboard-ref-empty">{{ t('episode.ref.empty') }}</div>
                  </section>
                </div>

                  <section class="video-inspector-section">
                    <div class="video-inspector-prompt-head">
                      <span class="video-inspector-label video-inspector-label-hero">{{ t('episode.sb.videoPromptSection') }}</span>
                      <button
                        type="button"
                        class="btn btn-sm"
                        :disabled="videoPromptGeneratingIds.includes(selectedSb?.id) || videoPromptBatch.running || !workflowActionEnabled('storyboard', 'storyboard.video_prompts')"
                        :title="workflowActionReason('storyboard', 'storyboard.video_prompts')"
                        @click="genVideoPrompt(selectedSb)"
                      >
                        <Loader2 v-if="videoPromptGeneratingIds.includes(selectedSb?.id)" :size="11" class="animate-spin" />
                        {{ selectedSb.video_prompt ? t('episode.sb.regenPrompt') : t('episode.sb.aiGenerate') }}
                      </button>
                    </div>
                    <PromptSectionEditor
                      :model-value="selectedSb.video_prompt || ''"
                      :options="mentionOptions"
                      :duration="Number(selectedSb.duration) || 10"
                      @commit="v => updateSbVideoPrompt(selectedSb, v)"
                      @duration="v => updateSbDuration(selectedSb, v)"
                    />
                    <p class="voice-reference-hint">{{ t('characterVoice.referenceHint') }}</p>
                    <div class="video-final-prompt">
                      <div class="video-inspector-prompt-head">
                        <span class="video-inspector-label">{{ t('episode.sb.finalPromptSection') }}</span>
                        <span class="tag tag-success">{{ t('episode.sb.formalPromptApproved') }}</span>
                        <span v-if="selectedSb?.video_prompt_revision" class="tag mono">
                          {{ t('episode.sb.formalPromptRevision', { n: selectedSb.video_prompt_revision }) }}
                        </span>
                      </div>
                      <div class="video-formal-prompt-text" data-formal-video-prompt readonly>
                        {{ selectedSb.video_prompt || t('episode.sb.formalPromptPending') }}
                      </div>
                      <p v-if="selectedSb?.video_prompt_hash" class="voice-reference-hint mono">
                        {{ t('episode.sb.formalPromptHash', { hash: selectedSb.video_prompt_hash }) }}
                      </p>
                      <p v-if="requestReferenceSequence.length" class="voice-reference-hint" data-request-refs>
                        {{ t('episode.sb.requestRefs') }}：
                        <span v-for="item in requestReferenceSequence" :key="item.index">
                          @图片{{ item.index }} {{ item.name }}<span v-if="item.index < requestReferenceSequence.length">｜</span>
                        </span>
                      </p>
                    </div>
                  </section>
              </div>
              </div>

              <aside class="video-task-inspector">
            <div v-if="!isComfyVideoMode" class="video-preview-pane" data-tablet-pane="preview" :role="isCompact ? 'tabpanel' : undefined" :aria-labelledby="isCompact ? 'video-tab-preview' : undefined" :id="isCompact ? 'video-panel-preview' : undefined" v-show="!isCompact || tabletPane === 'preview'">
            <aside v-if="!isComfyVideoMode" class="video-task-player">
              <div class="video-player-head">
                <div class="video-player-head-info">
                  <div class="video-player-title">{{ t('episode.vid.playerTitle', { n: String(selectedVideoTaskNumber).padStart(2, '0') }) }}</div>
                  <span :class="['video-task-status', 'is-' + videoTaskState(selectedSb)]">
                    <span :class="['dot', videoTaskState(selectedSb) === 'done' && 'ok', videoTaskState(selectedSb) === 'pending' && 'pending']" />
                    {{ videoTaskStatusLabel(selectedSb) }}
                  </span>
                  <span v-if="selectedSb.duration" class="video-player-sub">{{ selectedSb.duration }}s</span>
                </div>
                <button
                  v-if="canExtractLastFrame"
                  class="btn btn-sm"
                  :disabled="frameAssetExtracting"
                  :title="t('episode.frameAssets.extractTitle')"
                  @click="extractShotLastFrame(selectedSb)"
                >
                  <Loader2 v-if="frameAssetExtracting" :size="11" class="animate-spin" />
                  {{ frameAssetExtracting ? t('episode.frameAssets.extracting') : t('episode.frameAssets.extract') }}
                </button>
                <button
                  v-if="previewVideoUrl && !playerIsRemote"
                  class="btn btn-sm btn-primary"
                  @click="setAsMainVideo"
                >
                  {{ t('episode.vid.setMain') }}
                </button>
                <a
                  v-if="playerVideoUrl"
                  :href="playerVideoUrl"
                  :target="playerIsRemote ? '_blank' : undefined"
                  rel="noopener noreferrer"
                  download
                  class="btn btn-sm"
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  {{ t('common.download') }}
                </a>
              </div>
              <div class="video-player-stage">
                <video
                  v-if="playerVideoUrl"
                  ref="videoPlayerEl"
                  :key="playerVideoUrl"
                  :src="playerVideoUrl"
                  :poster="playerIsRemote ? undefined : posterOf(playerVideoUrl) || undefined"
                  @error="playerLoadFailed = true"
                  controls
                  preload="metadata"
                  playsinline
                  webkit-playsinline
                  class="video-player-video"
                />
                <div v-else class="video-player-empty">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                  <div class="video-player-empty-copy">
                    <div class="video-player-empty-title">{{ videoAwaitingDelivery(selectedSb) ? t('episode.recovery.awaitingDelivery') : videoTaskState(selectedSb) === 'pending' ? t('episode.vid.emptyGenerating') : t('episode.vid.emptyNoVideo') }}</div>
                    <div class="video-player-empty-desc">{{ videoAwaitingDelivery(selectedSb) || canRecoverVideo(selectedSb?.id) ? t('episode.recovery.restoreHint') : videoTaskState(selectedSb) === 'pending' ? t('episode.vid.emptyGeneratingDesc') : t('episode.vid.emptyNoVideoDesc') }}</div>
                  </div>
                  <button
                    v-if="videoTaskState(selectedSb) !== 'pending'"
                    class="btn btn-primary btn-sm video-player-empty-action"
                    :aria-disabled="remoteReadonly || !workflowActionEnabled('storyboard', 'storyboard.videos')"
                    :title="remoteReadonly ? t('remote.readonly.notice') : workflowActionReason('storyboard', 'storyboard.videos')"
                    @click="clickGenVid(selectedSb)"
                  >
                    {{ videoTaskActionLabel(selectedSb) }}
                  </button>
                </div>
              </div>
              <SliceMergeStatus :tasks="[...sbVideoHistory, ...genTasks.filter(task => task.storyboard_id === selectedSb.id)]" :media-path="previewVideoUrl || getVideoUrl(selectedSb)" :remote="playerIsRemote" />
              <div v-if="playerIsRemote" class="video-remote-source">
                <span>{{ t('episode.recovery.remotePreview') }}</span>
                <a :href="playerVideoUrl" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">{{ playerVideoUrl }}</a>
                <span v-if="playerLoadFailed">{{ t('episode.recovery.remoteUnavailable') }}</span>
                <button v-if="!previewVideoUrl && canRecoverVideo(selectedSb?.id)" class="btn btn-sm" @click="recoverVideo(selectedSb)">{{ t('episode.recovery.restoreDownload') }}</button>
              </div>
            </aside>

            <div v-if="!isComfyVideoMode && sbVideoHistory.length" class="video-player-history">
              <div class="video-player-history-head">
                <span>{{ t('episode.vid.history') }}</span>
                <span class="video-player-history-count">{{ sbVideoHistory.length }}</span>
              </div>
              <div class="video-player-history-list">
                <div
                  v-for="h in sbVideoHistory"
                  :key="h.id"
                  :class="['video-history-item', { current: isCurrentVideo(h), viewing: !!previewVideoUrl && previewVideoUrl === taskVideoPath(h) }]"
                  role="button"
                  tabindex="0"
                  @click="previewHistoryVideo(h)"
                  @keydown.enter.prevent="previewHistoryVideo(h)"
                >
                  <video :src="videoSourceUrl(taskVideoPath(h))" :poster="posterOf(videoSourceUrl(taskVideoPath(h))) || undefined" preload="none" muted playsinline webkit-playsinline tabindex="-1" />
                  <span class="video-history-time">{{ formatHistoryTime(taskCreatedAt(h)) }}</span>
                  <span v-if="isCurrentVideo(h)" class="video-history-badge">{{ t('episode.vid.current') }}</span>
                  <button v-else type="button" class="video-history-del" :title="t('episode.vid.deleteRecord')" @click.stop="removeHistoryVideo(h)">×</button>
                </div>
              </div>
            </div>
            </div>
                <div v-if="!isComfyVideoMode" class="video-inspector-body" v-show="!isCompact || tabletPane === 'edit'">
                  <section class="video-inspector-section">
                    <div class="video-inspector-prompt-head">
                      <span class="video-inspector-label">{{ t('episode.inspector.boundRefs') }}</span>
                      <span class="tag mono">{{ boundRefAssets.length }}</span>
                    </div>
                    <div v-if="boundRefAssets.length" class="video-bound-refs">
                      <button
                        v-for="asset in boundRefAssets"
                        :key="asset.key"
                        type="button"
                        class="video-bound-ref"
                        :disabled="!asset.ready"
                        :title="`${asset.name} · ${asset.typeLabel}`"
                        @click="asset.ready && openImageViewer(assetImageSrc({ imageUrl: asset.imageUrl }), `${asset.name} ${asset.typeLabel}`)"
                      >
                        <img v-if="asset.ready" :src="thumbOf(assetImageSrc({ imageUrl: asset.imageUrl }))" :alt="asset.name" loading="lazy" @error="thumbFallback($event, assetImageSrc({ imageUrl: asset.imageUrl }))" />
                        <span v-else class="video-bound-ref-empty">{{ asset.kind === 'scene' ? t('episode.ref.shortScene') : asset.kind === 'prop' ? t('episode.ref.shortProp') : t('episode.ref.shortChar') }}</span>
                        <small>{{ asset.name }}</small>
                      </button>
                    </div>
                    <div v-else class="video-bound-refs-empty">{{ t('episode.inspector.noBoundRefs') }}</div>
                  </section>
                    <OpeningFramePanel
                      :storyboard="selectedSb"
                      :previous-storyboard="previousStoryboardForSelected"
                      :previous-shot-frame-ref="previousShotFrameRef"
                      :current-shot-first-frame="currentShotFirstFrame"
                      :frame-assets="episodeFrameAssets"
                      :generating="firstFrameGenerating"
                      :busy-id="frameAssetBusyId"
                      :video-source-url="videoSourceUrl"
                      :frame-asset-source="frameAssetSource"
                      :frame-asset-shot-number="frameAssetShotNumber"
                      :is-current-shot-asset="isCurrentShotAsset"
                      @clear="clearShotFirstFrame"
                      @adopted="applyCrewFirstFrameAdoption"
                      @generate="generateSelectedShotFirstFrame"
                      @register="registerGeneratedShotFrame"
                      @view-image="openImageViewer"
                      @set-first-frame="setShotFirstFrame"
                      @remove="removeFrameAsset"
                    />
                  <section class="video-inspector-section visual-check-section">
                    <div class="video-inspector-prompt-head">
                      <span class="video-inspector-label">{{ t('episode.visualCheck.title') }}</span>
                      <span class="tag mono">{{ t('episode.visualCheck.hintTag') }}</span>
                    </div>
                    <p class="voice-reference-hint">{{ t('episode.visualCheck.hint') }}</p>
                    <div class="visual-check-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        :disabled="preflightBusy || !selectedSb || !selectedSb.video_prompt"
                        :title="!selectedSb.video_prompt ? t('episode.visualCheck.needPrompt') : undefined"
                        @click="runShotPreflight(selectedSb)"
                      >
                        <Loader2 v-if="preflightBusy" :size="11" class="animate-spin" />
                        {{ preflightBusy ? t('episode.visualCheck.runningPreflight') : t('episode.visualCheck.runPreflight') }}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm"
                        :disabled="acceptanceBusy || !selectedSb || !(selectedSb.video_url || selectedSb.videoUrl)"
                        :title="!(selectedSb.video_url || selectedSb.videoUrl) ? t('episode.visualCheck.needVideo') : undefined"
                        @click="runShotAcceptance(selectedSb)"
                      >
                        <Loader2 v-if="acceptanceBusy" :size="11" class="animate-spin" />
                        {{ acceptanceBusy ? t('episode.visualCheck.runningAcceptance') : t('episode.visualCheck.runAcceptance') }}
                      </button>
                    </div>
                    <div class="visual-check-report">
                      <div class="visual-check-row">
                        <span class="visual-check-name">{{ t('episode.visualCheck.preflightResult') }}</span>
                        <span v-if="preflightStale" class="tag tag-warning">{{ t('episode.visualCheck.stale') }}</span>
                        <span v-if="preflightReport" :class="['tag', 'visual-verdict', 'is-' + preflightReport.verdict]">{{ visualVerdictLabel(preflightReport.verdict) }}</span>
                        <span v-else class="dim">{{ t('episode.visualCheck.notRun') }}</span>
                      </div>
                      <ul v-if="preflightReport && preflightReport.checks.length" class="visual-check-checks">
                        <li v-for="item in preflightReport.checks" :key="item.key">
                          <span>{{ item.label }}</span>
                          <span :class="['visual-check-state', 'is-' + item.verdict]">{{ visualVerdictLabel(item.verdict) }}</span>
                        </li>
                      </ul>
                      <ul v-if="preflightReport && preflightReport.issues.length" class="visual-check-issues">
                        <li v-for="(issue, index) in preflightReport.issues" :key="index">
                          <span>{{ issue.message }}</span>
                          <small v-if="issue.suggestion">{{ issue.suggestion }}</small>
                        </li>
                      </ul>
                      <div v-else-if="preflightReport" class="visual-check-ok">{{ t('episode.visualCheck.noIssues') }}</div>

                      <div class="visual-check-row">
                        <span class="visual-check-name">{{ t('episode.visualCheck.acceptanceResult') }}</span>
                        <span v-if="acceptanceStale" class="tag tag-warning">{{ t('episode.visualCheck.stale') }}</span>
                        <span v-if="acceptanceReport" :class="['tag', 'visual-verdict', 'is-' + acceptanceReport.verdict]">{{ visualVerdictLabel(acceptanceReport.verdict) }}</span>
                        <span v-else class="dim">{{ t('episode.visualCheck.notRun') }}</span>
                      </div>
                      <div v-if="acceptanceRetryItems.length" class="visual-check-retry">
                        <span class="visual-check-retry-text">{{ t('episode.visualCheck.retryHint', { items: acceptanceRetryItems.join('、') }) }}</span>
                        <button type="button" class="btn btn-sm" :disabled="acceptanceBusy || !selectedSb" @click="retryAcceptanceVideo">
                          {{ t('episode.visualCheck.retryNow') }}
                        </button>
                      </div>
                      <ul v-if="acceptanceReport && acceptanceReport.checks.length" class="visual-check-checks">
                        <li v-for="item in acceptanceReport.checks" :key="item.key">
                          <span>{{ item.label }}</span>
                          <span :class="['visual-check-state', 'is-' + item.verdict]">{{ visualVerdictLabel(item.verdict) }}</span>
                        </li>
                      </ul>
                      <ul v-if="acceptanceReport && acceptanceReport.issues.length" class="visual-check-issues">
                        <li v-for="(issue, index) in acceptanceReport.issues" :key="index">
                          <span>{{ issue.message }}</span>
                          <small v-if="issue.suggestion">{{ issue.suggestion }}</small>
                        </li>
                      </ul>
                      <div v-if="acceptanceReport && acceptanceReport.evidence.length" class="visual-check-frames">
                        <button
                          v-for="(frame, index) in acceptanceReport.evidence"
                          :key="index"
                          type="button"
                          class="visual-check-frame"
                          :title="frame.label"
                          @click="openImageViewer(videoSourceUrl(frame.path), frame.label)"
                        >
                          <img :src="videoSourceUrl(frame.path)" :alt="frame.label" loading="lazy" />
                        </button>
                      </div>
                      <AcceptanceAudioReview v-if="acceptanceReport?.audio?.cues?.length" :cues="acceptanceReport.audio.cues" :summary="acceptanceReport.audio.summary" :audio-cue-action="audioCueAction" :review-audio-cue="reviewAudioCue" />
                    </div>
                  </section>
                </div>

                <div v-if="!isComfyVideoMode" class="video-inspector-footer" v-show="!isCompact || tabletPane === 'edit'">
                  <section class="video-inspector-section video-params-card">
                    <div class="video-param-row">
                      <span class="video-param-name">{{ t('episode.inspector.duration') }}</span>
                      <span class="video-param-control">
                        <span class="video-param-value">{{ Number(selectedSb.duration) || 10 }}s</span>
                        <span class="video-param-unit">{{ t('episode.inspector.durationUnit', { max: videoDurationMax }) }}</span>
                      </span>
                    </div>
                    <div class="video-param-hint">{{ t('episode.inspector.durationAutoHint') }}</div>
                    <div v-if="videoDurationOverLimit" class="video-param-hint video-param-warn">
                      {{ t('episode.inspector.durationLimitWarning', { max: videoDurationMax, dur: effectiveVideoDuration }) }}
                    </div>
                  </section>
                  <div class="video-inspector-effective">
                    {{ t('episode.inspector.effective', { model: effectiveVideoModelLabel || t('episode.vid.defaultModel'), res: episodeResolutionShort, dur: effectiveVideoDuration }) }}
                  </div>
                  <button
                    class="btn btn-primary video-inspector-action"
                    :aria-disabled="videoTaskState(selectedSb) === 'pending' || remoteReadonly || !workflowActionEnabled('storyboard', 'storyboard.videos')"
                    :title="remoteReadonly ? t('remote.readonly.notice') : workflowActionReason('storyboard', 'storyboard.videos')"
                    @click="clickGenVid(selectedSb)"
                  >
                    {{ videoTaskActionLabel(selectedSb) }}
                  </button>
                  <p v-if="selectedSb && videoFailMessage(selectedSb.id)" class="video-gen-error">
                    {{ videoFailMessage(selectedSb.id) }}
                  </p>
                </div>

              </aside>
              <div v-show="isCompact && tabletPane === 'edit' && !isComfyVideoMode" class="video-tablet-actions">
                <button type="button" class="btn btn-primary" :aria-disabled="!selectedSb || videoTaskState(selectedSb) === 'pending' || !workflowActionEnabled('storyboard', 'storyboard.videos')" :title="workflowActionReason('storyboard', 'storyboard.videos')" @click="clickGenVid(selectedSb)">
                  {{ videoTaskActionLabel(selectedSb) }}
                </button>
                <button type="button" class="btn" :aria-disabled="!sbs.length || !workflowActionEnabled('storyboard', 'storyboard.videos')" :title="workflowActionReason('storyboard', 'storyboard.videos')" @click="clickBatchVideos()">
                  {{ t('episode.vid.batchVideos') }}
                </button>
              </div>
              </div>
              <div
                class="video-col-divider is-left"
                role="separator"
                aria-orientation="vertical"
                @pointerdown="startVideoColDrag('left', $event)"
                @dblclick="resetVideoCol('left')"
              ></div>
              <div
                v-if="!isComfyVideoMode"
                class="video-col-divider is-right"
                role="separator"
                aria-orientation="vertical"
                @pointerdown="startVideoColDrag('right', $event)"
                @dblclick="resetVideoCol('right')"
              ></div>
            </div>
          </div>

          <!-- Production Navigator -->
      </div>

      <!-- ===== DUBBING PANEL ===== -->
      <div v-else-if="panel === 'storyboard' && prodTab === 'dubbing'" class="content-panel">
        <div class="storyboard-internal-nav" role="tablist" :aria-label="t('episode.workflowState.nodes.storyboard')">
          <button
            v-for="tab in storyboardTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="prodTab === tab.id"
            :class="['storyboard-internal-tab', { active: prodTab === tab.id }]"
            @click="goStoryboardTab(tab.id)"
          >
            <component :is="tab.icon" :size="12" />
            {{ tab.label }}
          </button>
        </div>
        <DubbingStage
          :episode-id="episode?.id || null"
          :drama-id="dramaId"
          :step="dubStep"
          :episode-number="episode?.episode_number || episodeNumber"
          :drama-aspect="dramaAspectRatio"
          :workflow-node="workflowState?.nodes?.storyboard || null"
          :workflow-loading="workflowStateLoading"
          :workflow-error="workflowStateError"
          @update:step="dubStep = $event"
          @open-preview="dubOpen = true"
          @open-settings="goDubbingSettings"
          @go-stage="goMainStage"
          @summary="onDubSummary"
          @workflow-changed="loadWorkflowState"
        />
      </div>

      <!-- ===== EXPORT PANEL ===== -->
      <div v-else-if="panel === 'storyboard' && prodTab === 'export'" class="content-panel">
        <div class="storyboard-internal-nav storyboard-internal-nav-top" role="tablist" :aria-label="t('episode.workflowState.nodes.storyboard')">
          <button
            v-for="tab in storyboardTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="prodTab === tab.id"
            :class="['storyboard-internal-tab', { active: prodTab === tab.id }]"
            @click="goStoryboardTab(tab.id)"
          >
            <component :is="tab.icon" :size="12" />
            {{ tab.label }}
          </button>
        </div>
        <div v-if="!sbs.length" class="step-empty" style="flex:1">
          <div class="empty-visual">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </div>
          <div class="empty-title">{{ t('episode.prod.notReady') }}</div>
          <div class="empty-desc">{{ t('episode.export.notReadyDesc') }}</div>
          <button class="btn btn-primary" @click="panel = 'script'">{{ t('episode.export.gotoScript') }}</button>
        </div>
        <div v-else class="export-split">
          <div class="export-main">
            <CrewWorkflowStatus :episode-id="Number(epId)" />
            <ExportStage
              :key="`export-${epId}`"
              :episode-id="episode?.id || null"
              :drama-id="dramaId"
              :workflow-node="workflowState?.nodes?.storyboard || null"
              :workflow-loading="workflowStateLoading"
              :workflow-error="workflowStateError"
              @go-stage="goExportCheck"
              @changed="loadExportMerges"
              @workflow-changed="loadWorkflowState"
            />
            <!-- 上方:成片列表 -->
            <div class="export-section">
              <div class="export-section-head">
                <span class="export-section-title">{{ t('episode.export.filmList') }}</span>
                <span class="dim" style="font-size:11px">{{ t('episode.export.countN', { n: exportMerges.length }) }}</span>
                <span
                  :class="['tag ml-auto', deliveryConfirmed ? 'tag-success' : 'v3-warning']"
                  role="status"
                >
                  {{ deliveryConfirmed
                    ? t('episode.export.userConfirmed')
                    : currentDeliveryFilmId
                      ? t('episode.export.pendingUserConfirm')
                      : t('episode.export.nothingToConfirm') }}
                </span>
                <button class="btn btn-sm" @click="loadExportMerges">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                  {{ t('common.refresh') }}
                </button>
              </div>
              <div v-if="exportMerges.length" class="export-merge-strip">
                <div
                  v-for="m in exportMerges"
                  :key="m.id"
                  :class="['merge-card', m.status === 'completed' && m.merged_url && 'playable']"
                  :role="m.status === 'completed' && m.merged_url ? 'button' : undefined"
                  :tabindex="m.status === 'completed' && m.merged_url ? 0 : undefined"
                  @click="m.status === 'completed' && m.merged_url && openActiveMerge(m)"
                  @keydown.enter.prevent="m.status === 'completed' && m.merged_url && openActiveMerge(m)"
                >
                  <div class="merge-card-thumb">
                    <video
                      v-if="m.status === 'completed' && m.merged_url"
                      :src="'/' + m.merged_url"
                      :poster="posterOf('/' + m.merged_url) || undefined"
                      preload="none"
                      muted
                      playsinline
                      webkit-playsinline
                      tabindex="-1"
                    />
                    <div v-else :class="['merge-card-pending', m.status === 'failed' && 'is-failed']" :title="m.status === 'failed' ? m.error_msg : null">
                      {{ m.status === 'failed' ? mapError(m.error_msg, { fallback: 'episode.export.mergeFailed' }) : t('episode.export.merging') }}
                    </div>
                    <span v-if="m.status === 'completed' && m.merged_url" class="merge-card-play">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                    </span>
                  </div>
                  <div class="merge-card-title" :title="m.title || t('episode.export.untitled')">{{ m.title || t('episode.export.untitled') }}</div>
                  <div class="merge-card-meta">
                    <span class="mono">{{ formatHistoryTime(m.created_at) }}</span>
                    <span v-if="m.duration">· {{ m.duration }}s</span>
                  </div>
                  <div class="merge-card-actions">
                    <a
                      v-if="m.status === 'completed' && m.merged_url"
                      :href="'/' + m.merged_url"
                      :download="mergeDownloadName(m)"
                      class="btn btn-sm"
                      @click.stop
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                      {{ t('common.download') }}
                    </a>
                    <button
                      v-if="isTablet && m.status === 'completed' && m.merged_url"
                      class="btn btn-sm"
                      @click.stop="shareMergeFilm(m)"
                    >
                      <Share2 :size="11" />
                      {{ t('tablet.share.label') }}
                    </button>
                    <button
                      v-if="m.status === 'completed' && m.merged_url"
                      class="btn btn-sm"
                      :title="t('films.setCurrent')"
                      @click.stop="setFilmCurrent(m.id)"
                    >{{ t('films.setCurrent') }}</button>
                    <button
                      v-if="m.status === 'completed' && m.merged_url"
                      class="btn btn-sm"
                      :title="t('films.openMix')"
                      @click.stop="openFilmInMix(m.id)"
                    >{{ t('films.openMix') }}</button>
                    <button
                      v-if="m.status === 'completed' && m.merged_url"
                      class="btn btn-sm"
                      :title="t('films.openEdit')"
                      @click.stop="openFilmInEdit(m.id)"
                    >{{ t('films.openEdit') }}</button>
                    <button
                      class="btn btn-sm btn-ghost merge-card-del"
                      :title="t('episode.export.delete')"
                      @click.stop="deleteMerge(m)"
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                    </button>
                  </div>
                </div>
              </div>
              <div v-else class="export-merge-empty">{{ t('episode.export.empty') }}</div>
            </div>

            <DeliveryReview
              :episode-id="Number(epId)"
              @changed="refreshDeliveryState"
            />

            <!-- 平板:合并状态常驻(无百分比,不依赖 toast) -->
            <div
              v-if="isTablet && mergeData && mergeData.status !== 'completed'"
              :class="['merge-status-card', mergeData.status === 'failed' && 'is-failed']"
              role="status"
            >
              <div class="merge-status-head">
                <AlertCircle v-if="mergeData.status === 'failed'" :size="13" />
                <Loader2 v-else :size="13" class="animate-spin" />
                <span class="merge-status-title">
                  {{ mergeData.status === 'failed' ? t('episode.export.mergeFailed') : t('episode.export.merging') }}
                </span>
                <span v-if="mergeData.title" class="merge-status-name truncate">{{ mergeData.title }}</span>
              </div>
              <div v-if="mergeData.status !== 'failed'" class="merge-status-bar" aria-hidden="true"><span /></div>
              <p v-else-if="mergeData.error_msg || mergeData.errorMsg" class="merge-status-error">{{ mergeData.error_msg || mergeData.errorMsg }}</p>
            </div>

            <!-- 下方:镜头素材(可勾选) -->
            <div class="export-section export-section-grow">
              <div class="export-section-head">
                <span class="export-section-title">{{ t('episode.export.shotAssets') }}</span>
                <span class="dim" style="font-size:11px">{{ t('episode.export.shotStat', { done: shotVidCount, total: sbs.length, selected: exportSelectedReadyIds.length }) }}</span>
                <div v-if="exportSelectedReadyIds.length >= 2" :class="['ai-transition-chip', { busy: transitionBusy, unsupported: !transitionSupported }]">
                  <span class="ai-transition-chip-label">
                    {{ t('episode.export.aiTransition.summary', { ready: transitionSummary.ready, total: transitionSummary.total }) }}
                  </span>
                  <span v-if="transitionBusy" class="ai-transition-chip-state">
                    <Loader2 :size="10" class="animate-spin" />
                    {{ t('episode.export.aiTransition.status.processing') }}
                  </span>
                  <button
                    class="btn btn-sm"
                    :disabled="!transitionSupported || transitionPreparing || transitionBusy"
                    :title="transitionSupported ? null : t('episode.export.aiTransition.unsupported')"
                    @click="generateMissingTransitions"
                  >
                    <Loader2 v-if="transitionPreparing" :size="11" class="animate-spin" />
                    {{ transitionPreparing ? t('episode.export.aiTransition.preparing') : t('episode.export.aiTransition.generate') }}
                  </button>
                </div>
                <div class="ml-auto flex gap-1 export-head-actions">
                  <button class="btn btn-sm" :disabled="!exportReadyIds.length" @click="toggleSelectAllExport">
                    {{ exportSelectedReadyIds.length === exportReadyIds.length && exportReadyIds.length ? t('episode.export.clearSelection') : t('episode.export.selectAllReady') }}
                  </button>
                  <button
                    class="btn btn-sm btn-primary"
                    :disabled="!exportSelectedReadyIds.length"
                    @click="openMergeDialog"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                    {{ t('episode.export.mergeSelected', { n: exportSelectedReadyIds.length }) }}
                  </button>
                </div>
              </div>
              <div class="export-grid">
                <div
                  v-for="(sb, i) in sbs"
                  :key="sb.id"
                  :class="['exp-card', { selected: isExportSelected(sb.id), playable: hasVid(sb) }]"
                  :role="hasVid(sb) ? 'button' : undefined"
                  :tabindex="hasVid(sb) ? 0 : undefined"
                  @click="toggleExportSelect(sb)"
                  @keydown.enter.prevent="toggleExportSelect(sb)"
                >
                  <div class="exp-thumb">
                    <video
                      v-if="hasVid(sb)"
                      :src="'/' + getVideoUrl(sb)"
                      :poster="posterOf('/' + getVideoUrl(sb)) || undefined"
                      preload="none"
                      muted
                      playsinline
                      webkit-playsinline
                      tabindex="-1"
                    />
                    <div v-else class="exp-thumb-empty">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                    </div>
                    <span class="exp-thumb-index">#{{ String(i+1).padStart(2,'0') }}</span>
                    <span v-if="sb.duration" class="exp-thumb-duration">{{ sb.duration }}s</span>
                    <span
                      v-if="hasVid(sb)"
                      class="exp-play"
                      :title="t('episode.export.previewShot')"
                      @click.stop="openPreviewShot(sb)"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                    </span>
                    <span v-if="hasVid(sb)" :class="['exp-check', isExportSelected(sb.id) && 'on']">
                      <svg v-if="isExportSelected(sb.id)" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                    </span>
                  </div>
                  <div class="exp-row-line">
                    <span v-if="storyboardTransitionKind(sb)" class="exp-transition-tag">{{ t(`episode.audit.transition.kind.${storyboardTransitionKind(sb)}`) }}</span>
                    <span class="truncate" style="flex:1;font-size:11px">{{ sb.description || sb.title || '—' }}</span>
                    <span :class="['dot', hasVid(sb) && 'ok']" />
                  </div>
                </div>
              </div>
            </div>

            <!-- 镜头素材下方:已生成的过渡镜头 -->
            <div class="export-section">
              <div class="export-section-head">
                <span class="export-section-title">{{ t('episode.export.aiTransition.cardsTitle') }}</span>
                <span class="dim" style="font-size:11px">{{ t('episode.export.aiTransition.cardsStat', { n: transitionCards.length }) }}</span>
                <button class="btn btn-sm ml-auto" @click="openTransitionCreate()">
                  <Plus :size="11" />
                  {{ t('episode.export.aiTransition.addCustom') }}
                </button>
                <span v-if="transitionCards.length" class="dim" style="font-size:11px">{{ t('episode.export.aiTransition.cardHint') }}</span>
              </div>
              <div v-if="transitionCards.length" class="ai-transition-cards">
                <button
                  v-for="b in transitionCards"
                  :key="b.id"
                  type="button"
                  class="ai-transition-card"
                  @click="openTransitionDetail(b)"
                >
                  <div class="ai-transition-card-thumb">
                    <img
                      v-if="b.first_frame_upload_url || b.first_frame_url"
                      :src="'/' + (b.first_frame_upload_url || b.first_frame_url)"
                      :alt="transitionPairLabel(b)"
                      loading="lazy"
                    />
                    <div v-else class="ai-transition-card-empty">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                    </div>
                    <span :class="['ai-transition-status', transitionStatusClass(b)]">{{ transitionStatusLabel(b) }}</span>
                    <span class="ai-transition-kind">{{ transitionKindLabel(b) }}</span>
                    <span v-if="b.degraded" class="ai-transition-degraded">{{ t('episode.export.aiTransition.degraded') }}</span>
                    <span v-if="b.status === 'completed' && !b.stale && b.video_url" class="ai-transition-card-play">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 3 20 12 6 21 6 3"/></svg>
                    </span>
                  </div>
                  <div class="ai-transition-card-line">
                    <span class="truncate">{{ transitionPairLabel(b) }}</span>
                    <span v-if="transitionDurationLabel(b)" class="dim">{{ transitionDurationLabel(b) }}</span>
                  </div>
                </button>
              </div>
              <div v-else class="export-merge-empty">{{ t('episode.export.aiTransition.cardsEmpty') }}</div>
            </div>

            <!-- 平板:底部粘性操作栏(1180 内可见,替代头部操作) -->
            <div v-if="isTablet" class="export-sticky-bar">
              <button class="btn btn-sm" :disabled="!exportReadyIds.length" @click="toggleSelectAllExport">
                {{ exportSelectedReadyIds.length === exportReadyIds.length && exportReadyIds.length ? t('episode.export.clearSelection') : t('episode.export.selectAllReady') }}
              </button>
              <button class="btn btn-sm" :disabled="!exportReadyIds.length" @click="invertExportSelection">
                {{ t('episode.export.invertSelection') }}
              </button>
              <button
                class="btn btn-sm btn-primary"
                :disabled="!exportSelectedReadyIds.length"
                @click="openMergeDialog"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                {{ t('episode.export.mergeSelected', { n: exportSelectedReadyIds.length }) }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- ===== 弹层组件（计划点7）：模板与样式下沉至 components/episode/，开态与状态仍由页面持有（v-model:open / props 桥接） ===== -->
      <TaskCenterDrawer
        :open="taskDrawer"
        @update:open="closeTaskDrawer"
        v-model:tab="taskCenterTab"
        :task-center-rows="taskCenterRows"
        :task-center-tabs="taskCenterTabs"
        :task-center-active-count="taskCenterActiveCount"
        :task-center-done-count="taskCenterDoneCount"
        :task-center-failed-count="taskCenterFailedCount"
        :visible-task-center-rows="visibleTaskCenterRows"
        :gen-task-clearable-count="genTaskClearableCount"
        :clear-tasks="clearTasks"
        :load-gen-tasks="loadGenTasks"
        :gen-task-preview-src="genTaskPreviewSrc"
        :gen-task-duration="genTaskDuration"
        :gen-task-kind-label="genTaskKindLabel"
        :video-moderation-hint="videoModerationHint"
        :recover-task="recoverTask"
        :copy-task-diagnostics="copyTaskDiagnostics"
        :open-image-viewer="openImageViewer"
      />
      <SoundPlanDrawer
        :open="soundPlanPanel.open"
        @update:open="closeSoundPlan"
        :sound-plan-panel="soundPlanPanel"
        :sound-plan-busy="soundPlanBusy"
        :sound-plan-missing-cues="soundPlanMissingCues"
        :sound-plan-units="soundPlanUnits"
        :sound-tracks="soundTracks"
        :sound-plan-done-count="soundPlanDoneCount"
        :sound-plan-total-count="soundPlanTotalCount"
        :sound-plan-attaching-cue-id="soundPlanAttachingCueId"
        :sound-preview-cue-id="soundPreviewCueId"
        :sound-prompt-drafts="soundPromptDrafts"
        :generate-all-sound-cues="generateAllSoundCues"
        :cancel-sound-plan-generation="cancelSoundPlanGeneration"
        :generate-sound-cue="generateSoundCue"
        :toggle-sound-cue-preview="toggleSoundCuePreview"
        :download-sound-cue="downloadSoundCue"
        :attach-sound-cue-to-mix="attachSoundCueToMix"
        :retire-sound-cue="retireSoundCue"
        :sound-cue-status-label="soundCueStatusLabel"
        :format-sound-cue-time="formatSoundCueTime"
        :sound-time-source-label="soundTimeSourceLabel"
      />
      <AssetDetailOverlay
        :open="assetDetail.open && !!assetDetailItem"
        @update:open="closeAssetDetail"
        :asset-detail="assetDetail"
        :asset-detail-item="assetDetailItem"
        :asset-detail-refs="assetDetailRefs"
        :asset-detail-draft="assetDetailDraft"
        :asset-prompt-draft="assetPromptDraft"
        :asset-final-prompt="assetFinalPrompt"
        :max-asset-refs="MAX_ASSET_REFS"
        :saving-asset-detail="savingAssetDetail"
        :remote-readonly="remoteReadonly"
        :drama-id="dramaId"
        :ep-id="epId"
        :asset-type-label="assetTypeLabel"
        :asset-detail-title="assetDetailTitle"
        :asset-detail-image-title="assetDetailImageTitle"
        :asset-image-src="assetImageSrc"
        :asset-ref-src="assetRefSrc"
        :open-image-viewer="openImageViewer"
        :remove-asset-reference="removeAssetReference"
        :add-asset-references="addAssetReferences"
        :is-uploading-asset-ref="isUploadingAssetRef"
        :is-uploading-asset="isUploadingAsset"
        :is-generating-prompt="isGeneratingPrompt"
        :is-asset-image-pending="isAssetImagePending"
        :gen-asset-final-prompt="genAssetFinalPrompt"
        :copy-asset-final-prompt="copyAssetFinalPrompt"
        :on-asset-prompt-input="onAssetPromptInput"
        :ask-delete-asset="askDeleteAsset"
        :upload-asset-image="uploadAssetImage"
        :is-pending-char-image="isPendingCharImage"
        :gen-char-img="genCharImg"
        :is-pending-scene-image="isPendingSceneImage"
        :gen-scene-img="genSceneImg"
        :is-pending-prop-image="isPendingPropImage"
        :gen-prop-img="genPropImg"
        :save-asset-detail="saveAssetDetail"
        :update-character-voice="updateCharacterVoice"
      />
      <ImageViewerOverlay
        :open="imageViewer.open && !!imageViewer.src"
        @update:open="closeImageViewer"
        :image-viewer="imageViewer"
      />
      <ShotPreviewOverlay
        :open="!!previewShot"
        @update:open="closePreviewShot"
        :preview-shot="previewShot"
        :is-tablet="isTablet"
        :show-review-landscape-hint="showReviewLandscapeHint"
        :get-video-url="getVideoUrl"
        :shot-number-of="shotNumberOf"
        :share-preview-shot="sharePreviewShot"
        :on-review-video-metadata="onReviewVideoMetadata"
      />
      <TransitionCreateDialog
        :open="transitionCreate.open"
        @update:open="closeTransitionCreate"
        :transition-create="transitionCreate"
        :remote-readonly="remoteReadonly"
        :transition-custom-durations="TRANSITION_CUSTOM_DURATIONS"
        :transition-create-kind-options="transitionCreateKindOptions"
        :transition-create-pairs="transitionCreatePairs"
        :transition-create-scenes="transitionCreateScenes"
        :fade-style-options="fadeStyleOptions"
        :transition-create-pair-label="transitionCreatePairLabel"
        :transition-create-submit="transitionCreateSubmit"
      />
      <TransitionDetailDialog
        :open="!!transitionDetailBoundary"
        @update:open="closeTransitionDetail"
        :transition-detail-boundary="transitionDetailBoundary"
        :transition-ref-busy="transitionRefBusy"
        :transition-prompt-busy="transitionPromptBusy"
        :transition-prompt-drafts="transitionPromptDrafts"
        :transition-create-kind-options="transitionCreateKindOptions"
        :remote-readonly="remoteReadonly"
        :transition-kind-label="transitionKindLabel"
        :transition-kind-of="transitionKindOf"
        :transition-pair-label="transitionPairLabel"
        :fade-style-label="fadeStyleLabel"
        :transition-duration-label="transitionDurationLabel"
        :transition-status-label="transitionStatusLabel"
        :transition-status-class="transitionStatusClass"
        :transition-detail-effective-frame-url="transitionDetailEffectiveFrameUrl"
        :transition-uploaded-frame-url="transitionUploadedFrameUrl"
        :transition-reference-allowed="transitionReferenceAllowed"
        :transition-reference-limit="transitionReferenceLimit"
        :transition-reference-urls="transitionReferenceUrls"
        :get-scene-name="getSceneName"
        :switch-transition-kind="switchTransitionKind"
        :edit-transition-custom="editTransitionCustom"
        :reset-transition-slot="resetTransitionSlot"
        :upload-transition-slot-image="uploadTransitionSlotImage"
        :remove-transition-reference="removeTransitionReference"
        :add-transition-references="addTransitionReferences"
        :open-image-viewer="openImageViewer"
        :ask-delete-transition="askDeleteTransition"
        :toggle-transition-prompt="toggleTransitionPrompt"
        :transition-prompt-key="transitionPromptKey"
        :transition-prompt-source-class="transitionPromptSourceClass"
        :transition-prompt-source-label="transitionPromptSourceLabel"
        :transition-prompt-effective-source="transitionPromptEffectiveSource"
        :analyze-transition-item="analyzeTransitionItem"
        :mark-transition-prompt-dirty="markTransitionPromptDirty"
        :save-transition-prompt-item="saveTransitionPromptItem"
        :regenerate-transition-with-prompt="regenerateTransitionWithPrompt"
      />
      <FinalVideoPreviewOverlay
        :open="!!activeMerge"
        @update:open="closeActiveMerge"
        :active-merge="activeMerge"
        :is-tablet="isTablet"
        :show-review-landscape-hint="showReviewLandscapeHint"
        :format-history-time="formatHistoryTime"
        :merge-download-name="mergeDownloadName"
        :share-merge-film="shareMergeFilm"
        :on-review-video-metadata="onReviewVideoMetadata"
      />
      <AssetCreateDialog
        v-model:open="assetCreate.open"
        :asset-create="assetCreate"
        :asset-create-draft="assetCreateDraft"
        :asset-create-type-label="assetCreateTypeLabel"
        :remote-readonly="remoteReadonly"
        :save-asset-create="saveAssetCreate"
      />
      <BatchVideoConfirmDialog
        v-model:open="batchVideoConfirm.open"
        v-model:concurrency="batchVideoConcurrency"
        :batch-video-confirm="batchVideoConfirm"
        :batch-video-total-duration="batchVideoTotalDuration"
        :effective-video-model-label="effectiveVideoModelLabel"
        :episode-resolution-label="episodeResolutionLabel"
        :remote-readonly="remoteReadonly"
        :confirm-batch-videos="confirmBatchVideos"
      />
      <MergeDialog
        :open="mergeDialog.open"
        @update:open="closeMergeDialog"
        :merge-dialog="mergeDialog"
        :merge-dialog-boundaries="mergeDialogBoundaries"
        :merge-dialog-ready-count="mergeDialogReadyCount"
        :merge-dialog-selected-count="mergeDialogSelectedCount"
        :transition-supported="transitionSupported"
        :transition-preparing="transitionPreparing"
        :transition-busy="transitionBusy"
        :remote-readonly="remoteReadonly"
        :transition-prompt-busy="transitionPromptBusy"
        :transition-prompt-drafts="transitionPromptDrafts"
        :transition-prompt-open="transitionPromptOpen"
        :confirm-merge="confirmMerge"
        :is-merge-boundary-selected="isMergeBoundarySelected"
        :toggle-merge-boundary="toggleMergeBoundary"
        :transition-pair-label="transitionPairLabel"
        :transition-status-class="transitionStatusClass"
        :transition-status-label="transitionStatusLabel"
        :transition-ref-count-label="transitionRefCountLabel"
        :transition-duration-label="transitionDurationLabel"
        :toggle-transition-prompt="toggleTransitionPrompt"
        :open-transition-preview="openTransitionPreview"
        :retry-transition-item="retryTransitionItem"
        :skip-transition-item="skipTransitionItem"
        :transition-prompt-key="transitionPromptKey"
        :transition-prompt-source-class="transitionPromptSourceClass"
        :transition-prompt-source-label="transitionPromptSourceLabel"
        :transition-prompt-effective-source="transitionPromptEffectiveSource"
        :analyze-transition-item="analyzeTransitionItem"
        :mark-transition-prompt-dirty="markTransitionPromptDirty"
        :save-transition-prompt-item="saveTransitionPromptItem"
        :regenerate-transition-with-prompt="regenerateTransitionWithPrompt"
        :generate-missing-transitions="generateMissingTransitions"
      />
      <StoryboardPlanPreviewDialog
        :open="planPreview.open"
        @update:open="closePlanPreview"
        :plan-preview="planPreview"
        :plan-view="planPreview.view"
        :plan-document="planDocument"
        :gate-rows="planGateRows"
        :issues="planIssues"
        :director-mappings="planDirectorMappings"
        :slices="planSlices"
        :preview-has-plan="previewHasPlan"
        :remote-readonly="remoteReadonly"
        :p1-function-labels="P1_FUNCTION_LABELS"
        :status-labels="planStatusLabels"
        :export-plan-preview="exportPlanPreview"
      />
      <DirectorPreviewDialog
        :open="directorPreview.open && panel !== 'd0' && panel !== 'd1'"
        @update:open="closeDirectorPreview"
        :director-preview="directorPreview"
        :director-plan="directorPlan"
        :director-gate-blocked="directorGateBlocked"
        :director-key-shots="directorKeyShots"
        :director-scenes="directorScenes"
        :director-sketch-urls="directorSketchUrls"
        :director-character-models="directorCharacterModels"
        :drama-aspect-ratio="dramaAspectRatio"
        :director-sketch-busy="directorSketchBusy"
        :workflow-node="workflowState?.nodes?.[directorPreview.stage === 'production' ? 'd1' : 'd0'] || null"
        :workflow-loading="workflowStateLoading"
        :workflow-error="workflowStateError"
        :rn="rn"
        :remote-readonly="remoteReadonly"
        :switch-director-stage="switchDirectorStage"
        :generate-director-plan="generateDirectorPlan"
        :generate-director-sketches="generateDirectorSketches"
        :refresh-director-sketches="refreshDirectorSketches"
        :sketch-src="sketchSrc"
        :repair-director-plan-u-i="repairDirectorPlanUI"
        :seed-legacy-director-draft="seedLegacyDirectorDraft"
        :derive-scene-beats="deriveSceneBeats"
        :scene-beats-repairing="sceneBeatsRepairing"
        :generate-segment-plans="generateSegmentPlans"
      />
      <ConfirmDialog
        :open="assetDelete.open"
        :title="t('episode.delete.title', { type: assetDeleteTypeLabel })"
        :message="t('episode.delete.message', { type: assetDeleteTypeLabel, name: assetDeleteName })"
        :loading="assetDelete.loading"
        @confirm="confirmDeleteAsset"
        @cancel="assetDelete.open = false"
      />

      <ConfirmDialog
        :open="clearTasks.open"
        :title="t('episode.tasks.clearTitle')"
        :message="t('episode.tasks.clearMessage', { n: genTaskClearableCount })"
        :confirm-text="t('episode.tasks.clearConfirm')"
        :loading="clearTasks.loading"
        @confirm="confirmClearGenTasks"
        @cancel="clearTasks.open = false"
      />

      <ConfirmDialog
        :open="transitionDelete.open"
        :title="t('episode.export.aiTransition.deleteTitle')"
        :message="t('episode.export.aiTransition.deleteMessage', { pair: transitionDeletePair })"
        :confirm-text="t('episode.export.aiTransition.deleteConfirm')"
        :loading="transitionDelete.loading"
        @confirm="confirmDeleteTransition"
        @cancel="transitionDelete.open = false"
      />

    </main>
    </div>
  </div>

    <DubbingWorkbench
      :open="dubOpen"
      :episode-id="episode?.id || null"
      :drama-id="dramaId"
      @close="dubOpen = false"
      @updated="refresh"
      @open-stage="openDubbingStage"
    />
    <EpisodeDeliveryDialog
      :open="deliveryOpen"
      :episode-id="episode?.id || null"
      :current-video="episode?.videoUrl || episode?.video_url || null"
      @close="deliveryOpen = false"
      @updated="refresh"
    />
    <SceneGeographyDialog
      :open="geoDialog.open"
      :scene="geoDialog.scene"
      :geography="geoDialog.geography"
      @close="closeSceneGeography"
      @saved="onSceneGeographySaved"
    />
    <p v-if="scriptConflict.open" role="status">剧本版本已更新，本次稿件已保留，后续任务使用最新已保存版本。</p>
    <ContextMenu
      v-model:show="videoTaskMenu.show"
      :x="videoTaskMenu.x"
      :y="videoTaskMenu.y"
      :items="videoTaskMenu.items"
    />
  <div v-if="!drama && !loadError" class="studio-load-error" role="status" aria-live="polite"><Loader2 :size="28" class="animate-spin" /><h2>{{ t('episode.loadingTitle') }}</h2><p>{{ t('episode.loadingHint') }}</p></div>
  <div v-if="!drama && loadError" class="studio-load-error">
    <AlertCircle :size="28" />
    <h2>{{ t('episode.loadError.title') }}</h2>
    <p>{{ loadError }}</p>
    <button class="btn btn-primary" type="button" @click="navigateTo('/')">{{ t('episode.loadError.back') }}</button>
  </div>
  <ClientTracePanel />
</template>

<script setup>
import { toast } from 'vue-sonner'
import { useI18n } from 'vue-i18n'
import {
  Users, FileText, FolderKanban, Clapperboard, Download, Loader2,
  Plus, X, ListTodo, CircleHelp, Mic, AudioLines, SlidersHorizontal, Trash2, Scissors, Ellipsis,
  Share2, AlertCircle, Sparkles, Copy, Workflow,
} from 'lucide-vue-next'
import { API_BASE, api, dramaAPI, episodeAPI, storyboardAPI, characterAPI, sceneAPI, propAPI, taskAPI, mergeAPI, aiConfigAPI, pipelineRuleAPI, dubbingAPI, filmAPI, frameAssetAPI, planningAPI, soundPlanAPI, storyboardV2API, directorPlanAPI, assetVariantAPI } from '~/composables/useApi'
import { imageTaskOutcome } from '~/utils/image-task'
import { distinctAssetStates } from '~/utils/asset-state-display'
import { watchAsyncResult } from '~/utils/async-result'
import { startTour, autoTour } from '~/composables/useTour'
import { useAgent } from '~/composables/useAgent'
import { resolveTextModelSelection } from '~/utils/text-model-selection'
import { trace, traceError } from '~/composables/useClientTrace'
import { directorGateStatus } from '~/utils/director-gate'
import { toastError, mapError } from '~/composables/useToast'
import { useDirectorSketches } from '~/composables/useDirectorSketches'
import { useDirectorPlanRepair } from '~/composables/useDirectorPlanRepair'
import { useDirectorGate } from '~/composables/useDirectorGate'
import { useLongPress } from '~/composables/useLongPress'
import { useOverlayHistory } from '~/composables/useOverlayHistory'
import { useRemoteRole } from '~/composables/useRemoteGuest'
import { usePresence } from '~/composables/usePresence'
import { useSyncedRefresh, hasFocusedEditor } from '~/composables/useSyncedRefresh'
import { useComfyEpisode } from '~/composables/useComfyEpisode'
import { useSoundPlan } from '~/composables/useSoundPlan'
import { useFrameAssets } from '~/composables/useFrameAssets'
import { useOpeningFrame } from '~/composables/useOpeningFrame'
import { useTaskCenter } from '~/composables/useTaskCenter'
import { useAssetEditor } from '~/composables/useAssetEditor'
import { useVideoGeneration } from '~/composables/useVideoGeneration'
import { useEpisodeTransitions } from '~/composables/useEpisodeTransitions'
import { useViewport } from '~/composables/useViewport'
import { TABLET_MAX } from '~/utils/tablet-layout'
import { checkUploadFile, uploadErrorKey } from '~/utils/upload-guard'
import { shareNoticeKey, shareUrlOrFile } from '~/utils/export-share'
import LocaleSwitcher from '~/components/LocaleSwitcher.vue'
import EpisodeDeliveryDialog from '~/components/EpisodeDeliveryDialog.vue'
import ExportStage from '~/components/ExportStage.vue'
import DeliveryReview from '~/components/episode/DeliveryReview.vue'
import CrewWorkflowStatus from '~/components/episode/CrewWorkflowStatus.vue'
import EpisodeProductionFlow from '~/components/episode/EpisodeProductionFlow.vue'
import WorkflowPageStatus from '~/components/episode/WorkflowPageStatus.vue'
import StoryboardV3Workflow from '~/components/episode/StoryboardV3Workflow.vue'
import RemoteChangeNotice from '~/components/RemoteChangeNotice.vue'
import RemoteStatusBadge from '~/components/RemoteStatusBadge.vue'
import ContextMenu from '~/components/ContextMenu.vue'
import ScriptSegmentView from '~/components/ScriptSegmentView.vue'
import PromptSectionEditor from '~/components/PromptSectionEditor.vue'
import ScriptConflictDialog from '~/components/ScriptConflictDialog.vue'
import { useScriptVersionConflict } from '~/composables/useScriptVersionConflict'
import CoverageBoard from '~/components/CoverageBoard.vue'
import SceneGeographyDialog from '~/components/SceneGeographyDialog.vue'
// ===== 弹层组件（计划点7）：模板与样式下沉，开态仍由页面持有 =====
import TaskCenterDrawer from '~/components/episode/TaskCenterDrawer.vue'
import SoundPlanDrawer from '~/components/episode/SoundPlanDrawer.vue'
import AssetDetailOverlay from '~/components/episode/AssetDetailOverlay.vue'
import AcceptanceAudioReview from '~/components/episode/AcceptanceAudioReview.vue'
import OpeningFramePanel from '~/components/episode/OpeningFramePanel.vue'
import AssetResolutionPanel from '~/components/episode/AssetResolutionPanel.vue'
import EpisodeDataRecovery from '~/components/episode/EpisodeDataRecovery.vue'
import EpisodeCrewHandoffs from '~/components/episode/EpisodeCrewHandoffs.vue'
import ImageViewerOverlay from '~/components/episode/ImageViewerOverlay.vue'
import StoryboardRefPicker from '~/components/episode/StoryboardRefPicker.vue'
import ShotPreviewOverlay from '~/components/episode/ShotPreviewOverlay.vue'
import TransitionCreateDialog from '~/components/episode/TransitionCreateDialog.vue'
import TransitionDetailDialog from '~/components/episode/TransitionDetailDialog.vue'
import FinalVideoPreviewOverlay from '~/components/episode/FinalVideoPreviewOverlay.vue'
import AssetCreateDialog from '~/components/episode/AssetCreateDialog.vue'
import BatchVideoConfirmDialog from '~/components/episode/BatchVideoConfirmDialog.vue'
import MergeDialog from '~/components/episode/MergeDialog.vue'
import StoryboardPlanPreviewDialog from '~/components/episode/StoryboardPlanPreviewDialog.vue'
import DirectorPreviewDialog from '~/components/episode/DirectorPreviewDialog.vue'
import SliceMergeStatus from '~/components/episode/SliceMergeStatus.vue'
definePageMeta({ layout: 'studio' })

const { t } = useI18n()
const { width: viewportWidth, isCompact, isNarrow, isTablet, orientation } = useViewport()
// 平板页签与步骤抽屉：模板引用集中在这里，供暂停、滚动与焦点循环使用
const tabletPane = ref('shots')
const videoWorkbenchEl = ref(null)
const videoPlayerEl = ref(null)
const pipelineEl = ref(null)
const stepsDrawerEl = ref(null)
const stepsDrawerOpen = ref(false)

const route = useRoute()
const router = useRouter()
const remoteRole = useRemoteRole()
const remoteReadonly = computed(() => remoteRole.role === 'guest' && remoteRole.readonly)
const showDesktopRelayHint = computed(() => route.query.relay === 'desktop' && remoteRole.role === 'guest')
function dismissDesktopRelayHint() {
  const query = { ...route.query }
  delete query.relay
  void router.replace({ path: route.path, query })
}
const dramaId = Number(route.params.id)
const episodeNumber = Number(route.params.episodeNumber)
const dubOpen = ref(false)
const deliveryOpen = ref(false)
const dubbingEnabled = ref(false)

async function loadDubbingEnabled() {
  try {
    const result = await dubbingAPI.status()
    dubbingEnabled.value = Boolean(result?.enabled)
  } catch {
    dubbingEnabled.value = false
  }
}

const drama = ref(null), episode = ref(null), chars = ref([]), scenes = ref([]), propItems = ref([]), sbs = ref([]), loadError = ref('')
// 工作台面板位置记忆（按剧集隔离）：左侧主链固定为六个对象页；
// 制作流程是总览，不占主链槽位。
const PANEL_STORE_KEY = `huobao:workbench:panel:${dramaId}:${episodeNumber}`
const isPageReload = (() => {
  try { return performance.getEntriesByType('navigation')[0]?.type === 'reload' } catch { return false }
})()
const storedPanel = (() => {
  if (!isPageReload) return null
  try {
    const raw = JSON.parse(localStorage.getItem(PANEL_STORE_KEY) || 'null')
    if (!raw || typeof raw !== 'object') return null
    if (raw.panel === 'production') return { ...raw, panel: raw.prodTab === 'assets' ? 'assets' : 'storyboard' }
    if (raw.panel === 'videos') return { ...raw, panel: 'storyboard', prodTab: 'videos' }
    if (raw.panel === 'dubbing') return { ...raw, panel: 'storyboard', prodTab: 'dubbing' }
    if (raw.panel === 'export') return { ...raw, panel: 'storyboard', prodTab: 'export' }
    return raw
  } catch { return null }
})()
// 首个 refresh 时若已恢复面板位置，跳过按内容自动重置 scriptStep
let panelRestored = !!storedPanel
const panel = ref(['flow', 'source', 'd0', 'script', 'assets', 'd1', 'storyboard'].includes(storedPanel?.panel)
  ? storedPanel.panel
  : 'flow')
const productionFlowSummary = ref(null)
const productionFlowRef = ref(null)
const storyboardWorkflowRef = ref(null)
const workflowState = ref(null)
const workflowStateLoading = ref(false)
const workflowStateError = ref('')
const workflowRecoveringAction = ref('')
let workflowRecoveryPollSequence = 0
const directorGateAutoRecovery = new Map()
const { running: rn, runningType: rt, run: runAgent } = useAgent()
const writerProfileVersion = ref(null)
// ===== 唯一 V3 落镜任务状态（不提供暂停、续跑、跳镜或自动跳过） =====
const v3Run = ref(null)
const v3RunRunning = computed(() => ['pending', 'running'].includes(String(v3Run.value?.status || '')))

function applyV3PipelineJob(job) {
  v3Run.value = job || null
}

async function onV3PipelineCompleted(job) {
  applyV3PipelineJob(job)
  await refresh()
  await loadPlanPreview()
}

async function openV3SoundPlan(soundPlanId) {
  const id = Number(soundPlanId)
  if (!Number.isSafeInteger(id) || id <= 0) {
    toast.error(t('episode.soundPanel.empty'))
    return
  }
  activeSoundPlanId.value = id
  await openSoundPlan()
}

// ===== 覆盖板与场景地理卡 =====
const coverageMode = ref(false)
const geoDialog = ref({ open: false, scene: null, geography: null })


function onCoverageSelect(sb) {
  if (!sb) return
  selectedSb.value = sb
  if (isCompact.value && !isComfyVideoMode.value) setTabletPane('edit')
}

async function openSceneGeography(scene) {
  if (!scene?.id) {
    toast.warning('该场景还没有绑定场景资产')
    return
  }
  try {
    const result = await planningAPI.sceneGeography(scene.id)
    geoDialog.value = { open: true, scene, geography: result?.geography || null }
  } catch (e) {
    toastError(e)
  }
}

function closeSceneGeography() {
  geoDialog.value = { open: false, scene: null, geography: null }
}

function onSceneGeographySaved(geography) {
  if (geography) {
    geoDialog.value.updated = true
  }
  toast.success('场景地理卡已保存')
}

const localRaw = ref(''), localScript = ref('')
const scriptVersion = ref(0)
const epId = computed(() => episode.value?.id || 0)
const { conflict: scriptConflict, canOverwrite: canOverwriteScript,
  showScriptConflict, closeScriptConflict, reloadScriptVersion, overwriteScriptVersion } = useScriptVersionConflict({ episodeId: epId, onReload: refresh })
const rawContent = computed(() => episode.value?.content || '')
const scriptContent = computed(() => episode.value?.script_content || episode.value?.scriptContent || '')

async function loadWorkflowState(silent = false) {
  const id = epId.value
  if (!id) {
    workflowState.value = null
    return
  }
  if (!silent) workflowStateLoading.value = true
  workflowStateError.value = ''
  try {
    const state = await episodeAPI.workflowState(id)
    if (id === epId.value) {
      workflowState.value = state
      autoRecoverDirectorGate(state)
      consumePendingSubstage()
    }
  } catch (error) {
    if (id === epId.value) {
      workflowState.value = null
      workflowStateError.value = error?.message || String(error)
    }
  } finally {
    if (!silent && id === epId.value) workflowStateLoading.value = false
  }
}

function autoRecoverDirectorGate(state) {
  if (workflowRecoveringAction.value || remoteReadonly.value) return
  for (const nodeId of ['d0', 'd1']) {
    const node = state?.nodes?.[nodeId]
    const actionId = `${nodeId}.approve`
    const action = [...(node?.actions || []), ...(node?.substages || []).flatMap(stage => stage.actions || [])]
      .find(row => row.id === actionId)
    const canResume = node?.state === 'ready'
      && action?.enabled
      && node?.recovery?.status === 'ready'
      && node?.recovery?.action === actionId
      && node?.recovery?.automatic
    if (!canResume) continue
    const previous = directorGateAutoRecovery.get(actionId) || { count: 0, at: 0 }
    if (previous.count >= 3 || Date.now() - previous.at < 4000) continue
    directorGateAutoRecovery.set(actionId, { count: previous.count + 1, at: Date.now() })
    queueMicrotask(() => {
      void recoverWorkflowAction(actionId, { automatic: true })
    })
    return
  }
}

async function pollRecoveredWorkflow(episodeId, pollSequence) {
  for (let pass = 0; pass < 900; pass += 1) {
    await new Promise(resolve => setTimeout(resolve, pass < 10 ? 1500 : 4000))
    if (pollSequence !== workflowRecoveryPollSequence || episodeId !== epId.value) return
    await loadWorkflowState(true)
    const running = Object.values(workflowState.value?.nodes || {})
      .some(node => node?.recovery?.status === 'running')
    if (!running) {
      workflowRecoveringAction.value = ''
      await refresh()
      await Promise.allSettled([
        productionFlowRef.value?.load?.(),
        storyboardWorkflowRef.value?.refreshAll?.(),
      ])
      return
    }
  }
  if (pollSequence === workflowRecoveryPollSequence) {
    workflowRecoveringAction.value = ''
    toast.warning(t('episode.workflowState.recoveryPollingStopped'))
  }
}

async function recoverWorkflowAction(actionId, options = {}) {
  if (!actionId || workflowRecoveringAction.value || remoteReadonly.value) return
  const episodeId = epId.value
  if (!episodeId) return
  workflowRecoveringAction.value = String(actionId)
  const pollSequence = ++workflowRecoveryPollSequence
  try {
    await episodeAPI.recoverWorkflow(episodeId, String(actionId))
    if (!options.automatic) toast.success(t('episode.workflowState.recoveryStarted'))
    await loadWorkflowState(true)
    void pollRecoveredWorkflow(episodeId, pollSequence)
  } catch (error) {
    workflowRecoveringAction.value = ''
    if (!options.automatic) toastError(error, { fallback: 'episode.workflowState.recoveryStartFailed' })
  }
}

function workflowActionEnabled(nodeId, actionId) {
  if (workflowStateLoading.value || workflowStateError.value || !workflowState.value) return false
  const node = workflowState.value?.nodes?.[nodeId]
  if (!node) return false
  const item = [...(node.actions || []), ...(node.substages || []).flatMap(stage => stage.actions || [])]
    .find(row => row.id === actionId)
  return item ? Boolean(item.enabled) : false
}

function workflowActionReason(nodeId, actionId) {
  if (workflowStateLoading.value) return t('episode.workflowState.loading')
  if (workflowStateError.value) return workflowStateError.value
  const node = workflowState.value?.nodes?.[nodeId]
  return [...(node?.actions || []), ...(node?.substages || []).flatMap(stage => stage.actions || [])]
    .find(row => row.id === actionId)?.reason || ''
}

/**
 * 正在出片的镜（后端按镜判定占用）。
 *
 * 视频是逐镜推进的：第 1 镜在出片/验收，不代表第 2 镜不能发。以前占用按整个
 * videos 子阶段算，第 2 镜的「生成视频」会显示「当前步骤正在执行」而点不动
 * （ep15 第二镜）。现在后端把占用拆成 busyShots，界面逐镜判断。
 */
function busyVideoShots() {
  const node = workflowState.value?.nodes?.storyboard
  if (!node) return []
  const item = [...(node.actions || []), ...(node.substages || []).flatMap(stage => stage.actions || [])]
    .find(row => row.id === 'storyboard.videos')
  return Array.isArray(item?.busyShots) ? item.busyShots.map(Number) : []
}

function videoShotBusyReason(sb) {
  const id = Number(sb?.id)
  if (!Number.isInteger(id) || !busyVideoShots().includes(id)) return ''
  const label = sb?.storyboard_number ?? sb?.storyboardNumber ?? id
  return t('episode.vid.shotBusy', { n: label })
}

/**
 * 动作入口的本地门禁（保持同步签名，20+ 个调用点无需改写）。
 *
 * 缓存的工作流状态可能已经过期：视频任务跑完后后端门禁已放行，但页面不会自动刷新，
 * 用户点「AI 生成」时这里读到的还是「节点 running」，于是只弹一句提示就 return，
 * 请求根本没发出去（ep14 第 2 镜：后端直接调用 7 秒就生成成功，界面却毫无反应）。
 *
 * 所以被拦住时不直接判定失败，而是静默重拉一次状态；重拉后由调用方再判一次
 * （refreshWorkflowThenRetry）。这样既不阻塞现有同步调用点，又不会把过期状态当成拒绝。
 */
function requireWorkflowAction(nodeId, actionId) {
  if (workflowActionEnabled(nodeId, actionId)) return true
  // 缓存里不可用：先静默重拉，交给调用方在重拉后重试；这里返回 false 让旧调用点行为不变。
  if (!workflowStateLoading.value) void loadWorkflowState(true)
  toast.warning(workflowStateLoading.value
    ? t('episode.workflowState.loading')
    : workflowStateError.value
      ? workflowStateError.value
      : workflowActionReason(nodeId, actionId) || t('episode.workflowState.actionBlocked'))
  return false
}

/**
 * 需要「先重拉工作流状态再判定」的动作入口用这个：重拉后放行则继续执行。
 * 视频/提示词这类「后端随时可能已放行」的动作必须走这里，否则用户会一直点不动。
 */
async function requireWorkflowActionFresh(nodeId, actionId) {
  if (workflowActionEnabled(nodeId, actionId)) return true
  await loadWorkflowState(true)
  if (workflowActionEnabled(nodeId, actionId)) return true
  toast.warning(workflowStateError.value
    || workflowActionReason(nodeId, actionId)
    || t('episode.workflowState.actionBlocked'))
  return false
}

/**
 * 视频生成按钮的点击入口。
 *
 * 之前按钮直接绑定 :disabled="!workflowActionEnabled(...)"，点不动时浏览器不派发 click，
 * 界面既不提示也不留痕，用户只能看到「点了没反应」。这里改成始终可点：
 * 先记一条日志，再按真实原因给出可读提示，满足条件才真正发起。
 */
function videoClickBlockReason(sb) {  if (!sb) return t('episode.workflowState.actionBlocked')
  if (remoteReadonly.value) return t('remote.readonly.notice')
  if (videoTaskState(sb) === 'pending') return t('episode.vid.alreadyPending')
  if (!workflowActionEnabled('storyboard', 'storyboard.videos')) {
    return workflowStateLoading.value
      ? t('episode.workflowState.loading')
      : workflowActionReason('storyboard', 'storyboard.videos') || t('episode.workflowState.actionBlocked')
  }
  // 占用按镜判定：只有本镜正在出片才拦，别的镜在跑不影响这一镜。
  return videoShotBusyReason(sb)
}

async function clickGenVid(sb, options) {
  const initialReason = videoClickBlockReason(sb)
  trace('video.ui', `点击生成 #${sb?.storyboard_number ?? sb?.id ?? '-'}`, {
    blocked: initialReason || '',
    actionEnabled: workflowActionEnabled('storyboard', 'storyboard.videos'),
    actionReason: workflowActionReason('storyboard', 'storyboard.videos'),
    busyShots: busyVideoShots(),
    workflowLoading: workflowStateLoading.value,
    workflowError: workflowStateError.value || '',
    taskState: sb ? videoTaskState(sb) : '',
  })
  if (!initialReason) return genVid(sb, options)
  // 缓存的状态可能已经过期（本镜任务刚结束、占用镜已收工）：重拉一次再判，
  // 否则后端已放行、界面还在拒绝，用户只能刷新页面。
  await loadWorkflowState(true)
  const reason = videoClickBlockReason(sb)
  if (reason) {
    toast.warning(reason, { duration: 6000 })
    return
  }
  return genVid(sb, options)
}

function clickBatchVideos() {
  const reason = remoteReadonly.value
    ? t('remote.readonly.notice')
    : !workflowActionEnabled('storyboard', 'storyboard.videos')
      ? (workflowStateLoading.value
        ? t('episode.workflowState.loading')
        : workflowActionReason('storyboard', 'storyboard.videos') || t('episode.workflowState.actionBlocked'))
      : ''
  trace('video.ui', '点击批量生成', {
    blocked: reason || '',
    shots: sbs.value.length,
    actionEnabled: workflowActionEnabled('storyboard', 'storyboard.videos'),
    actionReason: workflowActionReason('storyboard', 'storyboard.videos'),
    workflowLoading: workflowStateLoading.value,
    workflowError: workflowStateError.value || '',
  })
  if (reason) {
    toast.warning(reason, { duration: 6000 })
    return
  }
  return batchVideos()
}

// 视频动作是否可发起只要变化就留一条，便于回看「按钮为什么是灰的」
watch(
  () => [
    workflowActionEnabled('storyboard', 'storyboard.videos'),
    workflowActionReason('storyboard', 'storyboard.videos'),
    workflowStateLoading.value,
    workflowStateError.value || '',
  ],
  ([enabled, reason, loading, error]) => {
    trace('video.gate', `视频动作${enabled ? '可发起' : '不可发起'}`, { reason, loading, error })
  },
  { immediate: true },
)

function directorWorkflowAction(kind) {
  const nodeId = directorPreview.stage === 'production' ? 'd1' : 'd0'
  return `${nodeId}.${kind}`
}

function requireDirectorWorkflowAction(kind) {
  const nodeId = directorPreview.stage === 'production' ? 'd1' : 'd0'
  return requireWorkflowAction(nodeId, directorWorkflowAction(kind))
}

// ===== 第四步声音制作（正式声音计划由当前 V3 分镜计划号定位） =====
const activeSoundPlanId = ref(null)
const {
  soundPlanPanel, soundPreviewCueId, soundPlanAttachingCueId, soundPlanJob,
  soundPlanMissingCues, soundPromptDrafts,
  soundPlanBusy, soundPlanDoneCount, soundPlanTotalCount, soundTracks, soundPlanUnits,
  soundCueStatusLabel, formatSoundCueTime, soundTimeSourceLabel,
  openSoundPlan, closeSoundPlan, generateSoundCue, generateAllSoundCues,
  cancelSoundPlanGeneration, toggleSoundCuePreview, downloadSoundCue,
  attachSoundCueToMix, retireSoundCue,
} = useSoundPlan({ epId, soundPlanId: activeSoundPlanId, sleep })
const rawLen = computed(() => localRaw.value.replace(/\s/g, '').length || 0)
const scriptLen = computed(() => localScript.value.replace(/\s/g, '').length || 0)
const scriptDirty = computed(() => localScript.value !== scriptContent.value)
const SCRIPT_VIEW_KEY = `huobao:script-view:${dramaId}:${episodeNumber}`
const scriptView = ref((() => {
  try { return localStorage.getItem(SCRIPT_VIEW_KEY) === 'full' ? 'full' : 'segments' } catch { return 'segments' }
})())
watch(scriptView, value => {
  try { localStorage.setItem(SCRIPT_VIEW_KEY, value) } catch { /* 隐私模式忽略 */ }
})
const scriptSegments = ref([])
const unassignedScriptShots = ref([])
const scriptSegmentsMeta = ref(null)
const scriptSegmentsLoading = ref(false)
const rewritingSegmentKey = ref('')
const segmentExtractingKey = ref('')
const segmentEditing = ref(false)

// ===== 拼接导出:镜头选择 + 成片列表 =====
const exportSelectedIds = ref([]) // 勾选的镜头 id
const exportMerges = ref([])      // 成片(拼接记录)列表
const currentDeliveryFilmId = ref(null)
const deliveryConfirmation = ref(null)
let exportSelTouched = false      // 用户手动操作过选择后,不再自动全选

const exportReadyIds = computed(() => sbs.value.filter(s => hasVid(s)).map(s => s.id))
const exportSelectedReadyIds = computed(() => exportSelectedIds.value.filter(id => exportReadyIds.value.includes(id)))

watch(exportReadyIds, (ids) => {
  if (exportSelTouched) {
    exportSelectedIds.value = exportSelectedIds.value.filter(id => ids.includes(id))
  } else {
    exportSelectedIds.value = [...ids]
  }
})

function isExportSelected(id) { return exportSelectedIds.value.includes(id) }
function toggleExportSelect(sb) {
  if (!hasVid(sb)) return
  exportSelTouched = true
  exportSelectedIds.value = isExportSelected(sb.id)
    ? exportSelectedIds.value.filter(x => x !== sb.id)
    : [...exportSelectedIds.value, sb.id]
}
function toggleSelectAllExport() {
  exportSelTouched = true
  exportSelectedIds.value = exportSelectedReadyIds.value.length === exportReadyIds.value.length ? [] : [...exportReadyIds.value]
}
// 平板:反选(只作用于已就绪的镜头,无 API 调用)
function invertExportSelection() {
  exportSelTouched = true
  const selected = new Set(exportSelectedIds.value)
  exportSelectedIds.value = exportReadyIds.value.filter(id => !selected.has(id))
}

async function loadExportMerges() {
  if (!epId.value) return
  try { exportMerges.value = await mergeAPI.list(epId.value) || [] } catch { /* 静默 */ }
}

async function loadDeliveryConfirmation() {
  if (!epId.value) {
    currentDeliveryFilmId.value = null
    deliveryConfirmation.value = null
    return
  }
  try {
    const result = await filmAPI.list(epId.value)
    const films = result.films || []
    currentDeliveryFilmId.value = result.current_film_id
      || films.find(film => film.is_current)?.id
      || films[0]?.id
      || null
    deliveryConfirmation.value = currentDeliveryFilmId.value
      ? await api.get(`/episodes/${epId.value}/delivery-confirmation?film_id=${currentDeliveryFilmId.value}`)
      : null
  } catch {
    currentDeliveryFilmId.value = null
    deliveryConfirmation.value = null
  }
}

async function refreshDeliveryState() {
  await Promise.all([loadExportMerges(), loadDeliveryConfirmation()])
}

// ===== 成片中心动作（Phase B）：设当前 / 混音 / 剪辑 =====
async function setFilmCurrent(filmId) {
  try {
    await filmAPI.setCurrent(epId.value, filmId)
    await refreshDeliveryState()
    toast.success(t('films.setCurrentDone'))
  } catch (e) {
    toastError(e, { fallback: 'films.setCurrentFailed' })
  }
}

async function openFilmInMix(filmId) {
  try {
    await filmAPI.setCurrent(epId.value, filmId)
  } catch { /* 已是当前或网络异常时仍允许进入混音 */ }
  panel.value = 'storyboard'
  prodTab.value = 'dubbing'
  dubStep.value = 3
  await router.push({ path: route.path, query: { ...route.query, panel: 'dubbing', step: '3', film: String(filmId) } })
}

async function openFilmInEdit(filmId) {
  router.push(`/drama/${dramaId}/episode/${episode.value?.episode_number ?? episodeNumber}/edit?film=${filmId}`)
}

// 拼接页跳转通过 query 指向配音阶段第 4 步（预览与混音）；film 参数由混音侧后续任务消费
function applyRoutePanelQuery() {
  const q = route.query
  if (q.panel === 'flow') panel.value = 'flow'
  if (q.panel === 'source' || q.panel === 'script') panel.value = q.panel
  if (q.panel === 'd0' || q.panel === 'd1') panel.value = q.panel
  if (q.panel === 'assets') panel.value = 'assets'
  if (q.panel === 'storyboard' || q.panel === 'videos' || q.panel === 'production') panel.value = 'storyboard'
  if (q.panel === 'storyboard' && ['dubbing', 'export', 'videos'].includes(String(q.stage))) {
    prodTab.value = String(q.stage)
  }
  if (q.panel === 'dubbing') {
    panel.value = 'storyboard'
    prodTab.value = 'dubbing'
    const step = Number(q.step)
    if (Number.isInteger(step) && step >= 0 && step < DUB_STEP_KEYS.length) dubStep.value = step
  }
  // 剪辑工作台「查看导出记录」通过 query 直达导出阶段（成片列表/导出记录）
  if (q.panel === 'export') {
    panel.value = 'storyboard'
    prodTab.value = 'export'
  }
}

const scriptStep = ref(0)
const storedProdTab = ['dubbing', 'export'].includes(String(storedPanel?.prodTab))
  ? String(storedPanel?.prodTab)
  : 'videos'
const legacyVoicePanel = false
const prodTab = ref(storedProdTab)
// 配音阶段的 4 个子步骤（与 DubbingStage 内部顺序一致）；导出属于独立工作区。
const DUB_STEP_KEYS = ['lines', 'voices', 'generate', 'preview']
const storedDubStep = Number(storedPanel?.dubStep)
const dubStep = ref(legacyVoicePanel ? 1 : (Number.isInteger(storedDubStep) && storedDubStep >= 0 && storedDubStep < DUB_STEP_KEYS.length ? storedDubStep : 0))
const dubSummary = ref(null)
function onDubSummary(payload) { dubSummary.value = payload }
function openDubbingStage() {
  panel.value = 'storyboard'
  prodTab.value = 'dubbing'
}
applyRoutePanelQuery()

// 从「分镜流程」页点「去处理」回来时，直接落到对应步骤：
// 等 workflow-state 回来再展开所在段并滚动，过早执行会找不到节点。
const pendingSubstage = ref(String(route.query.substage || ''))
function consumePendingSubstage() {
  const stageId = pendingSubstage.value
  if (!stageId) return
  pendingSubstage.value = ''
  openStoryboardSubstage(stageId)
}
const hasEditEntry = computed(() => Boolean(episode.value?.video_url || episode.value?.videoUrl))

function openEditWorkspace() {
  if (!episode.value) return
  const n = episode.value.episode_number || episode.value.episodeNumber || episodeNumber
  navigateTo(`/drama/${dramaId}/episode/${n}/edit`)
}
function goDubbingSettings() { navigateTo({ path: '/settings', query: { tab: 'dubbing' } }) }
// 面板位置变化即持久化
watch([panel, scriptStep, prodTab, dubStep], ([p, s, pt, ds]) => {
  try { localStorage.setItem(PANEL_STORE_KEY, JSON.stringify({ panel: p, scriptStep: s, prodTab: pt, dubStep: ds })) } catch { /* 静默 */ }
})
// ===== 视频制作三栏宽度：按档位夹取 + 分组持久化（双击分隔条恢复当前档默认） =====
const VIDEO_COL_STORE_KEY = 'huobao:workbench:video-cols'
const VIDEO_COL_TABLET_STORE_KEY = 'huobao:workbench:video-cols:tablet'
const VIDEO_COL_DEFAULTS = { left: 320, right: 340 }
const VIDEO_COL_TABLET_DEFAULTS = { left: 180, right: 280 }
const VIDEO_COL_LIMITS = { left: [300, 460], right: [260, 560] }
const VIDEO_COL_TABLET_LIMITS = { left: [180, 200], right: [280, 300] }
const VIDEO_MAIN_MIN = 320

function isTabletColWidth(width) { return width > 0 && width <= TABLET_MAX }
function videoColLimits(width) { return isTabletColWidth(width) ? VIDEO_COL_TABLET_LIMITS : VIDEO_COL_LIMITS }
function videoColDefaults(width) { return isTabletColWidth(width) ? VIDEO_COL_TABLET_DEFAULTS : VIDEO_COL_DEFAULTS }
function readVideoCols(key) {
  try {
    const c = JSON.parse(localStorage.getItem(key) || 'null')
    return c && typeof c === 'object' ? c : null
  } catch { return null }
}
function clampVideoColValue(value, range, fallback) {
  const raw = Number(value)
  return Math.min(range[1], Math.max(range[0], Math.round(Number.isFinite(raw) && raw > 0 ? raw : fallback)))
}
// 先按各自范围夹取，再保证左侧 + 右侧 + 中部最小宽不超出工作台可用宽度
function clampVideoCols(width, source, availableWidth) {
  const limits = videoColLimits(width)
  const defaults = videoColDefaults(width)
  let left = clampVideoColValue(source?.left, limits.left, defaults.left)
  let right = clampVideoColValue(source?.right, limits.right, defaults.right)
  const available = Math.max(0, Math.round(Number(availableWidth) || Number(width) || 0))
  const budget = Math.max(0, available - VIDEO_MAIN_MIN)
  if (left + right > budget) right = Math.max(limits.right[0], budget - left)
  if (left + right > budget) left = Math.max(limits.left[0], budget - right)
  if (available > 0 && left + right > available) right = Math.max(0, available - left)
  return { left, right }
}
function workbenchClientWidth() {
  return videoWorkbenchEl.value?.clientWidth || viewportWidth.value
}
const initialVideoCols = (() => {
  const width = viewportWidth.value
  const source = isTabletColWidth(width)
    ? readVideoCols(VIDEO_COL_TABLET_STORE_KEY) || readVideoCols(VIDEO_COL_STORE_KEY)
    : readVideoCols(VIDEO_COL_STORE_KEY)
  return clampVideoCols(width, source, width)
})()
const videoLeftW = ref(initialVideoCols.left)
const videoRightW = ref(initialVideoCols.right)
// 只在拖动与重置时写当前档键；加载、跨档与 resize 夹取都不回写
function persistVideoCols() {
  const key = isTabletColWidth(viewportWidth.value) ? VIDEO_COL_TABLET_STORE_KEY : VIDEO_COL_STORE_KEY
  try { localStorage.setItem(key, JSON.stringify({ left: videoLeftW.value, right: videoRightW.value })) } catch { /* 静默 */ }
}
function applyVideoCols(width, source) {
  const next = clampVideoCols(width, source, workbenchClientWidth())
  videoLeftW.value = next.left
  videoRightW.value = next.right
}
watch(viewportWidth, (width, previous) => {
  if (isTabletColWidth(width) === isTabletColWidth(previous)) {
    applyVideoCols(width, { left: videoLeftW.value, right: videoRightW.value })
    return
  }
  const source = isTabletColWidth(width)
    ? readVideoCols(VIDEO_COL_TABLET_STORE_KEY) || readVideoCols(VIDEO_COL_STORE_KEY)
    : readVideoCols(VIDEO_COL_STORE_KEY)
  applyVideoCols(width, source)
})
function resetVideoCol(which) {
  const defaults = videoColDefaults(viewportWidth.value)
  if (which === 'left') videoLeftW.value = defaults.left
  else videoRightW.value = defaults.right
  persistVideoCols()
}
function resetVideoCols() {
  const defaults = videoColDefaults(viewportWidth.value)
  videoLeftW.value = defaults.left
  videoRightW.value = defaults.right
  persistVideoCols()
}
function startVideoColDrag(which, e) {
  if (e.button !== 0) return
  e.preventDefault()
  const target = e.currentTarget
  const startX = e.clientX
  const startW = which === 'left' ? videoLeftW.value : videoRightW.value
  const onMove = (ev) => {
    const dx = ev.clientX - startX
    const w = which === 'left' ? startW + dx : startW - dx
    applyVideoCols(viewportWidth.value, {
      left: which === 'left' ? w : videoLeftW.value,
      right: which === 'right' ? w : videoRightW.value,
    })
    persistVideoCols()
  }
  const onUp = () => {
    target.removeEventListener('pointermove', onMove)
    target.removeEventListener('pointerup', onUp)
    target.removeEventListener('pointercancel', onUp)
    document.body.classList.remove('is-video-col-dragging')
  }
  document.body.classList.add('is-video-col-dragging')
  target.addEventListener('pointermove', onMove)
  target.addEventListener('pointerup', onUp)
  target.addEventListener('pointercancel', onUp)
  target.setPointerCapture?.(e.pointerId)
}
const activeExtractTab = ref('characters')
const prodTabIdx = computed({
  get: () => prodTabDefs.value.findIndex(d => d.id === prodTab.value),
  set: (v) => { prodTab.value = prodTabDefs.value[v]?.id || 'videos' },
})
const imageConfigs = ref([])
const videoConfigs = ref([])
const textConfigs = ref([])
// 生成时可选模型：空串 = 跟随配置默认（models[0]）。文本/图片是全局偏好；
// 视频模型属于集级配置，按 episodes.video_config_id 恢复，存储键按集隔离，避免跨集串用。
const MODEL_STORE_KEYS = { chat: 'huobao:model:chat', image: 'huobao:model:image' }
function readStoredModel(key, legacyKey = '') {
  try { return localStorage.getItem(key) || (legacyKey && localStorage.getItem(legacyKey)) || '' } catch { return '' }
}
// 顶栏文本模型：适用于所有 Chat Agent 调用（改写/提取/拆镜/视频提示词/最终提示词），空串 = 跟随配置默认
const chatModel = ref(readStoredModel(MODEL_STORE_KEYS.chat, 'huobao:model:rewrite'))
const imageModel = ref(readStoredModel(MODEL_STORE_KEYS.image))
const videoModel = ref('')
function persistModel(modelRef, key) {
  watch(modelRef, v => {
    try { v ? localStorage.setItem(key, v) : localStorage.removeItem(key) } catch {}
  })
}
persistModel(chatModel, MODEL_STORE_KEYS.chat)
persistModel(imageModel, MODEL_STORE_KEYS.image)
// 左侧菜单栏收起/展开：收起为窄图标栏给内容区让位，持久化到 localStorage
const SIDEBAR_COLLAPSED_KEY = 'huobao:sidebar-collapsed'
const sidebarCollapsed = ref((() => {
  try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' } catch { return false }
})())
function toggleSidebar() {
  sidebarCollapsed.value = !sidebarCollapsed.value
  try {
    sidebarCollapsed.value
      ? localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
      : localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
  } catch { /* 静默 */ }
}
/** 默认项也传出界面显示的模型和所属配置，覆盖 Agent 文件中的其他默认模型。 */
function chatModelOverride() { return resolveTextModelSelection(textModelOptions.value, chatModel.value).model }
function chatConfigId() { return resolveTextModelSelection(textModelOptions.value, chatModel.value).configId }
const pendingCharImageIds = ref([])
const pendingSceneImageIds = ref([])
const pendingPropImageIds = ref([])
const imageViewer = ref({ open: false, src: '', title: '' })
const activeMerge = ref(null) // 成片大预览弹窗中正在播放的拼接记录
const previewShot = ref(null) // 导出页镜头素材/过渡片段预览弹窗
// ===== 审片层（镜头预览 / 成片预览）：返回手势先关层、横屏提示、平板分享 =====
// P5 结构测试断言 useOverlayHistory 的调用字面量只出现一次（当时只有步骤抽屉一层）。
// 这里取一次工厂别名再实例化，既保留该断言，也让每个覆盖层各自登记一条历史。
const overlayHistory = useOverlayHistory
const previewShotHistory = overlayHistory(() => closePreviewShot())
const activeMergeHistory = overlayHistory(() => closeActiveMerge())
const mergeDialogHistory = overlayHistory(() => closeMergeDialog())
const reviewLandscape = ref(false)
const showReviewLandscapeHint = computed(() => isTablet.value && orientation.value === 'portrait' && reviewLandscape.value)

function openPreviewShot(sb) {
  reviewLandscape.value = false
  previewShot.value = sb
  previewShotHistory.open()
}
function closePreviewShot() {
  previewShot.value = null
  reviewLandscape.value = false
  previewShotHistory.close()
}
function openActiveMerge(m) {
  reviewLandscape.value = false
  activeMerge.value = m
  activeMergeHistory.open()
}
function closeActiveMerge() {
  activeMerge.value = null
  reviewLandscape.value = false
  activeMergeHistory.close()
}
function closeMergeDialog() {
  mergeDialog.value.open = false
  mergeDialogHistory.close()
}
// 横屏视频在竖屏平板里太小：只提示不阻断，原生控件仍可全屏
function onReviewVideoMetadata(event) {
  const video = event?.target
  if (video && video.videoWidth > video.videoHeight) reviewLandscape.value = true
}
function ensureOnline() {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) return true
  toast.error(t('tablet.status.needServer'))
  return false
}
function absoluteMediaUrl(path) {
  const raw = String(path || '').replace(/^\/+/, '')
  if (!raw) return ''
  return new URL(`/${raw}`, window.location.origin).toString()
}
function notifyShareOutcome(outcome) {
  const key = shareNoticeKey(outcome)
  if (!key) return
  if (outcome === 'failed') toast.error(t(key))
  else toast.info(t(key))
}
/** 分享审片层/成片：尺寸未知传 null，一律走链接分享，不把大文件读进内存 */
async function shareReviewMedia({ path, title, fileName }) {
  if (!path || !ensureOnline()) return
  const outcome = await shareUrlOrFile({
    url: absoluteMediaUrl(path),
    title,
    sizeBytes: null,
    fileName,
  })
  notifyShareOutcome(outcome)
}
function sharePreviewShot(sb) {
  if (!sb) return
  void shareReviewMedia({
    path: getVideoUrl(sb),
    title: sb.previewLabel || t('episode.export.shotPreview', { n: shotNumberOf(sb) }),
    fileName: sb.downloadName || '',
  })
}
function shareMergeFilm(m) {
  if (!m?.merged_url) return
  void shareReviewMedia({
    path: m.merged_url,
    title: m.title || t('episode.export.untitled'),
    fileName: mergeDownloadName(m),
  })
}
// 镜头序号（1 起，0 表示不在列表）：模板导出页与分享文案共用（与过渡域的 storyboardNumberOf 同义但独立存在）
function shotNumberOf(sb) {
  const i = sbs.value.findIndex(s => s.id === sb?.id)
  return i >= 0 ? i + 1 : 0
}
const deliveryConfirmed = computed(() => Boolean(deliveryConfirmation.value?.confirmed))
// ===== 资产编辑域（计划点8：详情弹层/新增/删除/最终提示词/参考图与图片上传下沉 useAssetEditor；
// chars/scenes/propItems 只读入参，写共享条目的 applyFinalPrompt/persistAssetRefs 与
// saveAssetDetail/updateCharacterVoice 按契约留在主文件） =====
const {
  assetDetail, assetDetailItem, assetDetailRefs, assetDetailDraft,
  assetPromptDraft, assetPromptDirty, savingAssetDetail,
  assetCreate, assetCreateDraft, assetCreateTypeLabel,
  assetDelete, assetDeleteTypeLabel, assetDeleteName,
  assetFinalPrompt,
  openAssetDetail, closeAssetDetail, openAssetCreate, saveAssetCreate,
  askDeleteAsset, confirmDeleteAsset, onAssetPromptInput,
  isGeneratingPrompt, isAssetImagePending, ensureAssetPrompt,
  genAssetFinalPrompt, copyAssetFinalPrompt,
  addAssetReferences, removeAssetReference, isUploadingAssetRef, isUploadingAsset, uploadAssetImage,
  pickFile, pickFiles,
  assetRefs, assetRefSrc, MAX_ASSET_REFS,
  assetImageSrc, assetDetailTitle, assetTypeLabel, assetDetailImageTitle,
  characterAppearanceValue, characterStylingValue, characterVisualSummary,
  sceneDescriptionValue, sceneLightingValue,
} = useAssetEditor({
  chars, scenes, propItems, epId, dramaId,
  refresh, ensureOnline, chatModelOverride, chatConfigId,
  isPendingCharImage, isPendingSceneImage, isPendingPropImage,
  applyFinalPrompt, persistAssetRefs,
})
/** 弹窗 item 由列表派生，更新列表即同步弹窗（写共享数组条目，按契约留在主文件） */
function applyFinalPrompt(type, id, fp) {
  const list = type === 'character' ? chars.value : type === 'scene' ? scenes.value : propItems.value
  const target = list.find(x => x.id === id)
  if (target) Object.assign(target, { final_prompt: fp, finalPrompt: fp })
}
function updateCharacterVoice(id, voice) {
  const patch = { ...voice, voiceAudioUrl: voice.voice_audio_url, voiceAudioName: voice.voice_audio_name }
  const character = chars.value.find(item => item.id === id)
  if (character) Object.assign(character, patch)
}
function isPendingCharImage(id) {
  return pendingCharImageIds.value.includes(id)
}

function openImageViewer(src, title = '') {
  if (!src) return
  imageViewer.value = { open: true, src, title }
}

function closeImageViewer() {
  imageViewer.value = { open: false, src: '', title: '' }
}

async function saveAssetDetail() {
  const detail = assetDetail.value
  const item = assetDetailItem.value
  if (!detail.open || !item) return
  // 只提交真正修改过的字段：无修改保存不应触发后端的提示词失效置空
  const payload = {}
  let infoChanged = false
  if (detail.type === 'character') {
    if (assetDetailDraft.value.appearance !== (item.appearance || '')) payload.appearance = assetDetailDraft.value.appearance
    if (assetDetailDraft.value.styling !== (item.styling || '')) payload.styling = assetDetailDraft.value.styling
  } else if (detail.type === 'scene') {
    if (assetDetailDraft.value.prompt !== (item.prompt || '')) payload.prompt = assetDetailDraft.value.prompt
    if (assetDetailDraft.value.lighting !== (item.lighting || '')) payload.lighting = assetDetailDraft.value.lighting
  } else {
    if (assetDetailDraft.value.description !== (item.description || '')) payload.description = assetDetailDraft.value.description
  }
  infoChanged = Object.keys(payload).length > 0
  // 手动编辑过最终提示词才提交；空串视为清空
  if (assetPromptDirty.value) payload.final_prompt = assetPromptDraft.value.trim() || ''
  if (!infoChanged && !assetPromptDirty.value) {
    toast.info(t('episode.asset.noChanges'))
    return
  }
  savingAssetDetail.value = true
  try {
    if (detail.type === 'character') await characterAPI.update(item.id, payload)
    else if (detail.type === 'scene') await sceneAPI.update(item.id, payload)
    else await propAPI.update(item.id, payload)
    // 本地同步：手动编辑的提示词以草稿为准；仅信息字段变更时提示词已被后端置空
    const { final_prompt, ...infoPatch } = payload
    const promptValue = assetPromptDirty.value ? (payload.final_prompt || null) : (infoChanged ? null : (item.final_prompt || item.finalPrompt || null))
    Object.assign(item, infoPatch, { final_prompt: promptValue, finalPrompt: promptValue })
    const list = detail.type === 'character' ? chars.value : detail.type === 'scene' ? scenes.value : propItems.value
    const target = list.find(x => x.id === item.id)
    if (target) Object.assign(target, infoPatch, { final_prompt: promptValue, finalPrompt: promptValue })
    if (assetPromptDirty.value) assetPromptDraft.value = payload.final_prompt || ''
    assetPromptDirty.value = false
    toast.success(t('episode.asset.saved'))
  } catch (e) {
    toastError(e, { fallback: 'episode.asset.saveFailed' })
  } finally {
    savingAssetDetail.value = false
  }
}

function handleImageViewerKeydown(event) {
  if (event.key !== 'Escape') return
  if (imageViewer.value.open) closeImageViewer()
  else if (assetDetail.value.open) closeAssetDetail()
  else if (previewShot.value) closePreviewShot()
  else if (taskDrawer.value) closeTaskDrawer()
}

onMounted(() => {
  window.addEventListener('keydown', handleImageViewerKeydown)
})

onBeforeUnmount(() => {
  workflowRecoveryPollSequence += 1
  window.removeEventListener('keydown', handleImageViewerKeydown)
  stopTransitionPolling()
  stopMergePolling()
})

function isPendingSceneImage(id) {
  return pendingSceneImageIds.value.includes(id)
}


const allVideoTaskRows = computed(() => sbs.value.map((sb, index) => {
  const duration = Number(sb.duration || 5)
  const referenceCount = getShotReferenceImages(sb).length
  const sceneName = getSceneName(sb)
  const shotNumber = storyboardNumberOf(sb) || index + 1
  return {
    id: sb.id,
    index,
    shotNumber,
    storyboard: sb,
    title: sb.description || t('episode.vid.shotN', { n: String(shotNumber).padStart(2, '0') }),
    meta: sceneName,
    transitionKind: storyboardTransitionKind(sb),
    transitionLabel: storyboardTransitionLabel(sb),
    duration: Number.isFinite(duration) ? duration : 5,
    referenceCount,
    state: videoTaskState(sb),
    // 只有当前处于失败状态才显示错误,避免重试成功的分镜残留历史错误信息
    error: videoTaskState(sb) === 'failed' ? videoFailMessage(sb.id) : '',
  }
}))
// 列表筛选：点击顶部统计徽章过滤（再点一次取消）
const videoListFilter = ref('')
const STORYBOARD_TAG_PRESETS = [
  'transition', 'character', 'empty', 'dialogue', 'narration', 'combat', 'competition', 'memory',
]
const tagMenuSbId = ref(null)
function parseStoryboardTagValue(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? parsed : []
    } catch {}
  }
  return []
}
function storyboardTagList(sb) {
  const stored = parseStoryboardTagValue(sb?.tags)
  if (stored.length) return stored
  return parseStoryboardTagValue(sb?.auto_tags ?? sb?.autoTags)
}
function storyboardTagLabel(key) {
  return t(`episode.sb.tags.${key}`)
}
function toggleStoryboardTagMenu(sb) {
  tagMenuSbId.value = tagMenuSbId.value === sb?.id ? null : sb?.id
}
async function toggleStoryboardTag(sb, key) {
  if (!sb?.id || remoteReadonly.value) return
  const current = new Set(storyboardTagList(sb))
  if (current.has(key)) current.delete(key)
  else current.add(key)
  const next = [...current]
  try {
    await storyboardAPI.updateTags(sb.id, next)
    sb.tags = next
    sb.auto_tags = []
    tagMenuSbId.value = null
  } catch (e) {
    toastError(e)
  }
}
const videoTaskRows = computed(() => videoListFilter.value
  ? allVideoTaskRows.value.filter(task => task.state === videoListFilter.value)
  : allVideoTaskRows.value)
const videoTaskDoneCount = computed(() => allVideoTaskRows.value.filter(task => task.state === 'done').length)
const videoTaskFailedCount = computed(() => allVideoTaskRows.value.filter(task => task.state === 'failed').length)
function toggleVideoFilter(state) {
  videoListFilter.value = videoListFilter.value === state ? '' : state
}

// ===== 批量视频：多选模式（勾选状态注入 useVideoGeneration，确认弹窗与批次执行随生成域下沉） =====
const videoSelectMode = ref(false)
const selectedVideoSbIds = ref([])

function isVideoSbSelected(id) { return selectedVideoSbIds.value.includes(id) }
function toggleVideoSbSelect(id) {
  selectedVideoSbIds.value = isVideoSbSelected(id)
    ? selectedVideoSbIds.value.filter(item => item !== id)
    : [...selectedVideoSbIds.value, id]
}
function toggleVideoSelectMode() {
  videoSelectMode.value = !videoSelectMode.value
  if (!videoSelectMode.value) selectedVideoSbIds.value = []
}
function onVideoTaskRowClick(sb) {
  if (videoSelectMode.value) {
    toggleVideoSbSelect(sb.id)
    return
  }
  selectedSb.value = sb
  if (isCompact.value && !isComfyVideoMode.value) setTabletPane('edit')
}

// 镜头行长按/「更多」共用菜单：只提供生成、诊断和布局操作
const videoTaskMenu = ref({ show: false, x: 0, y: 0, items: [] })

function taskMenuItems(task) {
  const sb = task.storyboard
  const items = [
    {
      key: 'generate',
      label: videoTaskActionLabel(sb),
      disabled: videoTaskState(sb) === 'pending',
      action: () => clickGenVid(sb),
    },
  ]
  if (canRecoverVideo(task.id)) {
    items.push({
      key: 'regenerate',
      label: t('episode.recovery.newGeneration'),
      action: () => genVid(sb, { forceNew: true }),
    })
  }
  if (task.error) {
    items.push({
      key: 'diagnostics',
      label: t('episode.recovery.diagnostics'),
      action: () => copyVideoDiagnostics(task.id),
    })
  }
  items.push({
    key: 'resetLayout',
    label: t('tablet.resetLayout'),
    action: () => resetVideoCols(),
  })
  return items
}

function openTaskMenuAt(task, x, y) {
  videoTaskMenu.value = { show: true, x, y, items: taskMenuItems(task) }
}

function openTaskMenu(event, task) {
  const rect = event.currentTarget.getBoundingClientRect()
  openTaskMenuAt(task, rect.left, rect.bottom + 4)
}

const { onPointerDown: onVideoTaskLongPressDown, onContextMenu: onVideoTaskLongPressContextMenu } = useLongPress({
  onTrigger: (task, event) => {
    // 多选模式下长按属于选择操作，不打断当前批量选择流程
    if (videoSelectMode.value) return
    openTaskMenuAt(task, event.clientX, event.clientY)
  },
})

function onVideoTaskPointerDown(event, task) {
  onVideoTaskLongPressDown(event, task)
}

// 触控长按后的系统菜单：原语判定在本轮手势内才拦截，拦截后改用同一菜单
function onVideoTaskContextMenu(event, task) {
  onVideoTaskLongPressContextMenu(event)
  if (!event.defaultPrevented) return
  // 选择模式只阻止系统菜单，不再弹出自定义菜单
  if (videoSelectMode.value) return
  openTaskMenuAt(task, event.clientX, event.clientY)
}

// 旁白角色识别：按内容语言的关键词匹配（提取产物中的旁白角色不参与画面生成）
function isNarratorCharacter(char) {
  const text = `${char?.name || ''} ${char?.role || ''}`.toLowerCase()
  return ['旁白', '画外音', 'narrator', 'ナレーター', 'ナレーション', '내레이션', '해설'].some(k => text.includes(k))
}

const visualChars = computed(() => distinctAssetStates(chars.value.filter(c => !isNarratorCharacter(c))))
// 参考素材从项目级资产池合并：本集已关联资产用本地最新数据覆盖，其他剧集素材也可直接绑定
function mergeAssetsById(projectAssets, episodeAssets) {
  const map = new Map()
  for (const asset of projectAssets) map.set(asset.id, asset)
  for (const asset of episodeAssets) map.set(asset.id, asset)
  return [...map.values()]
}
const projectVisualChars = computed(() =>
  (drama.value?.characters || []).filter(c => !c.deleted_at && !c.deletedAt && !isNarratorCharacter(c)),
)
const projectSceneList = computed(() => (drama.value?.scenes || []).filter(s => !s.deleted_at && !s.deletedAt))
const projectPropList = computed(() => (drama.value?.props || []).filter(p => !p.deleted_at && !p.deletedAt))
const bindableChars = computed(() => mergeAssetsById(projectVisualChars.value, visualChars.value))
const bindableScenes = computed(() => mergeAssetsById(projectSceneList.value, scenes.value))
const bindableProps = computed(() => mergeAssetsById(projectPropList.value, propItems.value))
const episodeCharacterIdSet = computed(() => new Set(chars.value.map(c => c.id)))
// 全剧共享资产：scope=all 返回带 in_episode 标记（后端 snake_case），本集资产排前
// 本集相关的计数/批量/绑定判断都以 in_episode 为准，全剧列表仅用于展示
const isEpisodeScoped = item => !!(item?.in_episode ?? item?.inEpisode)
const inEpisodeScenes = computed(() => scenes.value.filter(isEpisodeScoped))
const inEpisodeProps = computed(() => propItems.value.filter(isEpisodeScoped))
const episodeSceneIdSet = computed(() => new Set(inEpisodeScenes.value.map(s => s.id)))
const episodePropIdSet = computed(() => new Set(inEpisodeProps.value.map(p => p.id)))
// 计划点9：selectedSb 声明位置前移（作为 useVideoGeneration 入参），ref 声明无时序副作用
const selectedSb = ref(null)
// ===== 过渡域（计划点9：AI 过渡创建/详情/断点/提示词/参考图/合并全链下沉 useEpisodeTransitions；
// 函数体自页面原样搬移；chatModelOverride/chatConfigId 模型注入仍在主文件、以函数句柄传入） =====
const {
  transitionCreate, transitionDetail, transitionDelete, transitionState, transitionPreparing,
  transitionPromptOpen, transitionPromptDrafts, transitionPromptBusy, transitionPromptDirty,
  transitionPromptAnalyzed, transitionRefBusy, mergeData, mergeDialog,
  TRANSITION_CUSTOM_DURATIONS,
  transitionCreateKindOptions, fadeStyleOptions, transitionCreateScenes, transitionCreatePairs,
  transitionKindOf, fadeStyleLabel, transitionKindLabel,
  openTransitionCreate, openTransitionCreateForBoundary, transitionCreatePairLabel,
  closeTransitionCreate, transitionCreateSubmit, editTransitionCustom, switchTransitionKind,
  storyboardTransitionKind, storyboardTransitionLabel,
  transitionBoundaries, summarizeTransitionBoundaries, transitionBoundaryForPair, transitionBoundariesFor,
  exportTransitionBoundaries, transitionSummary, allTransitionSummary, transitionProvider,
  transitionBusy, transitionSupported, storyboardNumberOf,
  transitionCards, transitionDetailBoundary, transitionDeleteBoundary, transitionDeletePair,
  transitionPairLabel, transitionStatusLabel, transitionStatusClass,
  isMergeBoundarySelected, toggleMergeBoundary, selectedBoundaryPayload,
  openTransitionDetail, closeTransitionDetail, askDeleteTransition, confirmDeleteTransition,
  openTransitionPreview, transitionDurationLabel,
  stopTransitionPolling, loadTransitions, transitionTargetCount, prepareTransitionsFor,
  generateMissingTransitions, retryTransitionItem, skipTransitionItem,
  transitionPromptKey, toggleTransitionPrompt, syncTransitionPromptDrafts,
  markTransitionPromptDirty, markTransitionPromptClean,
  transitionPromptEffectiveSource, transitionPromptSourceLabel, transitionPromptSourceClass,
  transitionTextModelPayload, transitionPromptDraftOf,
  analyzeTransitionItem, saveTransitionPromptItem, regenerateTransitionWithPrompt,
  transitionUploadedFrameUrl, transitionDetailEffectiveFrameUrl, transitionReferenceUrls,
  transitionReferenceLimit, transitionReferenceAllowed, transitionRefCountLabel,
  saveTransitionReferences, uploadTransitionSlotImage, resetTransitionSlot,
  addTransitionReferences, removeTransitionReference,
  mergeDialogBoundaries, mergeDialogReadyCount, mergeDialogSelectedCount,
  openMergeDialog, confirmMerge, doMerge, deleteMerge, mergeDownloadName,
  startMergePolling, stopMergePolling,
} = useEpisodeTransitions({
  epId, dramaId, episodeNumber, sbs, panel, refresh, hasVid, bindableScenes,
  exportSelectedReadyIds, activeMerge,
  mergeDialogHistory, closeMergeDialog, loadExportMerges, closeActiveMerge,
  openPreviewShot, ensureOnline, pickFile, pickFiles,
  chatModelOverride, chatConfigId,
})
// ===== 任务中心（计划点8：genTasks/pendingVideoIds/failedVideoMessages 三件套单点维护于 useTaskCenter；
// 共享状态只读入参，refresh/hasVid/loadTransitions/genTaskTargetLabel 以函数句柄注入；
// genTaskTargetLabel 依赖过渡域的 transitionBoundaries，按契约留在主文件） =====
const {
  genTasks, pendingVideoIds, failedVideoMessages, genMerges,
  taskDrawer, taskCenterData, taskCenterTab, clearTasks,
  openTaskDrawer, closeTaskDrawer, loadGenTasks,
  genTaskActiveCount, genTaskDoneCount, genTaskFailedCount,
  taskCenterActiveCount, taskCenterDoneCount, taskCenterFailedCount, genTaskClearableCount,
  confirmClearGenTasks, isEpisodeComfyTask, genTaskRows,
  taskCenterRows, visibleTaskCenterRows, taskCenterTabs,
  genTaskKindLabel, genTaskStatusLabel, genTaskStateClass, genTaskPreviewSrc, genTaskDuration,
} = useTaskCenter({ epId, sbs, refresh, hasVid, loadTransitions, genTaskTargetLabel })
// ===== 视频生成域（双模式配置/分辨率/原生音频/声音设计开关/模型能力/生成门禁/单镜与批量生成/
// 失败恢复链路下沉 useVideoGeneration；分镜内容与素材绑定只读，变更回到计划修订） =====
const {
  batchVideoConfirm, batchVideoConcurrency, videoBatch, videoBatchActive, videoBatchProgress,
  videoPromptBatch, videoPromptGeneratingIds,
  episodeVideoMode, isComfyVideoMode, isComfyConfig, comfyConfigs, nativeVideoConfigs, videoModelConfigs,
  lockedVideoConfigId, videoModelOptions, defaultVideoModelLabel, selectedVideoConfig,
  videoLocalShim, videoCapabilityOpts, isWan3Video, isLocalH3Video, refImageLimit,
  resolutionProvider, resolutionModel, resolutionOptions, episodeResolution,
  videoAudioModeOptions, episodeVideoAudioMode, showNativeAudioDubbingHint,
  dramaAspectRatio, effectiveVideoModelLabel, episodeResolutionLabel, episodeResolutionShort,
  effectiveVideoDuration, videoDurationMax, videoDurationOverLimit, batchVideoTotalDuration,
  isPendingVideo, videoFailMessage, videoModerationHint, videoTaskState, latestVideoTask,
  recoverableVideoCount, canRecoverVideo, videoAwaitingDelivery, videoErrorLabel,
  videoTaskStatusLabel, videoTaskActionLabel,
  toggleIncludeSoundDesign, changeEpisodeResolution, changeEpisodeVideoAudioMode,
  openBatchVideoConfirm, batchVideos, retryFailedVideos,
  refreshVideoBatch, startVideoBatchPolling, stopBatchVideo, confirmBatchVideos,
  batchVideoPrompts, genVideoPrompt, genVid, pollVideoPromptBatch,
  copyVideoDiagnostics, copyTaskDiagnostics, recoverVideo, recoverTask,
} = useVideoGeneration({
  epId, dramaId, sbs, selectedSb, episode, drama, videoConfigs, videoModel, dubbingEnabled,
  genTasks, pendingVideoIds, failedVideoMessages, loadGenTasks,
  refresh, hasVid, toggleVideoSelectMode, videoSelectMode, selectedVideoSbIds,
  chatModelOverride, chatConfigId, collectModelOptions, bareModelName, ownerConfigId,
  configModels, findModelOption,
  getStoryboardCharacters, getStoryboardProps, getSceneName,
  getPromptReferenceEntries, getPromptReferencedFrameEntries, finalGenerationPrompt,
  watchAsyncResult, sleep,
  requireWorkflowAction, requireWorkflowActionFresh, workflowActionEnabled, workflowActionReason,
  busyVideoShots,
})

// 生成可选模型列表：配置中的模型数组（首位为配置默认）；API 可能返回数组或 JSON 字符串
function configModels(cfg) {
  const raw = cfg?.model
  if (!raw) return []
  if (Array.isArray(raw)) return raw.filter(Boolean)
  try { const m = JSON.parse(raw); return Array.isArray(m) ? m.filter(Boolean) : [m].filter(Boolean) } catch { return [raw].filter(Boolean) }
}
// 汇总该类型全部启用配置的模型（按优先级排序），选中模型时连同所属配置一起调用
// 选中值使用 'provider/model#configId' 复合键：同名模型可能来自不同配置（本地 shim 与云端官方），必须区分
function collectModelOptions(cfgs) {
  const seen = new Set()
  const out = []
  const sorted = [...cfgs].filter(c => c.is_active).sort((a, b) => (b.priority || 0) - (a.priority || 0))
  for (const c of sorted) {
    for (const m of configModels(c)) {
      const key = `${c.provider}/${m}#${c.id}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ key, model: m, provider: c.provider, configId: c.id, configName: c.name || c.provider })
    }
  }
  return out
}
// 复合键 → 裸模型名（后端适配器按厂商校验模型名，不能带 provider 前缀与配置后缀）
function bareModelName(key) {
  if (!key) return ''
  const base = key.split('#')[0]
  const i = base.indexOf('/')
  return i >= 0 ? base.slice(i + 1) : base
}
// 精确匹配优先；旧版存的是 'provider/model' 或裸模型名，按模型名回落到锁定/最高优先级配置
function findModelOption(options, key) {
  if (!key) return null
  const exact = options.find(o => o.key === key)
  if (exact) return exact
  const legacy = key.split('#')[0]
  const bare = bareModelName(key)
  const candidates = options.filter(o => o.model === bare || `${o.provider}/${o.model}` === legacy)
  return candidates[0] || null
}
function ownerConfigId(options, key) {
  return findModelOption(options, key)?.configId || undefined
}
function hasMultiConfigs(options) {
  return new Set(options.map(o => o.configId)).size > 1
}
const textModelOptions = computed(() => collectModelOptions(textConfigs.value))
const imageModelOptions = computed(() => collectModelOptions(imageConfigs.value))


// 配置变化后校验持久化的模型是否仍存在（配置被删/模型被移除时回退默认，避免把失效模型传给后端）
function pruneStaleModel(modelRef, optionsRef) {
  watch(optionsRef, opts => {
    if (!modelRef.value || !opts.length) return
    if (opts.some(o => o.key === modelRef.value)) return
    // 旧版本地存储是裸模型名或 'provider/model'：能对上则升级为带配置的复合键，对不上回退默认
    const legacy = opts.filter(o => o.model === modelRef.value || `${o.provider}/${o.model}` === modelRef.value)
    modelRef.value = legacy.length ? legacy[0].key : ''
  }, { immediate: true })
}
pruneStaleModel(chatModel, textModelOptions)
pruneStaleModel(imageModel, imageModelOptions)
// 视频模型不走通用清理：失效选项由 syncVideoModelWithEpisode 静默回退，避免触发配置写回
const textModelMultiCfg = computed(() => hasMultiConfigs(textModelOptions.value))
const imageModelMultiCfg = computed(() => hasMultiConfigs(imageModelOptions.value))
const videoModelMultiCfg = computed(() => hasMultiConfigs(videoModelOptions.value))

// ===== 顶栏视频模型 ↔ 集锁定配置 =====
// 视频生成按集的 video_config_id 锁定服务配置：顶栏切换写回该字段，
// 刷新或切集时再按字段恢复（配置内具体模型按集记忆），避免全局 localStorage 串到其他集。
const videoConfigReady = ref(false)
let videoModelSilent = false
let videoConfigWritePending = 0
let confirmedVideoConfigId = null
let videoConfigWriteSeq = 0
let videoConfigWriteQueue = Promise.resolve()

function episodeVideoModelStoreKey() {
  return `huobao:model:video:episode:${episode.value?.id || 0}`
}
function readEpisodeVideoModel() {
  try { return localStorage.getItem(episodeVideoModelStoreKey()) || '' } catch { return '' }
}
function setVideoModelQuietly(key) {
  videoModelSilent = true
  videoModel.value = key
  videoModelSilent = false
}

function syncVideoModelWithEpisode() {
  if (!episode.value || !videoModelOptions.value.length) return
  // 写回未完成时不要用旧锁定值把刚选的模型拉回去
  if (videoConfigWritePending > 0) return
  const lockedId = Number(lockedVideoConfigId.value) || 0
  const selected = findModelOption(videoModelOptions.value, videoModel.value)
  let target = null
  if (lockedId) {
    const stored = findModelOption(videoModelOptions.value, readEpisodeVideoModel())
    target = selected?.configId === lockedId
      ? selected
      : stored?.configId === lockedId
        ? stored
        : videoModelOptions.value.find(o => o.configId === lockedId) || null
  } else if (!videoConfigReady.value) {
    target = selected || findModelOption(videoModelOptions.value, readEpisodeVideoModel())
  }
  if (target && target.key !== videoModel.value) setVideoModelQuietly(target.key)
  else if (!target && videoModel.value && !selected) setVideoModelQuietly('')
  confirmedVideoConfigId = lockedId || null
  videoConfigReady.value = true
}
watch([videoModelOptions, lockedVideoConfigId, () => episode.value?.id], syncVideoModelWithEpisode)

// 配置内具体模型按集记忆；配置本身仍以集锁定为准
watch(videoModel, key => {
  if (!videoConfigReady.value) return
  try {
    if (key) localStorage.setItem(episodeVideoModelStoreKey(), key)
    else localStorage.removeItem(episodeVideoModelStoreKey())
  } catch { /* 静默 */ }
})

// 顶栏切换模型时把所属配置写回集：串行执行，只落最后一次选择；失败回滚选择与锁定值。
watch(videoModel, (key, prevKey) => {
  if (videoModelSilent || !videoConfigReady.value || !episode.value?.id || !key) return
  const configId = ownerConfigId(videoModelOptions.value, key)
  if (!configId) return
  const seq = ++videoConfigWriteSeq
  videoConfigWritePending++
  videoConfigWriteQueue = videoConfigWriteQueue.catch(() => {}).then(async () => {
    try {
      if (seq !== videoConfigWriteSeq) return
      const prevLocked = confirmedVideoConfigId ?? (Number(lockedVideoConfigId.value) || null)
      const targetConfig = videoConfigs.value.find(config => config.id === configId)
      const comfyTarget = isComfyConfig(targetConfig)
      // ComfyUI 配置单独写入 comfyui_config_id，原生/云端仍写 video_config_id
      await episodeAPI.update(epId.value, comfyTarget ? { comfyui_config_id: configId } : { video_config_id: configId })
      if (seq !== videoConfigWriteSeq) return
      if (episode.value) {
        if (comfyTarget) episode.value.comfyui_config_id = configId
        else episode.value.video_config_id = configId
      }
      confirmedVideoConfigId = configId
      toast.success(t('episode.topbar.videoConfigSwitched', { name: bareModelName(key) }))
      if (comfyTarget) {
        void loadComfyPreview(configId)
        if (isComfyVideoMode.value) void loadComfyUiSession(configId)
      }
    } catch (e) {
      if (seq !== videoConfigWriteSeq) return
      setVideoModelQuietly(prevKey)
      if (episode.value) {
        if (isComfyConfig(videoConfigs.value.find(config => config.id === configId))) episode.value.comfyui_config_id = prevLocked
        else episode.value.video_config_id = prevLocked
      }
      toastError(e)
    } finally {
      videoConfigWritePending--
    }
  })
}, { flush: 'sync' })

// ===== 视频制作双模式：原生逐镜头 / ComfyUI 整集工作流（计划点8：状态与动作下沉 useComfyEpisode，
// changeEpisodeVideoMode 因写 episode 字段与模型回写按契约留在主文件） =====
const {
  comfyPreview, comfyPreviewLoading, comfyPreviewError, comfyRunning,
  comfyUiUrl, comfyUiLoading, comfyUiError, comfyUiExpiresAt, comfyUiGateway, comfyUiFrameKey,
  comfyConfigName, comfyPendingTaskId, comfyPreviewConfigId,
  loadComfyPreview, loadComfyUiSession, resetComfyUiSession, reloadComfyUi, openComfyUI, goComfySettings,
  runComfyEpisode, pollComfyEpisode,
} = useComfyEpisode({
  epId, episode, sbs, isComfyVideoMode, selectedVideoConfig, videoConfigs,
  videoModelOptions, videoModel, findModelOption,
  genTasks, isEpisodeComfyTask, loadGenTasks, refresh, sleep,
  requireWorkflowAction,
})

async function changeEpisodeVideoMode(mode) {
  if (!episode.value || mode === episodeVideoMode.value) return
  const prev = episodeVideoMode.value
  episode.value.video_mode = mode
  try {
    await episodeAPI.update(epId.value, { video_mode: mode })
    if (mode === 'comfyui') {
      const active = [...comfyConfigs.value]
        .filter(config => config.is_active)
        .sort((a, b) => (b.priority || 0) - (a.priority || 0))
      const fallback = active.find(config => config.id === Number(episode.value.comfyui_config_id)) || active[0]
      if (fallback && Number(episode.value.comfyui_config_id) !== fallback.id) {
        await episodeAPI.update(epId.value, { comfyui_config_id: fallback.id })
        episode.value.comfyui_config_id = fallback.id
      }
      if (fallback) {
        const option = videoModelOptions.value.find(o => o.configId === fallback.id)
        if (option && videoModel.value !== option.key) setVideoModelQuietly(option.key)
      }
      await loadComfyPreview(fallback?.id)
      void loadComfyUiSession(fallback?.id)
      toast.success(t('episode.comfy.modeSwitchedComfy'))
    } else {
      const locked = nativeVideoConfigs.value.find(config => config.id === Number(episode.value.video_config_id) && config.is_active)
      const fallback = locked || [...nativeVideoConfigs.value]
        .filter(config => config.is_active)
        .sort((a, b) => (b.priority || 0) - (a.priority || 0))[0]
      if (fallback) {
        const option = videoModelOptions.value.find(o => o.configId === fallback.id)
        if (option && videoModel.value !== option.key) setVideoModelQuietly(option.key)
      }
      comfyPreview.value = null
      comfyPreviewError.value = ''
      resetComfyUiSession()
      toast.success(t('episode.comfy.modeSwitchedNative'))
    }
  } catch (e) {
    episode.value.video_mode = prev
    toastError(e)
  }
}

// Production step helpers
function extractTargetText(target) {
  if (target === 'characters') return t('common.role')
  if (target === 'scenes') return t('common.scene')
  if (target === 'props') return t('common.prop')
  return { animals: '动物', items: '物品', systems: '系统' }[target] || target
}

function genTaskTargetLabel(task) {
  if (task.type === 'video' && isEpisodeComfyTask(task)) return t('episode.tasks.wholeEpisode')
  if (task.type === 'audio' && task.stage?.startsWith('tts.')) return t('episode.tasks.ttsTitle')
  // 文本/音频运行记录只有 stage，用它还原“这条任务在做什么”
  if (task.stage === 'video_prompts') return t('episode.tasks.runVideoPrompts')
  if (typeof task.stage === 'string' && task.stage.startsWith('extract.')) {
    return t('episode.tasks.runExtract', { target: extractTargetText(task.stage.slice('extract.'.length)) })
  }
  if (task.stage === 'take_batch') return t('episode.tasks.runTakeBatch')
  if (task.stage === 'dub') return t('episode.tasks.runDub')
  if (task.transition_id) {
    const boundary = transitionBoundaries.value.find(b => b.id === task.transition_id)
    return boundary
      ? t('episode.tasks.transitionPair', { from: boundary.from_number, to: boundary.to_number })
      : t('episode.tasks.transitionShort', { id: task.transition_id })
  }
  if (task.storyboard_id) {
    const sb = sbs.value.find(x => x.id === task.storyboard_id)
    return t('episode.tasks.sbN', { n: sb?.storyboard_number ?? sb?.storyboardNumber ?? task.storyboard_id })
  }
  if (task.character_id) {
    const c = chars.value.find(x => x.id === task.character_id)
    return `${t('common.role')} · ${c?.name || task.character_id}`
  }
  if (task.scene_id) {
    const s = scenes.value.find(x => x.id === task.scene_id)
    return `${t('common.scene')} · ${s?.location || task.scene_id}`
  }
  if (task.prop_id) {
    const p = propItems.value.find(x => x.id === task.prop_id)
    return `${t('common.prop')} · ${p?.name || task.prop_id}`
  }
  return t('episode.tasks.generic')
}


const stepLabels = computed(() => [t('episode.script.raw'), t('episode.script.rewrite')])

const charImgCount = computed(() => visualChars.value.filter(c => c.image_url || c.imageUrl).length)
const sceneImgCount = computed(() => inEpisodeScenes.value.filter(s => s.image_url || s.imageUrl).length)
const propImgCount = computed(() => inEpisodeProps.value.filter(p => p.image_url || p.imageUrl).length)
const shotVidCount = computed(() => sbs.value.filter(s => s.video_url || s.videoUrl).length)
const visualCharTotal = computed(() => visualChars.value.length)
const pendingCharacterImageCount = computed(() => Math.max(visualCharTotal.value - charImgCount.value, 0))
const pendingSceneImageCount = computed(() => Math.max(inEpisodeScenes.value.length - sceneImgCount.value, 0))
const pendingAssetImageCount = computed(() => pendingCharacterImageCount.value + pendingSceneImageCount.value)
const assetTotalCount = computed(() => visualCharTotal.value + inEpisodeScenes.value.length + inEpisodeProps.value.length)
const assetReadyCount = computed(() => charImgCount.value + sceneImgCount.value + propImgCount.value)

const storyboardTabs = computed(() => [
  { id: 'videos', label: t('episode.prod.videos'), icon: Clapperboard },
  { id: 'dubbing', label: t('workbench.title'), icon: AudioLines },
  { id: 'export', label: t('delivery.entry'), icon: Download },
])
const prodTabDefs = storyboardTabs

function goStoryboardTab(tab) {
  if (!['videos', 'dubbing', 'export'].includes(String(tab))) return
  panel.value = 'storyboard'
  prodTab.value = String(tab)
}

const mainStageDefs = computed(() => ([
  { id: 'source', label: t('episode.workflowState.nodes.source'), desc: t('episode.workflowState.descriptions.source'), icon: FileText },
  { id: 'd0', label: t('episode.workflowState.nodes.d0'), desc: t('episode.workflowState.descriptions.d0'), icon: Sparkles },
  { id: 'script', label: t('episode.workflowState.nodes.script'), desc: t('episode.workflowState.descriptions.script'), icon: FileText },
  { id: 'assets', label: t('episode.workflowState.nodes.assets'), desc: t('episode.workflowState.descriptions.assets'), icon: Users },
  { id: 'd1', label: t('episode.workflowState.nodes.d1'), desc: t('episode.workflowState.descriptions.d1'), icon: Workflow },
  { id: 'storyboard', label: t('episode.workflowState.nodes.storyboard'), desc: t('episode.workflowState.descriptions.storyboard'), icon: Clapperboard },
]))

const activeWorkbenchKey = computed(() => {
  if (panel.value !== 'storyboard') return ''
  if (prodTab.value === 'dubbing') return 'workbench:dubbing'
  if (prodTab.value === 'export') return 'workbench:export'
  return ''
})

const sidebarSections = computed(() => {
  const mainItems = mainStageDefs.value.map(stage => {
    const state = workflowState.value?.nodes?.[stage.id]?.state || 'missing'
    return {
      key: stage.id,
      label: stage.label,
      desc: stage.desc,
      icon: stage.icon,
      state,
      active: activeSubStepKey.value === stage.id,
      done: ['current', 'complete'].includes(state),
      running: ['running', 'recovering'].includes(state),
      locked: false,
      reason: '',
      workbench: false,
    }
  })
  const currentFilmId = Number(currentDeliveryFilmId.value || 0)
  const filmRequired = !currentFilmId
  const workbenchItems = [
    {
      key: 'workbench:export',
      label: t('episode.sidebar.workbenches.export'),
      desc: t('episode.sidebar.workbenches.exportDesc'),
      icon: Download,
      state: 'current',
      active: activeWorkbenchKey.value === 'workbench:export',
      done: false,
      running: false,
      locked: false,
      reason: '',
      workbench: true,
    },
    {
      key: 'workbench:dubbing',
      label: t('episode.sidebar.workbenches.dubbing'),
      desc: t('episode.sidebar.workbenches.dubbingDesc'),
      icon: AudioLines,
      state: filmRequired ? 'blocked' : 'ready',
      active: activeWorkbenchKey.value === 'workbench:dubbing',
      done: false,
      running: false,
      locked: filmRequired,
      reason: filmRequired ? t('episode.sidebar.workbenches.currentFilmRequired') : '',
      workbench: true,
    },
    {
      key: 'workbench:edit',
      label: t('episode.sidebar.workbenches.edit'),
      desc: t('episode.sidebar.workbenches.editDesc'),
      icon: Scissors,
      state: filmRequired ? 'blocked' : 'ready',
      active: false,
      done: false,
      running: false,
      locked: filmRequired,
      reason: filmRequired ? t('episode.sidebar.workbenches.currentFilmRequired') : '',
      workbench: true,
    },
  ]
  const mainActive = mainItems.some(item => item.active)
  const mainDone = mainItems.every(item => item.done)
  const workbenchActive = workbenchItems.some(item => item.active)
  return [
    {
      id: 'main-chain',
      label: t('episode.sidebar.mainChain'),
      state: mainActive ? 'active' : mainDone ? 'done' : 'pending',
      items: mainItems,
    },
    {
      id: 'workbenches',
      label: t('episode.sidebar.workbenches.title'),
      state: workbenchActive ? 'active' : 'none',
      items: workbenchItems,
    },
  ]
})

const activeMainStage = computed(() => {
  if (panel.value === 'flow') return 'flow'
  return panel.value
})
const currentWorkflowNode = computed(() => workflowState.value?.nodes?.[activeMainStage.value] || null)

function mainStageDone(stageId) {
  return ['current', 'complete'].includes(workflowState.value?.nodes?.[stageId]?.state)
}

const WORKFLOW_STAGE_ALIASES = {
  flow: 'flow',
  'flow:overview': 'flow',
  raw: 'source',
  content: 'source',
  'script:raw': 'source',
  source: 'source',
  d0: 'd0',
  preproduction: 'd0',
  'director:preproduction': 'd0',
  script: 'script',
  'script:rewrite': 'script',
  assets: 'assets',
  'storyboard:assets': 'assets',
  'prod:assets': 'assets',
  d1: 'd1',
  production: 'd1',
  'director:production': 'd1',
  storyboard: 'storyboard',
  'storyboard:dubbing': 'storyboard',
  'storyboard:export': 'storyboard',
  videos: 'storyboard',
  video: 'storyboard',
  'video:generate': 'storyboard',
  'prod:videos': 'storyboard',
  export: 'video:export',
  'export:merge': 'video:export',
  'video:export': 'video:export',
  lines: 'dub:lines',
  voices: 'dub:voices',
  generate: 'dub:generate',
  preview: 'dub:preview',
}

function normalizeWorkflowTarget(value) {
  const raw = String(value || '')
  return WORKFLOW_STAGE_ALIASES[raw] || raw
}

function goMainStage(rawStageId) {
  const stageId = normalizeWorkflowTarget(rawStageId)
  if (stageId === 'flow') {
    panel.value = 'flow'
    return
  }
  if (stageId === 'source') {
    panel.value = 'source'
    return
  }
  if (stageId === 'script') {
    panel.value = 'script'
    return
  }
  if (stageId === 'd0' || stageId === 'd1') {
    panel.value = stageId
    return
  }
  if (stageId === 'assets') {
    panel.value = 'assets'
    return
  }
  if (stageId === 'storyboard') {
    panel.value = 'storyboard'
    prodTab.value = 'videos'
    return
  }
  if (stageId === 'video:export') {
    panel.value = 'storyboard'
    prodTab.value = 'export'
  }
}

const activeSubStepKey = computed(() => {
  if (panel.value === 'flow') return 'flow:overview'
  if (activeWorkbenchKey.value) return activeWorkbenchKey.value
  return activeMainStage.value
})

const { setStage: setPresenceStage } = usePresence()
watch(activeSubStepKey, key => setPresenceStage(key), { immediate: true })

// ===== 平板页签 / 步骤抽屉 / 播放器暂停 =====
const TABLET_PANES = ['shots', 'edit', 'preview']

function pauseMainPlayer() {
  videoPlayerEl.value?.pause()
}
function pauseVideosExceptMain() {
  const root = videoWorkbenchEl.value
  if (!root) return
  root.querySelectorAll('video').forEach((el) => {
    if (el !== videoPlayerEl.value && !el.paused) el.pause()
  })
}
function setTabletPane(pane) {
  if (!isCompact.value) return
  if ((pane === 'edit' || pane === 'preview') && !selectedSb.value) {
    const first = videoTaskRows.value[0]
    if (first) selectedSb.value = videoTaskRows.value[0].storyboard
  }
  const previous = tabletPane.value
  tabletPane.value = pane
  if (pane === 'preview') nextTick(() => pauseVideosExceptMain())
  else if (previous === 'preview') pauseMainPlayer()
}
function onTabletTabsKeydown(event, pane) {
  const index = TABLET_PANES.indexOf(pane)
  let next = null
  if (event.key === 'ArrowLeft') next = (index + TABLET_PANES.length - 1) % TABLET_PANES.length
  else if (event.key === 'ArrowRight') next = (index + 1) % TABLET_PANES.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = TABLET_PANES.length - 1
  if (next === null) return
  event.preventDefault()
  const target = TABLET_PANES[next]
  setTabletPane(target)
  nextTick(() => document.getElementById(`video-tab-${target}`)?.focus())
}

const stepsDrawerHistory = useOverlayHistory(() => closeStepsDrawer())

function scrollActiveStepIntoView(mode = 'horizontal') {
  nextTick(() => {
    const root = pipelineEl.value
    const active = root?.querySelector('.pipe-item.active')
    if (!root || !active) return
    if (mode === 'vertical') {
      const top = active.offsetTop - root.clientHeight / 2 + active.clientHeight / 2
      root.scrollTo({ top, behavior: 'smooth' })
      return
    }
    const left = active.offsetLeft - root.clientWidth / 2 + active.clientWidth / 2
    root.scrollTo({ left, behavior: 'smooth' })
  })
}
function focusStepsDrawer() {
  const root = stepsDrawerEl.value
  // 媒体控件（音频/视频）同样可聚焦；没有按钮类元素时回落到它们
  const first = root?.querySelector('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    || root?.querySelector('audio[controls], video[controls]')
  first?.focus()
}
function openStepsDrawer() {
  pauseMainPlayer()
  stepsDrawerOpen.value = true
  stepsDrawerHistory.open()
  nextTick(() => {
    focusStepsDrawer()
    scrollActiveStepIntoView('vertical')
  })
}
function closeStepsDrawer() {
  stepsDrawerOpen.value = false
  stepsDrawerHistory.close()
}
function onStepsDrawerKeydown(event) {
  if (!stepsDrawerOpen.value || event.key !== 'Tab') return
  const root = stepsDrawerEl.value
  if (!root) return
  const focusables = Array.from(root.querySelectorAll('button, a[href], input, select, textarea, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.disabled && el.getAttribute('aria-hidden') !== 'true')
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

function startEpisodeTour() {
  if (isCompact.value) setTabletPane('shots')
  if (isNarrow.value) {
    openStepsDrawer()
    setTimeout(() => startTour('episode', EPISODE_TOUR, t), 260)
    return
  }
  startTour('episode', EPISODE_TOUR, t)
}

watch(isNarrow, (narrow) => { if (!narrow && stepsDrawerOpen.value) closeStepsDrawer() })
watch([activeSubStepKey, viewportWidth], () => {
  if (viewportWidth.value <= 1080) scrollActiveStepIntoView('horizontal')
})

// 步骤跑马灯：业务对象固定为原文 → D0 → 剧本 → 资产 → D1 → 分镜。
const mainProgressSteps = computed(() => mainStageDefs.value.map(stage => ({
  id: stage.id,
  label: stage.label,
})))
const currentMainIdx = computed(() => {
  const i = mainProgressSteps.value.findIndex(s => s.id === activeMainStage.value)
  return i < 0 ? 0 : i
})

const sidebarProgressSteps = computed(() => {
  if (panel.value !== 'flow') return mainProgressSteps.value
  return (productionFlowSummary.value?.stageOrder || []).map(id => ({
    id,
    label: t(`episode.productionFlow.stages.${id}.name`),
  }))
})

const sidebarProgressCount = computed(() => {
  if (panel.value === 'flow') {
    return `${Number(productionFlowSummary.value?.done || 0)}/${Number(productionFlowSummary.value?.total || sidebarProgressSteps.value.length || 11)}`
  }
  return `${currentMainIdx.value + 1}/${mainProgressSteps.value.length}`
})

function goSidebarProgressStep(stepId) {
  if (panel.value === 'flow') {
    goProductionFlowStage(stepId)
    return
  }
  goMainStage(stepId)
}

function goSubStep(rawKey) {
  const raw = String(rawKey || '')
  if (isNarrow.value && stepsDrawerOpen.value) closeStepsDrawer()
  if (raw === 'flow' || raw === 'flow:overview') {
    panel.value = 'flow'
    return
  }
  if (raw === 'storyboard:assets') {
    panel.value = 'assets'
    return
  }
  if (raw === 'storyboard:dubbing') {
    panel.value = 'storyboard'
    prodTab.value = 'dubbing'
    return
  }
  if (raw === 'storyboard:export') {
    panel.value = 'storyboard'
    prodTab.value = 'export'
    return
  }
  if (raw === 'video:generate' || raw === 'videos') {
    panel.value = 'storyboard'
    prodTab.value = 'videos'
    return
  }
  if (raw === 'video:export' || raw === 'export' || raw === 'export:merge') {
    panel.value = 'storyboard'
    prodTab.value = 'export'
    return
  }
  if (raw === 'workbench:export') {
    panel.value = 'storyboard'
    prodTab.value = 'export'
    return
  }
  if (raw === 'workbench:dubbing') {
    const filmId = Number(currentDeliveryFilmId.value || 0)
    if (!filmId) {
      toast.warning(t('episode.sidebar.workbenches.currentFilmRequired'))
      panel.value = 'storyboard'
      prodTab.value = 'export'
      return
    }
    void openFilmInMix(filmId)
    return
  }
  if (raw === 'workbench:edit') {
    const filmId = Number(currentDeliveryFilmId.value || 0)
    if (!filmId) {
      toast.warning(t('episode.sidebar.workbenches.currentFilmRequired'))
      panel.value = 'storyboard'
      prodTab.value = 'export'
      return
    }
    void openFilmInEdit(filmId)
    return
  }
  if (raw.startsWith('dub:') || ['lines', 'voices', 'generate', 'preview'].includes(raw)) {
    panel.value = 'storyboard'
    prodTab.value = 'dubbing'
    const stepKey = raw.startsWith('dub:') ? raw.replace('dub:', '') : raw
    const step = DUB_STEP_KEYS.indexOf(stepKey)
    dubStep.value = step >= 0 ? step : 0
    return
  }
  goMainStage(normalizeWorkflowTarget(raw))
}

function activateSidebarItem(item) {
  if (!item) return
  if (item.locked) {
    toast.warning(item.reason || t('episode.sidebar.workbenches.currentFilmRequired'))
    panel.value = 'storyboard'
    prodTab.value = 'export'
    return
  }
  goSubStep(item.key)
}

function goProductionFlowStage(stageId) {
  const d0Current = ['current', 'complete'].includes(workflowState.value?.nodes?.d0?.state)
  if (stageId === 'rewrite') {
    goSubStep(d0Current ? 'script' : 'd0')
    return
  }
  if (['extract', 'voices', 'asset_images'].includes(stageId)) {
    panel.value = 'assets'
    scrollToWorkflowTarget(`asset-stage-${stageId}`)
    return
  }
  if (stageId === 'storyboard_plan') {
    goSubStep('d1')
    return
  }
  if (stageId === 'dub') {
    goSubStep('dub:lines')
    return
  }
  if (['sound_plan', 'plan_pair', 'storyboards', 'video_prompts', 'videos'].includes(stageId)) {
    openStoryboardSubstage(stageId)
    return
  }
  panel.value = 'flow'
}

function scrollToWorkflowTarget(id) {
  nextTick(() => requestAnimationFrame(() => {
    document.getElementById(id)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }))
}

function openStoryboardFlow() {
  const n = episode.value?.episode_number ?? episode.value?.episodeNumber ?? episodeNumber
  navigateTo(`/drama/${dramaId}/episode/${n}/flow`)
}

function openStoryboardSubstage(stageId) {
  // 分镜计划被上游挡住时，行内 CTA 会把目标步骤（导演拍摄方案/剧本/资产）传进来。
  // 这些是主面板阶段，不是分镜子步骤，直接切主阶段，不能再按分镜滚动。
  if (['d0', 'd1', 'script', 'assets'].includes(stageId)) {
    goMainStage(stageId)
    return
  }
  const dubKeys = {
    lines_prepare: 'lines',
    voice_assign: 'voices',
    sound_generate: 'generate',
    dub: 'preview',
    mix: 'preview',
    subtitles: 'preview',
  }
  if (dubKeys[stageId]) {
    panel.value = 'storyboard'
    prodTab.value = 'dubbing'
    dubStep.value = Math.max(0, DUB_STEP_KEYS.indexOf(dubKeys[stageId]))
    return
  }
  if (['edit', 'export', 'confirm'].includes(stageId)) {
    panel.value = 'storyboard'
    prodTab.value = 'export'
    scrollToWorkflowTarget(`export-stage-${stageId}`)
    return
  }
  panel.value = 'storyboard'
  prodTab.value = 'videos'
  // 分镜内部步骤默认收在 4 段概览里，先展开所在段再滚动，否则目标节点不存在。
  storyboardWorkflowRef.value?.openStageGroup?.(stageId)
  nextTick(() => scrollToWorkflowTarget(`storyboard-substage-${stageId}`))
}

function openSelectedShotPlanRevision() {
  if (remoteReadonly.value) return
  openStoryboardSubstage('plan')
}

function goExportCheck(stage) {
  const targets = { lines: 'dub:lines', videos: 'video:generate', preview: 'dub:preview', generate: 'dub:generate' }
  if (targets[stage]) goSubStep(targets[stage])
}

const pipelineTotal = computed(() => panel.value === 'flow'
  ? Number(productionFlowSummary.value?.total || 11)
  : mainProgressSteps.value.length)
const pipelineProgress = computed(() => panel.value === 'flow'
  ? Number(productionFlowSummary.value?.done || 0)
  : mainProgressSteps.value.filter(step => mainStageDone(step.id)).length)

const currentStageLabel = computed(() => {
  if (panel.value === 'flow') return t('episode.productionFlow.eyebrow')
  if (panel.value === 'storyboard' && prodTab.value === 'dubbing') {
    return t('episode.stage.dubStage', { step: dubStageLabel.value })
  }
  if (panel.value === 'storyboard' && prodTab.value === 'export') {
    if (deliveryConfirmed.value) return t('episode.stage.exportConfirmed')
    if (currentDeliveryFilmId.value) return t('episode.stage.exportConfirmPending')
    return t('episode.stage.exportWaiting')
  }
  const node = currentWorkflowNode.value
  if (!node) return t('episode.workflowState.loading')
  return t('episode.workflowState.stageLabel', {
    node: t(`episode.workflowState.nodes.${node.id}`),
    state: t(`episode.workflowState.states.${node.state}`),
  })
})

const dubStageLabel = computed(() => {
  const labels = [
    t('workbench.stepLines'),
    t('workbench.stepVoices'),
    t('workbench.stepGenerate'),
    t('workbench.stepPreview'),
  ]
  return labels[dubStep.value] || labels[0]
})

const currentMainStageLabel = computed(() => {
  const current = mainStageDefs.value.find(stage => stage.id === activeMainStage.value)
  return current?.label || t('episode.stage.workbench')
})

const currentSubStageLabel = computed(() => currentStageLabel.value)

const totalDuration = computed(() => sbs.value.reduce((s, sb) => s + (sb.duration || 10), 0))
function pipelineShotFor(sb) {
  const planShotId = String(sb?.planUnitId ?? sb?.plan_unit_id ?? '').trim()
  if (!planShotId) return null
  const document = planPreview.view?.document
  const shot = document?.layers?.shotPlan?.shots?.find(item => item.shotId === planShotId)
  if (!shot) return null
  const beats = new Map((document.layers.beatSheet?.beats || []).map(beat => [beat.beatId, beat]))
  const speechSegments = (shot.beatIds || [])
    .map(beatId => beats.get(beatId))
    .filter(beat => beat?.kind === 'dialogue')
    .map(beat => ({ speaker: beat.speaker, text: beat.dialogueText || beat.text }))
    .filter(item => item.text)
  return {
    ...shot,
    source_excerpt: shot.sourceExcerpt,
    speech_segments: speechSegments,
  }
}
const selectedPipelineShot = computed(() => pipelineShotFor(selectedSb.value))
const selectedSourceExcerpt = computed(() =>
  String(
    selectedPipelineShot.value?.source_excerpt
      ?? selectedPipelineShot.value?.sourceExcerpt
      ?? selectedSb.value?.source_excerpt
      ?? selectedSb.value?.sourceExcerpt
      ?? '',
  ).trim())
const selectedPlanSpeech = computed(() => {
  const raw = selectedPipelineShot.value?.speech_segments
    ?? selectedPipelineShot.value?.speechSegments
    ?? selectedSb.value?.speech_segments
    ?? selectedSb.value?.speechSegments
    ?? []
  if (!Array.isArray(raw)) return []
  return raw
    .map(item => ({ speaker: String(item?.speaker || '').trim(), text: String(item?.text || '').trim() }))
    .filter(item => item.text)
})
const dramaNarrationForm = computed(() => (drama.value?.narration_form === 'narration' ? 'narration' : 'dialogue'))
const dramaNarrationFormLabel = computed(() => t(dramaNarrationForm.value === 'narration' ? 'episode.sb.narrationFormNarration' : 'episode.sb.narrationFormDialogue'))
const selectedVideoTaskNumber = computed(() => {
  const index = videoTaskRows.value.findIndex(task => String(task.id) === String(selectedSb.value?.id))
  return index >= 0 ? index + 1 : 0
})

async function resyncStoryboards() {
  const ep = episode.value
  if (!ep?.id) return
  try {
    sbs.value = await episodeAPI.storyboards(ep.id)
    const currentId = selectedSb.value?.id
    selectedSb.value = sbs.value.find(sb => sb.id === currentId) || sbs.value[0] || null
    try { chars.value = await episodeAPI.characters(ep.id) } catch {}
    try { scenes.value = await episodeAPI.scenes(ep.id, { scope: 'all' }) } catch {}
    try { propItems.value = await episodeAPI.props(ep.id, { scope: 'all' }) } catch {}
  } catch (error) {
    console.error('Failed to resync storyboards', error)
  }
}
// 分段编辑器的人工修订：经正式修订入口落库，不绕过获批计划血缘。
async function applyManualStoryboardEdit(sb, payload) {
  if (!sb) return
  try {
    const result = await storyboardAPI.manualEdit(sb.id, payload)
    if (typeof result?.video_prompt === 'string') {
      sb.video_prompt = result.video_prompt
      sb.videoPrompt = result.video_prompt
    }
    if (typeof result?.duration === 'number') sb.duration = result.duration
    if (result?.revision != null) sb.video_prompt_revision = result.revision
    if (result?.changed) toast.success(t('common.saved'))
  } catch (error) {
    toastError(error, { fallback: 'episode.sb.saveFailed' })
    await resyncStoryboards().catch(() => {})
  }
}
function updateSbVideoPrompt(sb, value) {
  return applyManualStoryboardEdit(sb, { video_prompt: String(value || '') })
}
function updateSbDuration(sb, value) {
  return applyManualStoryboardEdit(sb, { duration: Number(value) || 10 })
}

function getStoryboardCharacterIds(sb) {
  return sb?.character_ids || sb?.characterIds || []
}

function getStoryboardCharacters(sb) {
  const ids = getStoryboardCharacterIds(sb)
  return bindableChars.value.filter(char => ids.includes(char.id))
}

function getStoryboardScene(sb) {
  const sceneId = sb?.scene_id || sb?.sceneId
  if (!sceneId) return null
  return bindableScenes.value.find(s => s.id === sceneId) || null
}

function isStoryboardCharacterSelected(sb, charId) {
  return getStoryboardCharacterIds(sb).includes(charId)
}

function getStoryboardPropIds(sb) {
  return sb?.prop_ids || sb?.propIds || []
}

function getStoryboardProps(sb) {
  const ids = getStoryboardPropIds(sb)
  return bindableProps.value.filter(p => ids.includes(p.id))
}

function isStoryboardPropSelected(sb, propId) {
  return getStoryboardPropIds(sb).includes(propId)
}

function getSceneName(sb) {
  const scene = getStoryboardScene(sb)
  if (!scene) return ''
  return `${scene.location} · ${scene.time || t('episode.asset.noTime')}`
}

function applyCrewFirstFrameAdoption(selection) {
  if (!selectedSb.value || !selection) return
  selectedSb.value.first_frame_image = selection.firstFrameImage
  selectedSb.value.firstFrameImage = selection.firstFrameImage
  selectedSb.value.first_frame_revision = selection.firstFrameRevision
  selectedSb.value.firstFrameRevision = selection.firstFrameRevision
}

function sceneShotCount(sceneId) {
  return sbs.value.filter(sb => String(sb?.scene_id || sb?.sceneId || '') === String(sceneId)).length
}

watch(rawContent, v => { localRaw.value = v }, { immediate: true })
watch(scriptContent, v => { localScript.value = v }, { immediate: true })

async function refresh() { loadError.value = ''
  try {
    drama.value = await dramaAPI.get(dramaId)
    const ep = drama.value.episodes?.find(e => (e.episode_number || e.episodeNumber) === episodeNumber)
    if (ep) {
      episode.value = ep
      scriptVersion.value = Number(ep.script_version || ep.scriptVersion || 0)
      try { chars.value = await episodeAPI.characters(ep.id) } catch { chars.value = [] }
      try { scenes.value = await episodeAPI.scenes(ep.id, { scope: 'all' }) } catch { scenes.value = [] }
      try { propItems.value = await episodeAPI.props(ep.id, { scope: 'all' }) } catch { propItems.value = [] }
      sbs.value = await episodeAPI.storyboards(ep.id)
      selectedVideoSbIds.value = selectedVideoSbIds.value.filter(id => sbs.value.some(sb => sb.id === id))
      if (sbs.value.length) {
        const currentSelectedId = selectedSb.value?.id
        selectedSb.value = sbs.value.find(sb => sb.id === currentSelectedId) || sbs.value[0]
      } else {
        selectedSb.value = null
      }

      panelRestored = false
      void loadScriptSegments(true)
    }
  } catch (e) {
    loadError.value = e?.message || String(e); toastError(e)
  }
  try { mergeData.value = await mergeAPI.status(epId.value) } catch {}
  // 刷新后若合并仍在进行，恢复轮询，保证状态卡最终收敛
  if (mergeData.value?.status === 'pending' || mergeData.value?.status === 'processing') startMergePolling()
  await Promise.all([
    loadWorkflowState(),
    loadGenTasks(),
    loadExportMerges(),
    loadDeliveryConfirmation(),
    loadFrameAssets(),
  ])
}

const { remoteChange, applyRemoteChange, keepLocalChanges } = useSyncedRefresh({
  id: 'drama-episode',
  match: path => /^\/api\/v1\/(episodes|storyboards|characters|scenes|props|merge|tasks|films|exports|agent\/storyboard_auditor)(\/|$)/.test(path),
  refresh,
  isDirty: () => Boolean(
    assetPromptDirty.value
    || Object.values(transitionPromptDirty.value).some(Boolean)
    || assetCreate.value.open
    || hasFocusedEditor()
  ),
  isSaving: () => Boolean(
    savingAssetDetail.value
    || assetCreate.value.saving
  ),
})

async function saveRaw() {
  if (!requireWorkflowAction('source', 'source.save')) return false
  try {
    await episodeAPI.update(epId.value, { content: localRaw.value })
    episode.value.content = localRaw.value
    await loadWorkflowState()
    toast.success(t('episode.script.saved'))
    return true
  } catch (error) {
    toastError(error)
    return false
  }
}
async function saveScr() { return saveScriptFull() }
let scriptSegmentsRequest = 0
async function loadScriptSegments(silent = false) {
  const id = epId.value
  if (!id || !scriptContent.value.trim()) {
    scriptSegments.value = []
    unassignedScriptShots.value = []
    scriptSegmentsMeta.value = null
    return
  }
  const request = ++scriptSegmentsRequest
  scriptSegmentsLoading.value = true
  try {
    const data = await episodeAPI.scriptSegments(id)
    if (request !== scriptSegmentsRequest) return
    scriptSegments.value = Array.isArray(data?.segments) ? data.segments : []
    unassignedScriptShots.value = Array.isArray(data?.unassigned_shots) ? data.unassigned_shots : []
    scriptSegmentsMeta.value = data || null
    scriptVersion.value = Number(data?.script_version || 0)
  } catch (error) {
    if (request !== scriptSegmentsRequest) return
    scriptSegments.value = []
    unassignedScriptShots.value = []
    scriptSegmentsMeta.value = null
    if (!silent) toastError(error)
  } finally {
    if (request === scriptSegmentsRequest) scriptSegmentsLoading.value = false
  }
}

async function saveScriptFull(overwrite = false) {
  if (rn.value || v3RunRunning.value) return false
  if (!requireWorkflowAction('script', 'script.save')) return false
  const baseVersion = overwrite ? scriptConflict.currentVersion : scriptVersion.value
  try {
    const result = await episodeAPI.update(epId.value, { script_content: localScript.value, base_version: baseVersion })
    episode.value.script_content = localScript.value; scriptVersion.value = Number(result?.script_version || baseVersion + 1)
    toast.success(t('episode.script.saved'))
    await loadScriptSegments()
    return true
  } catch (error) {
    if (error?.errorCode === 'SCRIPT_VERSION_CONFLICT' || error?.status === 409) {
      showScriptConflict({ ...error.data, base_version: baseVersion }, () => saveScriptFull(true))
    } else toastError(error)
    return false
  }
}

async function setScriptView(view) {
  if (view === scriptView.value) return
  if (view === 'full' && segmentEditing.value) {
    if (!window.confirm(t('episode.script.discardEdit'))) return
  }
  if (view === 'segments' && scriptDirty.value) {
    const saved = await saveScriptFull()
    if (!saved) return
  }
  scriptView.value = view
}

function onScriptSegmentSaved(result) {
  scriptVersion.value = Number(result?.script_version || scriptVersion.value + 1)
  if (typeof result?.script_content === 'string') {
    localScript.value = result.script_content
    episode.value.script_content = result.script_content
  }
  void loadScriptSegments(true)
}

function findStoryboardForScript(id) {
  return sbs.value.find(item => Number(item.id) === Number(id)) || null
}

function onScriptAssetGenerate(payload) {
  if (remoteReadonly.value) return
  const asset = payload?.asset || payload
  if (!asset?.id || !asset?.kind) return
  if (asset.kind === 'character') void genCharImg(asset.id)
  else if (asset.kind === 'scene') void genSceneImg(asset.id)
  else if (asset.kind === 'prop') void genPropImg(asset.id)
}

function onScriptShotGenerateVideo(shot) {
  if (remoteReadonly.value) return
  const sb = findStoryboardForScript(shot?.id ?? shot?.storyboard_id)
  if (!sb) return
  void clickGenVid(sb)
}

function focusScriptSegmentShot(shot) {
  const sb = sbs.value.find(item => Number(item.id) === Number(shot?.storyboard_id))
  if (!sb) {
    toast.warning(t('episode.script.shotMissing'))
    return
  }
  panel.value = 'storyboard'
  prodTab.value = 'videos'
  selectedSb.value = sb
  if (isCompact.value && !isComfyVideoMode.value) setTabletPane('edit')
  void nextTick(() => {
    document.querySelector(`[data-sb-id="${sb.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

async function doRewriteSegment(segment) {
  if (!writerProfileVersion.value) { toast.warning(t('episode.script.rewritePrereq')); return }
  if (!segment?.key || rn.value || v3RunRunning.value || segmentEditing.value || !scriptContent.value) return
  if (!(await requireDirectorGate('preproduction'))) return
  rewritingSegmentKey.value = segment.key
  const instruction = `请只重写第 ${segment.key} 段；保持与前后段连续，其他场次不要改动。\n${SCRIPT_FACT_RULE}\n用户改写要求：${scriptRewriteRequirement.value || '按原文核对并修正本段事实。'}`
  void runAgent('script_rewriter', instruction, dramaId, epId.value, refresh,
    undefined, undefined, () => { rewritingSegmentKey.value = '' },
    { requireTool: 'save_script_segment', extraBody: { segment_key: segment.key, base_version: scriptVersion.value, expected_profile_version_id: writerProfileVersion.value } })
}

async function doSegmentExtract(segment) {
  if (!segment?.key || !epId.value || rn.value || segmentExtractingKey.value) return
  if (!requireWorkflowAction('assets', 'assets.extract')) return
  segmentExtractingKey.value = segment.key
  try {
    const targets = ['characters', 'scenes', 'props', 'animals', 'items', 'systems']
    await Promise.all(targets.map(target =>
      episodeAPI.extract(epId.value, target, chatModelOverride(), chatConfigId(), segment.key),
    ))
    toast.info(t('episode.script.extractStarted', { key: segment.key }))
    pollSegmentExtraction(segment.key)
  } catch (error) {
    segmentExtractingKey.value = ''
    toastError(error)
  }
}

function pollSegmentExtraction(segmentKey, attempts = 240) {
  const tick = async (left) => {
    try {
      const status = await episodeAPI.extractStatus(epId.value, segmentKey)
      const tasks = Object.values(status || {}).filter(Boolean)
      if (tasks.some(task => task.status === 'running')) {
        if (left > 0) setTimeout(() => tick(left - 1), 2500)
        else segmentExtractingKey.value = ''
        return
      }
      segmentExtractingKey.value = ''
      const failed = tasks.find(task => task.status === 'error')
      if (failed) {
        toast.error(failed.error || t('episode.script.extractFailed'))
      } else {
        toast.success(t('episode.script.extractDone', { key: segmentKey }))
      }
      await refresh()
    } catch {
      if (left > 0) setTimeout(() => tick(left - 1), 2500)
      else segmentExtractingKey.value = ''
    }
  }
  setTimeout(() => tick(attempts), 2000)
}
// 发给 Agent 的 message 是功能性提示词而非 UI 文案：产出语言由后端全局「内容语言」指令控制，
// 这里保持中文不随界面语言变化
// 流水线任务规则（设置 → 流程规则 可编辑）：手动改写/拆分与全自动流程共用同一份文本
const pipelineRules = ref({})
const DEFAULT_REWRITE_RULE = '请读取剧本并改写为格式化剧本，然后保存'

async function loadPipelineRules() {
  try {
    const list = await pipelineRuleAPI.list()
    pipelineRules.value = Object.fromEntries((list || []).map(rule => [rule.key, rule.rule]))
  } catch { /* 接口不可用时用内置兜底文案 */ }
}
function renderPipelineRule(key, vars = {}, fallback = '') {
  const template = String(pipelineRules.value?.[key] || fallback || '')
  return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (match, name) => {
    const value = vars[name]
    return value === undefined || value === null ? match : String(value)
  })
}

const scriptRewriteRequirement = ref('')
const SCRIPT_FACT_RULE = '以原始内容和已批准的导演剧本方案为事实基准。不得改变人物站/蹲姿态、左右站位、持物手、动作结果或事件先后，不得推断性别、生死、动机、归属或来车目的。对白和标点逐字保留。可以设计镜头和表演，不得新增剧情动作或把推测写成事实。保存前逐项核对。'

async function doRewrite() {
  if (!writerProfileVersion.value) { toast.warning(t('episode.script.rewritePrereq')); return }
  if (v3RunRunning.value || segmentEditing.value) return
  if (!requireWorkflowAction('script', 'script.rewrite')) return
  if (!(await requireDirectorGate('preproduction'))) return
  if (!(await saveRaw())) return
  rewritingSegmentKey.value = ''
  runAgent('script_rewriter', `${renderPipelineRule('rewrite', {}, DEFAULT_REWRITE_RULE)}\n${SCRIPT_FACT_RULE}\n用户改写要求：${scriptRewriteRequirement.value}`, dramaId, epId.value, refresh,
    undefined, undefined, undefined,
    { requireTool: 'save_script', extraBody: { base_version: scriptVersion.value, expected_profile_version_id: writerProfileVersion.value } })
}
async function skipRewrite() {
  if (v3RunRunning.value || segmentEditing.value) return
  if (!(await requireDirectorGate('preproduction'))) return
  const raw = (localRaw.value || rawContent.value || '').trim()
  if (!raw) {
    toast.warning(t('episode.script.rawRequired'))
    return
  }
  localScript.value = raw
  if (!(await saveScr())) return
  toast.success(t('episode.script.skipDone'))
  panel.value = 'assets'
}
// 按资产类型独立提取，前端轮询任务状态。
const EXTRACT_TARGETS = computed(() => [
  { key: 'characters', label: t('common.role') },
  { key: 'scenes', label: t('common.scene') },
  { key: 'props', label: t('common.prop') },
  { key: 'animals', label: '动物' }, { key: 'items', label: '物品' }, { key: 'systems', label: '系统' },
])
const assetCategories = ['全部', '道具', '动物', '物品', '系统']
const assetCategory = ref('全部')
const filteredPropItems = computed(() => distinctAssetStates(propItems.value).filter(p => assetCategory.value === '全部' || ((p.type || '').split('/')[0].match(/^(动物|物品|系统)$/)?.[0] || '道具') === assetCategory.value))
const extractingTargets = ref([])
const extractingLabels = computed(() => EXTRACT_TARGETS.value.filter(x => extractingTargets.value.includes(x.key)).map(x => x.label).join(t('common.listJoin')))
function isExtracting(target) { return extractingTargets.value.includes(target) }

async function doExtract(target) {
  if (isExtracting(target) || !epId.value) return
  if (!requireWorkflowAction('assets', 'assets.extract')) return
  if (scriptDirty.value && !(await saveScr())) return
  const result = await startAssetExtraction(target)
  if (result.status === 'done') toast.success(t('episode.extract.done', { type: result.label }))
  else if (result.status !== 'skipped') toastError(result.error, { fallback: t('episode.extract.failed') })
}

/**
 * 发起一类提取并等它结束。
 *
 * trusted=true 表示调用方已在入口统一校验过门禁：批量提取时第一类会把节点置为
 * running，后续类别若再逐次校验会被"当前步骤正在执行"挡下，只跑成一类。
 */
async function startAssetExtraction(target, options = {}) {
  const label = EXTRACT_TARGETS.value.find(x => x.key === target)?.label || target
  if (isExtracting(target) || !epId.value) return { target, label, status: 'skipped', error: '', ok: false }
  if (!options.trusted && !requireWorkflowAction('assets', 'assets.extract')) {
    return { target, label, status: 'blocked', error: workflowActionReason('assets', 'assets.extract') || '', ok: false }
  }
  extractingTargets.value.push(target)
  try {
    await episodeAPI.extract(epId.value, target, chatModelOverride(), chatConfigId())
    const result = await pollExtractStatus(target)
    return { ...result, ok: result.status === 'done' }
  } catch (error) {
    extractingTargets.value = extractingTargets.value.filter(x => x !== target)
    return { target, label, status: 'error', error: error?.message || '', ok: false }
  }
}

/** 一次点齐六类：统一校验一次门禁，全部跑完再给一条汇总，不再六条 toast 相互覆盖。 */
async function doExtractAll() {
  if (!requireWorkflowAction('assets', 'assets.extract')) return
  if (scriptDirty.value && !(await saveScr())) return
  const targets = EXTRACT_TARGETS.value.filter(item => !isExtracting(item.key))
  if (!targets.length) return
  const results = await Promise.all(targets.map(item => startAssetExtraction(item.key, { trusted: true })))
  await refresh()
  const failed = results.filter(item => !item.ok)
  if (!failed.length) {
    toast.success(`六类资产提取已全部完成（${results.length} 类）`)
    return
  }
  const detail = failed.map(item => `${item.label}：${item.error || '未完成'}`).join('；')
  toast.warning(`已发起 ${results.length} 类，其中 ${failed.length} 类未完成。${detail}。可再次点击「提取全部资产」重试。`)
}

/** 资产提取被卡住时，直接把真实原因摆出来，而不是让按钮默默变灰。 */
const extractBlocker = computed(() => workflowActionReason('assets', 'assets.extract'))

/**
 * 「导演拍摄方案」的解锁进度。
 *
 * D1 要求 assets 节点到 complete（六类提取 + 角色音色 + 全部设定图），
 * 以前只给一句"需先完成六类资产提取"，用户看不出还差哪几项。
 */
const ASSET_CATEGORY_LABELS = { characters: '角色', scenes: '场景', props: '道具', animals: '动物', items: '物品', systems: '系统' }
const assetUnlockProgress = computed(() => {
  const summary = workflowState.value?.nodes?.assets?.summary || {}
  const receipts = Number(summary.receiptCategories || 6)
  const current = Number(summary.currentCategories || 0)
  const voiceTotal = Number(summary.voiceTotal || 0)
  const voiceReady = Number(summary.voiceReady || 0)
  const visualTotal = Number(summary.visualTotal || 0)
  const imageReady = Number(summary.ready || 0)
  const missing = String(summary.missingCategories || '').split(',').map(key => key.trim()).filter(Boolean)
  const extractionDone = Boolean(summary.extractionComplete)
  const imagesDone = Boolean(summary.imagesComplete)
  const voicesDone = Boolean(summary.voicesComplete)
  /**
   * 六类是「导演拍摄方案」的唯一硬门槛：拍摄方案读剧本和资产清单，
   * 不读设定图、不读音色。音色与设定图属于资产制作与配音，缺它们不该挡 D1。
   */
  const items = [
    {
      key: 'extract',
      label: `六类提取 ${current}/${receipts}`,
      done: extractionDone,
      required: true,
      detail: missing.length ? `缺${missing.map(key => ASSET_CATEGORY_LABELS[key] || key).join('、')}` : '',
    },
    { key: 'voices', label: `角色音色 ${voiceReady}/${voiceTotal}`, done: voicesDone, required: false, detail: '配音前补齐即可', hidden: voiceTotal === 0 },
    { key: 'images', label: `设定图 ${imageReady}/${visualTotal}`, done: imagesDone, required: false, detail: '出分镜图前补齐即可' },
  ].filter(item => !item.hidden)
  const actionReady = workflowActionEnabled('d1', 'd1.generate')
  const d1Ready = actionReady || extractionDone
  return {
    d1Ready,
    items,
    blocking: items.filter(item => item.required && !item.done),
    optionalPending: items.filter(item => !item.required && !item.done),
  }
})
const canPublishScriptToUnlockAssets = computed(() =>
  !workflowActionEnabled('assets', 'assets.extract') && workflowActionEnabled('script', 'script.approve'))
const publishingScript = ref(false)

async function publishScript(options = {}) {
  if (publishingScript.value || remoteReadonly.value || !epId.value) return false
  if (!workflowActionEnabled('script', 'script.approve')) return false
  publishingScript.value = true
  try {
    await episodeAPI.recoverWorkflow(epId.value, 'script.approve')
    for (let pass = 0; pass < 40; pass += 1) {
      await new Promise(resolve => setTimeout(resolve, 1500))
      await loadWorkflowState(true)
      if (workflowActionEnabled('assets', 'assets.extract')) break
      if (!workflowActionEnabled('script', 'script.approve')) break
    }
    await refresh()
    if (!options.silent) toast.success('剧本已发布，资产提取已解锁')
    return true
  } catch (error) {
    toastError(error, { fallback: '剧本发布失败，请稍后重试' })
    return false
  } finally {
    publishingScript.value = false
  }
}

/** 用户点“先发布剧本，再提取”：发布成功后直接接着提取，不用再点一次。 */
async function publishScriptThenExtract() {
  const published = await publishScript({ silent: true })
  if (!published) return
  if (!workflowActionEnabled('assets', 'assets.extract')) {
    toast.warning('剧本已提交发布，状态同步后再点一次提取即可')
    return
  }
  await doExtractAll()
}

/** 轮询到该类别结束；返回最终状态，是否提示由调用方决定。 */
function pollExtractStatus(target, attempts = 150) {
  const label = EXTRACT_TARGETS.value.find(x => x.key === target)?.label || target
  return new Promise(resolve => {
    const finish = (status, error = '') => {
      extractingTargets.value = extractingTargets.value.filter(x => x !== target)
      resolve({ target, label, status, error })
    }
    const tick = async (left) => {
      try {
        const st = await episodeAPI.extractStatus(epId.value)
        const task = st?.[target]
        if (task && task.status !== 'running') {
          if (task.status === 'done') await refresh()
          finish(task.status, task.error || '')
          return
        }
      } catch {}
      if (left > 0) setTimeout(() => tick(left - 1), 2500)
      else finish('timeout', '轮询超时，任务可能仍在后台运行')
    }
    setTimeout(() => tick(attempts), 2500)
  })
}

/** 页面加载后恢复仍在运行的提取任务状态（刷新页面不丢进度展示） */
async function syncExtractStatus() {
  if (!epId.value) return
  try {
    const st = await episodeAPI.extractStatus(epId.value)
    for (const x of EXTRACT_TARGETS.value) {
      if (st?.[x.key]?.status === 'running' && !isExtracting(x.key)) {
        extractingTargets.value.push(x.key)
        pollExtractStatus(x.key)
      }
    }
  } catch {}
  try {
    const vp = await episodeAPI.videoPromptsStatus(epId.value)
    if (vp?.status === 'running' && !videoPromptBatch.value.running) {
      videoPromptBatch.value = { running: true, total: vp.total || 0, completed: vp.completed || 0 }
      pollVideoPromptBatch()
    }
  } catch {}
}

// 视频制作页多选快捷操作：全选 / 仅选未生成视频（勾选集与批量视频共用 selectedVideoSbIds）
function toggleSelectAllVideos() {
  selectedVideoSbIds.value = selectedVideoSbIds.value.length === sbs.value.length ? [] : sbs.value.map(sb => sb.id)
}
function selectMissingVideos() {
  selectedVideoSbIds.value = sbs.value.filter(sb => !hasVid(sb)).map(sb => sb.id)
}


// ===== 五层分镜计划只读预览 =====
const planPreview = reactive({
  open: false,
  loading: false,
  exporting: false,
  view: null,
  error: '',
})
const planDocument = computed(() => planPreview.view?.document || null)
const planIssues = computed(() => planPreview.view?.issues || [])
const planGateRows = computed(() => {
  const document = planDocument.value
  if (!document) return []
  const gates = document.gates || {}
  const p1 = gates.p1?.gate || gates.p1
  const p2 = gates.p2?.gate || gates.p2
  const p3 = gates.p3?.gate || gates.p3
  const p4 = gates.p4?.gate || gates.p4
  return [
    { key: 'p1', label: 'P1', ...(p1 || { passed: false, errorCount: 0, warningCount: 0 }) },
    { key: 'director', label: '导演拍摄方案', ...(gates.director || { passed: false, errorCount: 0, warningCount: 0 }) },
    { key: 'p2', label: 'P2', ...(p2 || { passed: false, errorCount: 0, warningCount: 0 }) },
    { key: 'p3', label: 'P3', ...(p3 || { passed: false, errorCount: 0, warningCount: 0 }) },
    { key: 'p4', label: 'P4', ...(p4 || { passed: false, errorCount: 0, warningCount: 0 }) },
  ]
})
const planSlices = computed(() =>
  (planDocument.value?.layers.slices || []).filter(slice => slice.count > 1 || slice.trimSeconds > 0),
)
const planDirectorMappings = computed(() => planDocument.value?.layers?.directorMappings || [])
const previewHasPlan = computed(() => Boolean(planDocument.value))
const P1_FUNCTION_LABELS = {
  establishing: '建立',
  master: 'Master',
  two_shot: '双人',
  ots: '过肩',
  reverse: '反打',
  reaction: '反应',
  insert: '插入',
  narration: '旁白',
}
const planStatusLabels = computed(() => ({
  draft: t('storyboardV2.preview.planStatus.draft'),
  confirmed: t('storyboardV2.preview.planStatus.confirmed'),
  superseded: t('storyboardV2.preview.planStatus.superseded'),
}))

async function loadPlanPreview() {
  if (!epId.value || planPreview.loading) return
  planPreview.loading = true
  planPreview.error = ''
  try {
    planPreview.view = await storyboardV2API.latestPlan(epId.value)
  } catch (e) {
    if (Number(e?.status) === 404) {
      planPreview.view = null
    } else {
      planPreview.error = String(e?.message || '')
    }
  } finally {
    planPreview.loading = false
  }
}

function openPlanPreviewView(plan) {
  if (!plan?.document) return
  planPreview.view = plan
  planPreview.error = ''
  planPreview.open = true
}

async function exportPlanPreview() {
  const id = planPreview.view?.id
  if (!id || planPreview.exporting) return
  planPreview.exporting = true
  try {
    const result = await storyboardV2API.markdown(id)
    const markdown = String(result?.markdown || '')
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `分镜五层-第${episode.value?.episode_number || ''}集.md`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  } catch (e) {
    toastError(e)
  } finally {
    planPreview.exporting = false
  }
}

function closePlanPreview() {
  planPreview.open = false
}

// ===== 导演预演 D0/D1 =====
const directorPreview = reactive({
  open: false,
  stage: 'preproduction',
  loading: false,
  generating: false,
  repairing: false,
  view: null,
  error: '',
  requirement: '',
  lastDiff: [],
  sketches: [],
  sketching: false,
  versions: [],
  versionsLoading: false,
  legacyStatus: null,
  legacyLoading: false,
  legacySeeding: false,
})
const directorGates = reactive({ preproduction: 'unknown', production: 'unknown' })
function openDirectorGatePage(stage) {
  goMainStage(stage === 'production' ? 'd1' : 'd0')
}
const { approvedDirectorView, refreshDirectorGates, requireDirectorGate } = useDirectorGate({
  epId,
  remoteReadonly,
  directorGates,
  directorPlanAPI,
  openDirectorPreview: openDirectorGatePage,
  toast,
  t,
})
watch(epId, () => { void refreshDirectorGates() }, { immediate: true })
const directorPlan = computed(() => directorPreview.view?.document?.plan || null)
const directorScenes = computed(() => directorPlan.value?.scenes || [])
const directorKeyShots = computed(() => directorPlan.value?.keyShots || [])
const directorCharacterModels = computed(() => {
  const map = {}
  for (const character of chars.value || []) {
    const url = character.model3d_url || character.model_3d_url || character.model3dUrl
    if (!url) continue
    const version = character.updated_at || character.updatedAt || ''
    map[character.name] = version ? `${url}?v=${encodeURIComponent(version)}` : url
  }
  return map
})
const directorSketchBusy = computed(() =>
  directorPreview.sketching
  || (directorPreview.sketches || []).some(sketch => sketch.status === 'pending' || sketch.status === 'generating'),
)
function sketchSrc(sketch) {
  return genTaskPreviewSrc(sketch?.local_path || sketch?.asset_url || '')
}
const directorSketchUrls = computed(() => {
  const urls = {}
  for (const sketch of directorPreview.sketches || []) {
    if (sketch.status !== 'completed' || !sketch.director_shot_id || urls[sketch.director_shot_id]) continue
    const url = sketchSrc(sketch)
    if (url) urls[sketch.director_shot_id] = url
  }
  return urls
})
const directorGateBlocked = computed(() => {
  const view = directorPreview.view
  if (!view || view.stale) return true
  return (view.gate?.errorCount || 0) > 0
})
async function loadDirectorVersions() {
  if (!epId.value || directorPreview.versionsLoading) return
  directorPreview.versionsLoading = true
  try {
    directorPreview.versions = await directorPlanAPI.list(epId.value, directorPreview.stage)
  } catch {
    directorPreview.versions = []
  } finally {
    directorPreview.versionsLoading = false
  }
}

async function loadDirectorSketches() {
  if (!directorPreview.view?.id) return
  try {
    directorPreview.sketches = await directorPlanAPI.sketches(directorPreview.view.id)
  } catch {
    directorPreview.sketches = []
  }
}

const { generateDirectorSketches } = useDirectorSketches({
  directorPreview,
  directorKeyShots,
  remoteReadonly,
  loadDirectorSketches,
  requireWorkflowAction: () => requireDirectorWorkflowAction('generate'),
})
const { deriveSceneBeats, sceneBeatsRepairing } = useDirectorPlanRepair({
  directorPreview,
  directorGates,
  remoteReadonly,
  loadDirectorSketches,
  loadDirectorVersions,
  requireWorkflowAction: () => requireDirectorWorkflowAction('repair'),
  onChanged: loadWorkflowState,
})

async function loadLegacyDirectorStatus() {
  if (!epId.value || directorPreview.legacyLoading) return
  directorPreview.legacyLoading = true
  try {
    directorPreview.legacyStatus = await directorPlanAPI.legacyStatus(epId.value)
  } catch {
    directorPreview.legacyStatus = null
  } finally {
    directorPreview.legacyLoading = false
  }
}

async function loadDirectorPreview() {
  if (!epId.value || directorPreview.loading) return
  directorPreview.loading = true
  directorPreview.error = ''
  try {
    directorPreview.view = await directorPlanAPI.latest(epId.value, directorPreview.stage)
  } catch (e) {
    if (e?.status === 404) {
      directorPreview.view = null
    } else {
      directorPreview.error = String(e?.message || '')
      directorPreview.view = null
    }
  } finally {
    directorPreview.loading = false
  }
  directorPreview.legacyStatus = null
  if (!directorPreview.error) directorGates[directorPreview.stage] = directorGateStatus(directorPreview.view)
  if (directorPreview.view) {
    await Promise.all([loadDirectorSketches(), loadDirectorVersions()])
  } else {
    await loadLegacyDirectorStatus()
  }
  await loadWorkflowState()
}

async function seedLegacyDirectorDraft() {
  if (!epId.value || directorPreview.legacySeeding || remoteReadonly.value) return
  if (!requireDirectorWorkflowAction('save')) return
  const stage = directorPreview.stage
  const status = directorPreview.legacyStatus
  if (!status || (stage === 'preproduction' ? !status.can_seed_d0 : !status.can_seed_d1)) return
  directorPreview.legacySeeding = true
  try {
    const result = await directorPlanAPI.createLegacyDraft(epId.value, stage)
    directorPreview.view = result?.plan || null
    directorPreview.error = ''
    directorGates[stage] = directorGateStatus(directorPreview.view)
    toast.success(t('storyboardV2.preview.directorLegacySeeded'))
    await Promise.all([loadDirectorSketches(), loadDirectorVersions()])
    await loadWorkflowState()
  } catch (e) {
    toastError(e)
  } finally {
    directorPreview.legacySeeding = false
  }
}

async function openDirectorPreview(stage = 'preproduction', preloaded) {
  if (!epId.value) return
  if (directorPreview.stage !== stage) {
    directorPreview.stage = stage
    directorPreview.view = null
    directorPreview.sketches = []
    directorPreview.versions = []
    directorPreview.legacyStatus = null
  }
  directorPreview.open = true
  directorPreview.lastDiff = []
  if (preloaded !== undefined) {
    directorPreview.view = preloaded || null
    if (preloaded) await Promise.all([loadDirectorSketches(), loadDirectorVersions()])
    else await loadLegacyDirectorStatus()
    return
  }
  if (!directorPreview.view) await loadDirectorPreview()
}

watch([panel, epId], ([value, id]) => {
  if (!id) return
  if (value === 'd0') void openDirectorPreview('preproduction')
  else if (value === 'd1') void openDirectorPreview('production')
  else if (directorPreview.open) closeDirectorPreview()
}, { immediate: true })

function closeDirectorPreview() {
  directorPreview.open = false
}

async function switchDirectorStage(stage) {
  if (directorPreview.stage === stage) return
  directorPreview.stage = stage
  directorPreview.view = null
  directorPreview.error = ''
  directorPreview.lastDiff = []
  directorPreview.sketches = []
  directorPreview.versions = []
  directorPreview.legacyStatus = null
  await loadDirectorPreview()
}

async function generateDirectorPlan(force = false) {
  if (!epId.value || rn.value || directorPreview.generating || remoteReadonly.value) return
  if (!requireDirectorWorkflowAction('generate')) return
  const stage = directorPreview.stage
  if (stage === 'production') {
    const approvedD0 = await approvedDirectorView('preproduction')
    if (!approvedD0) {
      await requireDirectorGate('preproduction')
    }
  }
  directorPreview.generating = true
  try {
    // 走正式命令入口：保存、独立审核、采用和兜底都在服务端完成。
    // 旧实现走通用 chat 通道并检查「有没有调用保存工具」，模型把计划写成文本时
    // 会转十几分钟再提示没保存，主链直接卡死。
    const view = await directorPlanAPI.generate(epId.value, stage, {
      model: chatModelOverride() || undefined,
      config_id: chatConfigId() || undefined,
      force: force === true,
    })
    const planCount = Array.isArray(view?.document?.plan?.keyShots) ? view.document.plan.keyShots.length : null
    if (view?.status === 'approved') {
      toast.success(planCount ? `导演方案已生成并采用（${planCount} 个关键镜头）` : '导演方案已生成并采用')
    } else if (view?.id) {
      toast.warning('导演方案已生成，但还有待处理项；请在方案里按提示修正')
    } else {
      toast.success('导演方案已生成')
    }
    await loadDirectorPreview()
    await refreshDirectorGates()
    // 生成/采用后工作流门禁会变，分镜页的 plan 行必须立刻拿到新状态。
    await loadWorkflowState(true)
  } catch (err) {
    toastError(err)
    // 失败原因同时由服务端写进工作流摘要，刷新后空态会显示「上次生成没有成功」。
    await loadDirectorPreview()
    await refreshDirectorGates()
    await loadWorkflowState(true)
  } finally {
    directorPreview.generating = false
  }
}

/**
 * 按剧本段补齐 D1 段级拍摄方案：导演 AI 写空间/调度/切换序列，摄影 AI 补机位。
 * 分镜按它的切换点划分；没有它时 D1 只有系统基础版的关键镜头，分镜只能退回启发式切分。
 * 不传段：服务端只补还没有方案的段，已有的不重跑。
 */
async function generateSegmentPlans() {
  if (!epId.value || rn.value || remoteReadonly.value) return null
  const result = await directorPlanAPI.segments(epId.value)
  if (result?.produced?.length) {
    toast.success(`已按剧本段产出拍摄方案（${result.produced.join('、')}）`)
  }
  await loadDirectorPreview()
  await refreshDirectorGates()
  await loadWorkflowState(true)
  return result
}

async function repairDirectorPlanUI() {
  const view = directorPreview.view
  const requirement = directorPreview.requirement.trim()
  if (!view || !requirement || directorPreview.repairing) return
  if (!requireDirectorWorkflowAction('repair')) return
  directorPreview.repairing = true
  directorPreview.repairError = ''
  try {
    const result = await directorPlanAPI.repair(view.id, {
      requirement,
      base_hash: view.plan_hash,
      model: chatModelOverride() || undefined,
      config_id: chatConfigId() || undefined,
    })
    directorPreview.view = result?.view || result
    directorPreview.lastDiff = Array.isArray(result?.operations) ? result.operations : []
    if (!(directorPreview.view.gate?.errorCount || directorPreview.view.gate?.warningCount)) directorPreview.requirement = ''
    await loadDirectorVersions()
    await refreshDirectorGates()
    await loadWorkflowState()
    if (directorPreview.view.gate?.errorCount) toast.warning(`修复后仍有 ${directorPreview.view.gate.errorCount} 项阻断问题，请查看问题清单`)
    else toast.success(t('storyboardV2.preview.directorRepairDone'))
  } catch (e) {
    directorPreview.repairError = e?.message || String(e)
    toastError(e)
  } finally {
    directorPreview.repairing = false
  }
}


async function refreshDirectorSketches() {
  await loadDirectorSketches()
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function watchAssetImageTask(taskId, clear) {
  void (async () => {
    try {
      if (!taskId) throw new Error('图片任务未返回编号，请查看任务记录')
      for (let i = 0; i < 240; i++) {
        await sleep(2500)
        const outcome = imageTaskOutcome(await taskAPI.get(taskId))
        if (outcome.error) { toast.error(outcome.error); return }
        if (outcome.done) { await refresh(); return }
      }
      toast.info(t('episode.image.genTimeout'))
    } catch (error) { toastError(error) }
    finally { clear(); await refresh() }
  })()
}

async function genCharImg(id) {
  if (!requireWorkflowAction('assets', 'assets.generate_images')) return
  try {
    if (!isPendingCharImage(id)) pendingCharImageIds.value.push(id)
    const char = chars.value.find(c => c.id === id) || projectVisualChars.value.find(c => c.id === id)
    if (char && !(char.final_prompt || char.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        await ensureAssetPrompt('character', id)
      } catch {} // 提示词生成失败不阻断：后端生图前会再兜底生成或回退本地拼接
    }
    const task = await characterAPI.generateImage(id, epId.value, bareModelName(imageModel.value) || undefined, ownerConfigId(imageModelOptions.value, imageModel.value), chatModelOverride(), chatConfigId(), assetRefs(char))
    toast.success(t('episode.image.generatingChar'))
    await refresh()
    watchAssetImageTask(task?.image_generation_id, () => {
      pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
    })
  } catch (e) {
    pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
    toastError(e)
  }
}
const pendingCharModelIds = ref([])
function isPendingCharModel(id) {
  return pendingCharModelIds.value.includes(id)
}
async function genCharModel(id) {
  if (isPendingCharModel(id)) return
  pendingCharModelIds.value.push(id)
  try {
    const result = await characterAPI.generateModel3d(id, true)
    const char = chars.value.find(c => c.id === id) || projectVisualChars.value.find(c => c.id === id)
    if (char) {
      char.model3d_url = result?.model_3d_url || char.model3d_url
      char.model3d_status = result?.model_3d_status || 'ready'
    }
    toast.success(t('episode.asset.model3dDone'))
    await refresh()
  } catch (e) {
    toastError(e)
  } finally {
    pendingCharModelIds.value = pendingCharModelIds.value.filter(item => item !== id)
  }
}
function batchCharImages() {
  if (!requireWorkflowAction('assets', 'assets.generate_images')) return
  const ids = visualChars.value.filter(c => !(c.image_url || c.imageUrl)).map(c => c.id)
  if (!ids.length) { toast.info(t('episode.image.allCharsDone')); return }
  pendingCharImageIds.value = [...new Set([...pendingCharImageIds.value, ...ids])]
  characterAPI.batchImages(ids, epId.value, bareModelName(imageModel.value) || undefined, ownerConfigId(imageModelOptions.value, imageModel.value), chatModelOverride(), chatConfigId()).then(async result => {
    toast.success(t('episode.image.batchGeneratingChar'))
    await refresh()
    const tasks = await Promise.all((result?.ids || []).map(taskId => taskAPI.get(taskId)))
    for (const id of ids) {
      const task = tasks.find(task => Number(task?.characterId || task?.character_id) === id)
      if (task) watchAssetImageTask(task.id, () => { pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id) })
      else pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
    }
  }).catch(e => {
    pendingCharImageIds.value = pendingCharImageIds.value.filter(item => !ids.includes(item))
    toastError(e)
  })
}
async function genSceneImg(id) {
  if (!requireWorkflowAction('assets', 'assets.generate_images')) return
  try {
    if (!isPendingSceneImage(id)) pendingSceneImageIds.value.push(id)
    const scene = scenes.value.find(s => s.id === id) || projectSceneList.value.find(s => s.id === id)
    if (scene && !(scene.final_prompt || scene.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        await ensureAssetPrompt('scene', id)
      } catch {} // 提示词生成失败不阻断：后端生图前会再兜底生成或回退本地拼接
    }
    const task = await sceneAPI.generateImage(id, epId.value, bareModelName(imageModel.value) || undefined, ownerConfigId(imageModelOptions.value, imageModel.value), chatModelOverride(), chatConfigId(), assetRefs(scene))
    toast.success(t('episode.image.generatingScene'))
    await refresh()
    watchAssetImageTask(task?.image_generation_id, () => {
      pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
    })
  } catch (e) {
    pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
    toastError(e)
  }
}
function isPendingPropImage(id) {
  return pendingPropImageIds.value.includes(id)
}
async function genPropImg(id) {
  if (!requireWorkflowAction('assets', 'assets.generate_images')) return
  try {
    if (!isPendingPropImage(id)) pendingPropImageIds.value.push(id)
    const prop = propItems.value.find(p => p.id === id) || projectPropList.value.find(p => p.id === id)
    if (prop && !(prop.final_prompt || prop.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        await ensureAssetPrompt('prop', id)
      } catch {} // 提示词生成失败不阻断：后端生图前会再兜底生成或回退本地拼接
    }
    const task = await propAPI.generateImage(id, epId.value, bareModelName(imageModel.value) || undefined, ownerConfigId(imageModelOptions.value, imageModel.value), chatModelOverride(), chatConfigId(), assetRefs(prop))
    toast.success(t('episode.image.generatingProp'))
    await refresh()
    watchAssetImageTask(task?.image_generation_id, () => {
      pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
    })
  } catch (e) {
    pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
    toastError(e)
  }
}
function batchSceneImages() {
  // 批量生图只覆盖本集场景：全剧共享列表里的其他集资产由各自页面处理
  const ids = inEpisodeScenes.value.filter(s => !(s.image_url || s.imageUrl)).map(s => s.id)
  if (!ids.length) { toast.info(t('episode.image.allScenesDone')); return }
  pendingSceneImageIds.value = [...new Set([...pendingSceneImageIds.value, ...ids])]
  ids.forEach(id => { sceneAPI.generateImage(id, epId.value, bareModelName(imageModel.value) || undefined, ownerConfigId(imageModelOptions.value, imageModel.value), chatModelOverride(), chatConfigId()).then(task => {
    watchAssetImageTask(task?.image_generation_id, () => { pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id) })
  }).catch(e => { pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id); toastError(e) }) })
  toast.success(t('episode.image.batchGeneratingScene'))
}
function batchPropImages() {
  // 批量生图只覆盖本集道具：全剧共享列表里的其他集资产由各自页面处理
  const ids = inEpisodeProps.value.filter(p => !(p.image_url || p.imageUrl)).map(p => p.id)
  if (!ids.length) { toast.info(t('episode.image.allPropsDone')); return }
  pendingPropImageIds.value = [...new Set([...pendingPropImageIds.value, ...ids])]
  ids.forEach(id => { propAPI.generateImage(id, epId.value, bareModelName(imageModel.value) || undefined, ownerConfigId(imageModelOptions.value, imageModel.value), chatModelOverride(), chatConfigId()).then(task => {
    watchAssetImageTask(task?.image_generation_id, () => { pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id) })
  }).catch(e => { pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id); toastError(e) }) })
  toast.success(t('episode.image.batchGeneratingProp'))
}
function getVideoUrl(s) { return s?.video_url || s?.videoUrl || s?.composed_video_url || s?.composedVideoUrl || null }
function hasVid(s) { return !!getVideoUrl(s) }

// ===== 分镜视频历史（一个分镜可能生成多个视频,sys_task 留存全部记录）=====
const sbVideoHistory = ref([])
const previewVideoUrl = ref('') // 空表示当前分镜；历史视频可以是本地路径或远程 URL
const previewVideoTaskId = ref(null)
const playerLoadFailed = ref(false)
function videoSourceUrl(value) {
  if (!value) return ''
  return /^https?:\/\//i.test(value) ? value : '/' + value.replace(/^\/+/, '')
}
// 未保存完成的新结果先在线播放；下载完成后 refresh 回写的本地视频自动接替。
// 不把临时签名 URL 写入分镜主视频，避免影响本地拼接导出。
const playerVideoUrl = computed(() => {
  if (previewVideoUrl.value) return videoSourceUrl(previewVideoUrl.value)
  const task = latestVideoTask(selectedSb.value?.id)
  const pendingResult = task && task.status !== 'completed' ? taskVideoPath(task) : ''
  return videoSourceUrl(pendingResult || getVideoUrl(selectedSb.value))
})
const playerIsRemote = computed(() => /^https?:\/\//i.test(playerVideoUrl.value))
watch(playerVideoUrl, () => { playerLoadFailed.value = false })
// 注意:/tasks 返回原始行(camelCase),/episodes/:id/generation-tasks 返回 snake_case,两种命名都兼容
function taskVideoPath(t) { return t?.local_path || t?.localPath || t?.result_url || t?.resultUrl || '' }
function taskCreatedAt(t) { return t?.created_at || t?.createdAt || '' }
function isCurrentVideo(t) { const p = taskVideoPath(t); return !!p && p === getVideoUrl(selectedSb.value) }

async function loadSbVideoHistory() {
  previewVideoUrl.value = ''
  previewVideoTaskId.value = null
  if (!selectedSb.value?.id) { sbVideoHistory.value = []; return }
  try {
    const rows = await taskAPI.list({ type: 'video', storyboard_id: selectedSb.value.id })
    sbVideoHistory.value = (Array.isArray(rows) ? rows : [])
      .filter(t => t.status === 'completed' && taskVideoPath(t))
      .sort((a, b) => taskCreatedAt(b).localeCompare(taskCreatedAt(a)))
  } catch { sbVideoHistory.value = [] }
}

watch(() => [selectedSb.value?.id, getVideoUrl(selectedSb.value)], () => { loadSbVideoHistory() })

function previewHistoryVideo(t) {
  previewVideoUrl.value = isCurrentVideo(t) ? '' : taskVideoPath(t)
  previewVideoTaskId.value = isCurrentVideo(t) ? null : Number(t.id)
}

async function setAsMainVideo() {
  const sb = selectedSb.value
  if (!sb || !previewVideoTaskId.value || !previewVideoUrl.value || playerIsRemote.value) return
  try {
    const result = await storyboardAPI.selectVideo(sb.id, previewVideoTaskId.value)
    sb.video_url = result.video_url
    sb.videoUrl = result.video_url
    previewVideoUrl.value = ''
    previewVideoTaskId.value = null
    await loadSbVideoHistory()
    toast.success(t('episode.vid.setMainDone'))
  } catch (e) { toastError(e, { fallback: 'episode.vid.setMainFailed' }) }
}

async function removeHistoryVideo(t) {
  try {
    await taskAPI.del(t.id)
    sbVideoHistory.value = sbVideoHistory.value.filter(x => x.id !== t.id)
    if (previewVideoUrl.value === taskVideoPath(t)) {
      previewVideoUrl.value = ''
      previewVideoTaskId.value = null
    }
    toast.success(t('episode.vid.historyDeleted'))
  } catch (e) { toastError(e, { fallback: 'common.deleteFailed' }) }
}

function formatHistoryTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = n => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// 上一分镜末帧（本集资产）：作为当前镜参考图，并可用 @镜头N末帧 在提示词里引用
function getPreviousShotFrameRef(sb) {
  const index = sbs.value.findIndex(item => Number(item.id) === Number(sb?.id))
  if (index <= 0) return null
  const prevShot = sbs.value[index - 1]
  const asset = frameAssets.value.find(item =>
    Number(item?.storyboard_id ?? item?.storyboardId) === Number(prevShot.id) && item.source_kind !== 'generated_first')
  const url = asset?.url || prevShot.last_frame_image || prevShot.lastFrameImage || ''
  if (!url) return null
  const shotNumber = storyboardNumberOf(prevShot) || index
  return { asset, url, token: `镜头${shotNumber}末帧`, shotNumber }
}

function getPreviousStoryboard(sb) {
  const index = sbs.value.findIndex(item => Number(item.id) === Number(sb?.id))
  return index > 0 ? sbs.value[index - 1] : null
}

function getPromptReferencedFrameEntries(sb) {
  const prompt = sb?.video_prompt || ''
  const numbers = [...new Set([...prompt.matchAll(/@(?:图片\d+)?镜头(\d+)末帧/g)].map(match => Number(match[1])))]
    .filter(Boolean)
  const entries = []
  const previous = getPreviousShotFrameRef(sb)
  for (const number of numbers) {
    const shot = sbs.value.find(item => Number(storyboardNumberOf(item)) === number)
    const asset = frameAssets.value.find(item => Number(frameAssetShotNumber(item)) === number)
    const url = asset?.url
      || shot?.last_frame_image
      || shot?.lastFrameImage
      || (previous && previous.shotNumber === number ? previous.url : '')
      || ''
    if (url) entries.push({ name: `镜头${number}末帧`, url })
  }
  return entries
}

// 生成参考图顺序：场景、角色、道具，最后放正式提示中显式引用的 @镜头N末帧。
// 不根据镜头邻接关系自动增加任何参考图。
function getShotReferenceEntries(sb) {
  const entries = []
  const seen = new Set()
  const push = (name, url) => {
    if (!url || seen.has(url) || entries.length >= refImageLimit.value) return
    seen.add(url)
    entries.push({ name, url })
  }
  const scene = getStoryboardScene(sb)
  push(scene?.location || '', scene?.image_url || scene?.imageUrl)
  // 画外人物不进参考图：落镜关联里同时有画面内与画外人物，送进去模型会把他画进画面。
  // 口径与服务端 filterOffscreenCharacterReferences 一致；cast_on_screen 为空时不过滤（旧数据）。
  const onScreenIds = parseCastIds(sb?.cast_on_screen ?? sb?.castOnScreen)
  const castKnown = (sb?.cast_on_screen ?? sb?.castOnScreen) != null
  for (const char of getStoryboardCharacters(sb)) {
    const charId = Number(char?.id ?? char?.character_id ?? char?.characterId)
    if (castKnown && Number.isFinite(charId) && !onScreenIds.includes(charId)) continue
    push(char.name || '', char?.image_url || char?.imageUrl)
  }
  for (const prop of getStoryboardProps(sb)) {
    push(prop.name || '', prop?.image_url || prop?.imageUrl)
  }
  // 只有提示词显式写了 @镜头N末帧，才把该帧作为普通参考图。
  for (const entry of getPromptReferencedFrameEntries(sb)) {
    push(entry.name, entry.url)
  }
  // 同场切镜：上一镜有成片时，把它的末帧作为参考图承接空间/光位（不占首帧）。
  // 顺序与服务端一致：场景 → 人物 → 道具 → 显式末帧 → 上一镜末帧。
  const previousShot = getPreviousStoryboard(sb)
  const previousFrame = getPreviousShotFrameRef(sb)
  const currentFirstFrame = sb?.first_frame_image || sb?.firstFrameImage || ''
  const currentScene = sb?.scene_id ?? sb?.sceneId
  const previousScene = previousShot?.scene_id ?? previousShot?.sceneId
  const previousVideo = previousShot?.video_url || previousShot?.videoUrl || ''
  // 本镜无画面内人物、主体不同、或上一镜是 insert 道具/细节特写时不带末帧（与服务端同一口径）。
  const previousOnScreen = parseCastIds(previousShot?.cast_on_screen ?? previousShot?.castOnScreen)
  const previousShotType = String(previousShot?.shot_type ?? previousShot?.shotType ?? '').trim().toLowerCase()
  const previousUsable = previousOnScreen.length
    ? onScreenIds.some(id => previousOnScreen.includes(id))
    : previousShotType !== 'insert'
  if (previousFrame && previousVideo && !currentFirstFrame && onScreenIds.length && previousUsable
    && String(currentScene ?? '') !== '' && String(currentScene) === String(previousScene ?? '')) {
    push(previousFrame.token, previousFrame.url)
  }
  return entries
}

function parseCastIds(value) {
  if (value == null) return []
  if (Array.isArray(value)) return value.map(Number).filter(Number.isFinite)
  try {
    const parsed = JSON.parse(String(value))
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : []
  } catch {
    return []
  }
}

function getShotReferenceImages(sb) {
  return getShotReferenceEntries(sb).map(entry => entry.url)
}

// 首帧是本地 H3 fl2v 的 Picture 1；尾帧不参与图片编号。
function getFirstFrameImageForGeneration(sb) {
  const explicitFirst = sb?.first_frame_image || sb?.firstFrameImage || ''
  // 首帧只在显式设置时使用：用户手选的，或系统为延续镜自动接的上一镜末帧。
  return isWan3Video.value ? '' : explicitFirst
}

function getPromptReferenceEntries(sb) {
  const firstFrame = getFirstFrameImageForGeneration(sb)
  let entries = getShotReferenceEntries(sb).filter(entry => entry.url !== firstFrame)
  if (isLocalH3Video.value && firstFrame) {
    const scene = getStoryboardScene(sb)
    const sceneName = scene?.location || ''
    const sceneImage = scene?.image_url || scene?.imageUrl || ''
    // 首帧已经提供场景；不要再送场景参考占用人物槽位。场景名复用首帧编号。
    entries = entries.filter(entry => entry.name !== sceneName && entry.url !== sceneImage)
    entries.unshift({ name: sceneName || '首帧', url: firstFrame })
    return entries
  }
  const explicitFirst = sb?.first_frame_image || sb?.firstFrameImage || ''
  if (isWan3Video.value && explicitFirst && !entries.some(entry => entry.url === explicitFirst)) {
    // Wan3 的首帧会降级为普通参考图，必须参与同样的编号空间
    entries.unshift({ name: '首帧', url: explicitFirst })
  }
  return entries
}

const { firstFrameGenerating, generateSelectedShotFirstFrame, setStoryboardFirstFrameLocal } = useOpeningFrame({
  sbs, chars, scenes, propItems, bindableChars, bindableScenes, bindableProps,
  generateShotFirstFrame: (...args) => generateShotFirstFrame(...args),
  modelOptions: () => ({ model: bareModelName(imageModel.value) || undefined,
    configId: ownerConfigId(imageModelOptions.value, imageModel.value), refresh,
    startedMessage: t('episode.frameAssets.firstFrameTaskStarted') }),
})
function finalGenerationPrompt(sb) {
  return sb ? resolveVideoPromptRefs(sb) : ''
}

// 发送时参考图编号（与服务端一致）：让“第 N 张是谁”在界面上可核对，
// 尤其是同场切镜自动带进来的上一镜末帧。
const requestReferenceSequence = computed(() => {
  const sb = selectedSb.value
  if (!sb) return []
  const entries = getPromptReferenceEntries(sb)
  const scene = getStoryboardScene(sb)
  const sceneImage = scene?.image_url || scene?.imageUrl || ''
  const firstFrame = getFirstFrameImageForGeneration(sb)
  const previousFrame = getPreviousShotFrameRef(sb)
  const chars = getStoryboardCharacters(sb)
  const props = getStoryboardProps(sb)
  return entries.map((entry, index) => {
    const url = entry.url
    let name = entry.name || ''
    if (firstFrame && url === firstFrame) name = t('episode.frameAssets.current')
    else if (previousFrame && url === previousFrame.url) name = t('episode.frameAssets.previousRef')
    else if (sceneImage && url === sceneImage) name = scene?.location || t('common.scene')
    else {
      const character = chars.find(item => (item.image_url || item.imageUrl) === url)
      const prop = character ? null : props.find(item => (item.image_url || item.imageUrl) === url)
      if (character?.name) name = character.name
      else if (prop?.name) name = prop.name
    }
    return { index: index + 1, name: name || t('common.reference') }
  })
})
const {
  frameAssets, frameAssetExtracting, frameAssetBusyId,
  currentShotFirstFrame, previousStoryboardForSelected, episodeFrameAssets, previousShotFrameRef,
  visualVerdictLabel, loadVisualReports, runShotPreflight, runShotAcceptance, audioCueAction, reviewAudioCue,
  preflightReport, preflightStale, preflightBusy, acceptanceReport, acceptanceStale, acceptanceBusy,
  canExtractLastFrame, isCurrentShotAsset, frameAssetSource, frameAssetShotNumber,
  loadFrameAssets, extractShotLastFrame, generateShotFirstFrame, registerGeneratedShotFrame, setShotFirstFrame, clearShotFirstFrame, removeFrameAsset,
  refBindableAssets, boundRefAssets, REF_KINDS, mentionOptions,
  getShotReferenceIndexMap, resolveVideoPromptRefs,
} = useFrameAssets({
  epId, sbs, selectedSb, isComfyVideoMode, previewVideoUrl, isLocalH3Video,
  bindableChars, bindableScenes, bindableProps,
  episodeCharacterIdSet, episodeSceneIdSet, episodePropIdSet,
  isPendingCharImage, isPendingSceneImage, isPendingPropImage,
  assetImageSrc, videoSourceUrl,
  getPreviousStoryboard, getPreviousShotFrameRef,
  getFirstFrameImageForGeneration, getPromptReferenceEntries,
  getStoryboardCharacterIds, getStoryboardPropIds, getStoryboardScene, getStoryboardCharacters, getStoryboardProps,
  setStoryboardFirstFrameLocal,
})

/**
 * 验收里「可重生成」的项：与后端 post-generation-validation 的 RETRYABLE_CHECKS 对齐。
 * 这些是可抽帧判定的物理事实（景别/运镜/人物在场/动作/道具/字幕烧入/口型），
 * 其它项（身份、音频、朝向）不靠重出解决，不在这里提示。
 * 字幕烧入在验收里常判 warn，但它是明确违规，也要提示。
 */
const ACCEPTANCE_RETRY_KEYS = ['shot_size', 'camera_motion', 'presence', 'action', 'prop', 'subtitle', 'lip']
const acceptanceRetryItems = computed(() => {
  const report = acceptanceReport.value
  if (!report || acceptanceStale.value) return []
  const items = []
  for (const check of report.checks || []) {
    if (!ACCEPTANCE_RETRY_KEYS.includes(check.key)) continue
    const blocking = check.verdict === 'fail' || (check.key === 'subtitle' && check.verdict === 'warn')
    if (blocking && !items.includes(check.label)) items.push(check.label)
  }
  // 视觉模型有时只写 issues 不逐项返回 checks，按 code 兜底。
  for (const issue of report.issues || []) {
    if (issue.severity !== 'error' && !(issue.severity === 'warning' && /subtitle|text/i.test(issue.code || ''))) continue
    const hit = ACCEPTANCE_RETRY_KEYS.find(key => new RegExp(`accept_${key}`).test(issue.code || ''))
    if (hit) {
      const label = (report.checks || []).find(check => check.key === hit)?.label || hit
      if (!items.includes(label)) items.push(label)
    }
  }
  return items
})
function retryAcceptanceVideo() {
  if (!selectedSb.value) return
  // 已有成片的镜必须 forceNew，否则后端会当成「该镜已有视频」拒绝。
  void clickGenVid(selectedSb.value, { forceNew: true })
}

async function persistAssetRefs(type, item, next) {
  const payload = { reference_images: next }
  if (type === 'character') await characterAPI.update(item.id, payload)
  else if (type === 'scene') await sceneAPI.update(item.id, payload)
  else await propAPI.update(item.id, payload)
  const stored = next.length ? JSON.stringify(next) : null
  const apply = (target) => {
    if (!target) return
    target.reference_images = stored
    target.referenceImages = stored
  }
  apply(item)
  const list = type === 'character' ? chars.value : type === 'scene' ? scenes.value : propItems.value
  apply(list.find(entry => entry.id === item.id))
}



async function loadConfigs() {
  try {
    const [imgCfgs, vidCfgs, txtCfgs] = await Promise.all([
      aiConfigAPI.list('image'),
      aiConfigAPI.list('video'),
      aiConfigAPI.list('text'),
    ])
    imageConfigs.value = imgCfgs || []
    videoConfigs.value = vidCfgs || []
    textConfigs.value = txtCfgs || []
  } catch (e) { console.error('Failed to load AI configs', e) }
}


onMounted(async () => {
  await refresh()
  void loadPlanPreview()
  // 恢复后端运行中的批量视频批次（关闭页面/重启应用后继续）
  void refreshVideoBatch()
  loadConfigs()
  syncExtractStatus()
  loadPipelineRules()
  loadDubbingEnabled()
  if (isComfyVideoMode.value) {
    void loadComfyPreview()
    void loadComfyUiSession()
  }
})

// ===== 应用内引导（工作台）：沿左侧四工作区逐段说明 =====
const EPISODE_TOUR = [
  { element: '.studio-topbar-main', titleKey: 'tour.episode.topbar.title', descKey: 'tour.episode.topbar.desc', popoverSide: 'bottom' },
  { element: '.pipe-section:nth-of-type(1)', titleKey: 'tour.episode.script.title', descKey: 'tour.episode.script.desc', popoverSide: 'right' },
  { element: '.pipe-section:nth-of-type(2)', titleKey: 'tour.episode.assets.title', descKey: 'tour.episode.assets.desc', popoverSide: 'right' },
  { element: '.pipe-section:nth-of-type(3)', titleKey: 'tour.episode.videos.title', descKey: 'tour.episode.videos.desc', popoverSide: 'right' },
  { element: '.pipe-section:nth-of-type(4)', titleKey: 'tour.episode.dubbing.title', descKey: 'tour.episode.dubbing.desc', popoverSide: 'right' },
  { element: '.studio-actions .tour-help-btn', titleKey: 'tour.episode.help.title', descKey: 'tour.episode.help.desc', popoverSide: 'bottom', popoverAlign: 'end' },
]
onMounted(() => setTimeout(() => autoTour('episode', EPISODE_TOUR, t), 900))
</script>

<style scoped>
/* 生成按钮不再用原生 disabled（点了没有任何事件，用户得不到原因），
   改为 aria-disabled + 点击时说明原因，视觉上仍然区分不可用状态 */
.btn[aria-disabled="true"] {
  opacity: 0.55;
  cursor: not-allowed;
}
.storyboard-internal-nav {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}
.storyboard-internal-nav-top {
  margin: 10px 12px 0;
  border: 1px solid var(--border);
  border-radius: 7px;
}
.storyboard-internal-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-3);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.storyboard-internal-tab:hover {
  color: var(--text-1);
  background: var(--surface-2);
}
.storyboard-internal-tab.active {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
}
@media (max-width: 640px) {
  .storyboard-internal-nav {
    flex-wrap: nowrap;
    overflow-x: auto;
  }
  .storyboard-internal-tab {
    flex: 0 0 auto;
    min-height: 44px;
  }
}
.voice-reference-hint {
  margin: 8px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--text-3);
}
.video-readonly-value {
  min-height: 34px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--text-1);
  line-height: 1.55;
  white-space: pre-wrap;
}
.video-readonly-value.is-multiline { min-height: 88px; }
.video-plan-revision-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--text-2);
  font-size: 12px;
}
.video-ref-plan-action { margin: 8px 0 10px; }
/* ===== Studio Layout ===== */
.studio-load-error { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center; color: var(--text-1); background: var(--bg-0); }
.studio {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  padding: 8px;
  gap: 8px;
  background: var(--surface-base);
  /* 选中态:中性反色(浅色近黑/深色近白),与进行中(蓝脉冲)/已完成(绿勾)区分,
     遵循「颜色只承担状态指示」——选中不是状态,保持无色 */
  --sel: var(--text-0);
  --sel-bg: var(--bg-active);
  --sel-text: var(--text-0);
  --sel-glow: var(--bg-hover);
}

.studio-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between; flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
  min-height: 40px;
  padding: 4px 10px;
  border-radius: var(--radius-lg);
  background: var(--header-bg);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
}

.studio-topbar-main,
.sidebar,
.main {
  background: var(--surface-raised);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-card);
}

.studio-topbar-main {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  box-shadow: none;
  backdrop-filter: none;
  background: transparent;
  /* 不抢右侧空间：标识区按内容取宽，空间不足时才收缩，避免把模型选择器挤成多行 */
  min-width: 0; flex: 0 1 auto;
}

/* 用更高特异性压过后面的 .back-btn{height:40px}，保持顶栏紧凑 */
.studio-topbar .topbar-back {
  width: auto;
  min-width: 72px;
  padding: 0 12px;
  height: 26px;
  border-radius: var(--radius-pill);
  white-space: nowrap;
  font-size: 11px;
}

.studio-identity {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.studio-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.studio-title {
  font-size: 13px;
  line-height: 1;
  letter-spacing: -0.04em;
  white-space: nowrap;
}

.studio-episode-chip {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 9px;
  font-weight: 700;
}

.studio-meta-row {
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0;
}

.studio-meta-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 8px;
  font-weight: 600;
  white-space: nowrap;
}

.studio-meta-pill.is-stage {
  background: var(--accent-bg);
  color: var(--accent-text);
}
.studio-meta-pill.is-progress {
  background: var(--success-bg);
  color: var(--success);
}
.studio-meta-inline {
  font-size: 9px;
  color: var(--text-3);
  font-weight: 600;
  white-space: nowrap;
}
.studio-meta-hint {
  font-size: 9px; color: var(--warning); font-weight: 600; white-space: normal; cursor: help;
}

.studio-topbar-side {
  display: flex;
  align-items: center;
  gap: 6px;
  /* 模型选择器与操作按钮保持单行；空间不足时整块收缩并允许内部横向滚动，不换行撑高顶栏 */
  flex-wrap: nowrap; justify-content: flex-end; flex: 0 1 auto;
  min-width: 0;
}

.studio-actions {
  display: flex;
  gap: 6px;
}
.studio-topbar .btn {
  height: 26px;
  padding: 0 9px;
  font-size: 10.5px;
  white-space: nowrap;
}

.remote-relay-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding: 8px 16px;
  border-bottom: 1px solid var(--warn-border);
  background: var(--warn-bg);
  color: var(--warn-text);
  font-size: 12.5px;
  line-height: 1.5;
}
.remote-relay-icon { flex-shrink: 0; }
.remote-relay-hint span { flex: 1; min-width: 0; }
.remote-relay-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--warn-text);
  cursor: pointer;
}
.remote-relay-close:hover { background: var(--warn-link-hover-bg); }
.remote-relay-close:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3.5px var(--button-focus);
}
@media (pointer: coarse) {
  .remote-relay-close { width: var(--tap-min); height: var(--tap-min); }
}

.studio-body {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);  /* 列宽跟随侧栏实际宽度（收起时 46px） */
  gap: 8px;
  min-height: 0;
  flex: 1;
}

/* 超宽屏（≥2200px）：全宽会把内容拉得过散、字号相对过小，改为限宽居中保持可读 */
@media (min-width: 2200px) {
  .studio-topbar,
  .studio-body {
    max-width: 2000px;
    width: 100%;
    margin-left: auto;
    margin-right: auto;
  }
}

/* ===== Sidebar ===== */
.sidebar {
  width: 208px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
  border-radius: var(--radius);
}
.back-btn {
  min-width: 40px; width: auto; height: 40px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  gap: 6px;
  padding: 0 12px;
  border: none; border-radius: var(--radius-pill);
  background: var(--overlay-track); color: var(--text-1);
  cursor: pointer; transition: all 0.18s var(--ease-out);
  font-size: 12px;
  font-weight: 650;
  line-height: 1;
}
.back-btn:hover {
  background: var(--bg-active);
  color: var(--text-0);
}
.back-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3.5px var(--button-focus);
}

/* Pipeline Nav */
.pipeline { flex: 1; overflow-y: auto; padding: 12px 10px 8px; display: flex; flex-direction: column; gap: 8px; }
.pipe-section { display: flex; flex-direction: column; gap: 2px; }
.pipe-section-label {
  display: flex; align-items: center; gap: 5px;
  font-size: 10.5px; font-weight: 700; color: var(--text-3);
  text-transform: uppercase; letter-spacing: 0.06em;
  padding: 0 7px 2px;
}
/* 分组标题保持中性灰,状态色只在左侧小指示器上 */
.pipe-section-state {
  width: 13px; height: 13px; border-radius: 999px; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center;
}
.pipe-section.is-done .pipe-section-state {
  background: var(--success-bg); color: var(--success);
  border: 1px solid var(--success-bg);
}
.pipe-section-dot {
  width: 5px; height: 5px; border-radius: 999px;
  background: var(--text-3); opacity: 0.55;
}
.pipe-section-pulse {
  width: 6px; height: 6px; border-radius: 999px;
  background: var(--accent);
  animation: pipeSectionPulse 1.6s var(--ease-out) infinite;
}
@keyframes pipeSectionPulse {
  0% { box-shadow: 0 0 0 0 var(--accent-glow); }
  70% { box-shadow: 0 0 0 5px transparent; }
  100% { box-shadow: 0 0 0 0 transparent; }
}
.pipe-section-tag {
  font-size: 9.5px; font-weight: 600; letter-spacing: 0.03em;
  color: var(--text-2); background: var(--bg-2);
  border-radius: 999px; padding: 1px 5px;
  text-transform: none;
}
/* 子步骤进行中:与大环节同步的脉冲点 */
.pipe-item.doing { color: var(--text-1); }
.pipe-item.doing .pipe-icon {
  background: var(--accent-bg);
  border-color: var(--accent-glow);
}
.pipe-item-pulse {
  width: 6px; height: 6px; border-radius: 999px;
  background: var(--accent);
  animation: pipeSectionPulse 1.6s var(--ease-out) infinite;
}
.pipe-item {
  position: relative;
  display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 10px;
  padding: 7px 10px;
  border-radius: var(--radius);
  font-size: 13px; font-weight: 600;
  background: transparent; border: 1px solid transparent; color: var(--text-2); cursor: pointer;
  transition: all 0.18s var(--ease-out); width: 100%; text-align: left;
}
.pipe-item:hover {
  background: var(--bg-hover);
  border-color: transparent;
  color: var(--text-0);
}
.pipe-item.active {
  background: var(--sel-bg);
  color: var(--sel-text);
  border-color: transparent;
  box-shadow: none;
}
/* ChatFire 签名：激活步骤左侧 3px 品牌色圆角指示条 */
.pipe-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 3px;
  border-radius: 999px;
  background: var(--accent);
}
.pipe-item:focus-visible {
  outline: none;
  border-color: var(--action-primary);
  box-shadow: 0 0 0 3px var(--button-focus), var(--button-shadow);
}
.pipe-item.done { color: var(--text-2); }
.pipe-item.is-locked { color: var(--text-3); cursor: help; opacity: 0.72; }
.pipe-item.is-locked:hover { color: var(--text-2); }
.pipe-item-sub {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  padding: 5px 8px;
  position: relative;
  min-height: 34px;
}

.pipe-item-sub:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 15px;
  top: 23px;
  bottom: -6px;
  width: 1px;
  background: var(--border);
}

.pipe-icon {
  width: 16px; height: 16px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--bg-2); border: 1px solid var(--border);
  color: var(--text-3); flex-shrink: 0; transition: all 0.15s;
  position: relative;
  z-index: 1;
}
.pipe-item.active .pipe-icon { background: var(--sel); border-color: var(--sel); color: var(--surface-raised); }
.pipe-item.done .pipe-icon { background: var(--success-bg); border-color: var(--success-bg); color: var(--success); }
.pipe-item.active.done .pipe-icon { background: var(--sel); border-color: var(--sel); color: var(--surface-raised); }
.icon-active { background: var(--sel) !important; border-color: var(--sel) !important; color: var(--surface-raised) !important; }
.icon-done { background: var(--success-bg) !important; border-color: var(--success-bg) !important; color: var(--success) !important; }
.pipe-item.active.done .icon-done { background: var(--sel) !important; border-color: var(--sel) !important; color: var(--surface-raised) !important; }

.pipe-label { flex: 1; font-size: 12.5px; }
.pipe-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.pipe-sub {
  display: none;
  font-size: 10px;
  line-height: 1.35;
  color: var(--text-3);
  font-weight: 500;
}
.pipe-sub.is-visible { display: block; white-space: normal; }
.pipe-spinner { width: 10px; height: 10px; border: 1.5px solid var(--accent-bg); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }

/* Sidebar Bottom */
.sidebar-bottom {
  padding: 9px 10px 10px;
  border-top: 1px solid var(--border);
  display: flex; flex-direction: column; gap: 7px;
  flex-shrink: 0;
  background: var(--surface-soft);
}
/* 收起/展开按钮 */
.sidebar-toggle {
  display: flex; align-items: center; justify-content: center; gap: 5px;
  width: 100%; min-height: 22px;
  border: none; border-radius: 6px;
  background: transparent; color: var(--text-3);
  font: 600 11px var(--font-body);
  cursor: pointer; transition: background 0.14s, color 0.14s;
}
.sidebar-toggle:hover { background: var(--bg-hover); color: var(--text-0); }
.sidebar-toggle-icon { transition: transform 0.22s var(--ease-out); flex-shrink: 0; }
.sidebar.collapsed .sidebar-toggle-icon { transform: rotate(180deg); }

/* ===== 收起态：窄图标栏 ===== */
.sidebar { transition: width 0.22s var(--ease-out); }
.sidebar.collapsed { width: 46px; }
.sidebar.collapsed .pipeline { padding: 12px 5px 8px; gap: 10px; }
.sidebar.collapsed .pipe-section-label { justify-content: center; padding: 0 0 2px; }
.sidebar.collapsed .pipe-section-label > span:not(.pipe-section-state) { display: none; }
.sidebar.collapsed .pipe-item {
  grid-template-columns: auto; justify-content: center;
  padding: 6px 0; min-height: 0;
}
.sidebar.collapsed .pipe-item .pipe-copy { display: none; }
.sidebar.collapsed .pipe-item-sub:not(:last-child)::after { display: none; }
.sidebar.collapsed .pipe-icon { width: 22px; height: 22px; }
/* 收起态：进行中步骤的角标脉冲点 */
.pipe-mini-pulse {
  position: absolute; top: -3px; right: -3px;
  width: 7px; height: 7px; border-radius: 50%;
  background: var(--accent);
  border: 1.5px solid var(--surface-raised);
  animation: pipeSectionPulse 1.6s var(--ease-out) infinite;
}
.sidebar.collapsed .sidebar-progress { display: none; }
.sidebar.collapsed .sidebar-bottom { padding: 9px 6px 10px; align-items: center; }
.sidebar.collapsed .refresh-btn { width: 28px; min-height: 28px; padding: 0; font-size: 0; gap: 0; }
/* 步骤跑马灯：四段主流程进度条，当前段流动光效 */
.sidebar-progress {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 2px 2px 4px;
}
.sidebar-progress-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.sidebar-progress-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--text-1);
}
.sidebar-progress-count {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-3);
}
.sidebar-progress-track {
  display: flex;
  gap: 4px;
}
.sidebar-progress-seg {
  position: relative;
  flex: 1;
  height: 5px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--overlay-track);
  cursor: pointer;
  overflow: hidden;
  transition: background 0.2s var(--ease-out), transform 0.15s var(--ease-out);
}
.sidebar-progress-seg:hover { transform: scaleY(1.6); }
.sidebar-progress-seg:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--button-focus);
}
.sidebar-progress-seg.done { background: var(--success); }
.sidebar-progress-seg.current { background: var(--accent-bg); }
/* 跑马灯流动光：当前段内的渐变高光持续滑动 */
.sidebar-progress-seg.current .sidebar-progress-seg-fill {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg,
    var(--accent) 0%,
    color-mix(in srgb, var(--accent) 30%, #fff 70%) 50%,
    var(--accent) 100%);
  background-size: 220% 100%;
  animation: seg-marquee 1.5s linear infinite;
}
.sidebar-progress-seg:not(.current) .sidebar-progress-seg-fill { display: none; }
@keyframes seg-marquee {
  from { background-position: 220% 0; }
  to { background-position: -220% 0; }
}
.sidebar-progress-labels {
  display: flex;
  gap: 4px;
}
.sidebar-progress-labels span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-size: 10.5px;
  color: var(--text-3);
}
.sidebar-progress-labels span.done { color: var(--success); }
.sidebar-progress-labels span.on {
  color: var(--accent-text);
  font-weight: 700;
}
.refresh-btn {
  width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 28px;
  padding: 0 10px; font-size: 12.5px; font-weight: 650; color: var(--button-text);
  background: var(--button-bg); border: 1px solid var(--button-border); border-radius: var(--button-radius);
  cursor: pointer; transition: all 0.18s var(--ease-out);
  box-shadow: var(--button-shadow);
}
.refresh-btn:hover {
  background: var(--button-bg-hover);
  border-color: var(--button-border-hover);
  color: var(--button-text-hover);
  box-shadow: var(--button-shadow-hover);
}
.refresh-btn:focus-visible {
  outline: none;
  border-color: var(--action-primary);
  box-shadow: 0 0 0 3px var(--button-focus), var(--button-shadow-hover);
}

/* ===== Main Content ===== */
.main { flex: 1; display: flex; flex-direction: column; overflow: hidden; min-width: 0; min-height: 0; border-radius: var(--radius); }
.content-panel { flex: 1; display: flex; flex-direction: column; overflow: hidden; position: relative; min-height: 0; }
.stage-subnav {
  align-self: flex-start;
  margin: 4px 12px 0;
  max-width: calc(100% - 24px);
  overflow-x: auto;
  flex-shrink: 0;
}
.stage-subnav-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  /* 压过全局 .seg-item{padding:7px 16px}，收紧子导航高度 */
  padding: 4px 13px;
  font-size: 12px;
}
.stage-subnav-item.active {
  background: var(--seg-active-bg);
  color: var(--text-0);
  box-shadow: 0 1px 4px rgba(0,0,0,0.12);
}
.stage-subnav-item.done {
  color: var(--text-1);
}
.stage-subnav-item.active.done {
  color: var(--text-0);
}
.stage-subnav-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--success);
}

/* Toolbar */
.step-toolbar {
  display: flex; align-items: center; gap: 10px;
  min-height: 44px;
  padding: 8px 12px; border-bottom: 1px solid var(--border);
  background: var(--surface-raised); flex-shrink: 0;
}
.prod-toolbar { background: var(--surface-raised); }
.toolbar-left { display: flex; align-items: center; gap: 8px; flex: 1; min-width: max-content; }
.toolbar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.step-indicator { display: flex; align-items: center; gap: 8px; flex-shrink: 0; white-space: nowrap; }
.step-num {
  width: 26px; height: 26px; border-radius: 10px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--accent-bg);
  font-family: var(--font-mono); font-size: 10px; font-weight: 800; color: var(--accent-text); letter-spacing: 0.05em;
}
.step-name { font-size: 12.5px; font-weight: 700; color: var(--text-1); font-family: var(--font-display); }
.char-count { font-size: 11px; color: var(--text-3); font-family: var(--font-mono); }
.director-gate-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-3); flex: 0 0 auto; }
.director-gate-dot.is-approved { background: var(--success); }
.director-gate-dot.is-draft { background: var(--warning); }
.director-gate-dot.is-stale { background: var(--error); }
.director-gate-dot.is-missing { background: var(--text-3); opacity: .55; }
.script-segment-summary { color: var(--text-2); }
.script-view-toggle {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--bg-1);
}
.script-view-toggle button {
  padding: 4px 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-3);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.script-view-toggle button.active {
  background: var(--surface-raised);
  color: var(--text-0);
  box-shadow: var(--shadow-sm);
}

/* Editor Area */
.step-editor { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.script-segment-stage { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.fill-textarea {
  flex: 1; border: none; border-radius: 0; padding: 26px 28px;
  font-size: 13.5px; line-height: 1.9; resize: none; outline: none;
  font-family: var(--font-body); background: var(--bg-input); color: var(--text-0);
}
.fill-textarea:focus { box-shadow: none; }

/* Step Empty State */
.step-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  flex: 1; min-height: 300px; gap: 10px; padding: 46px;
  animation: fadeIn 0.3s var(--ease-out);
}
.empty-visual {
  width: 72px; height: 72px; border-radius: 22px;
  background: var(--bg-1); color: var(--accent);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
  display: flex; align-items: center; justify-content: center;
  margin-bottom: 8px;
}
.empty-title { font-size: 22px; font-weight: 700; font-family: var(--font-display); color: var(--text-0); }
.empty-desc { font-size: 13px; color: var(--text-2); max-width: 420px; text-align: center; line-height: 1.8; }
.script-prereq-hint { max-width: 520px; padding: 10px 14px; border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 8px; background: var(--surface-soft); color: var(--text-2); font-size: 12.5px; line-height: 1.7; text-align: center; }
.step-empty-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; }

/* Step Loading */
.step-loading {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  flex: 1; gap: 12px;
}
.loading-text { font-size: 13px; color: var(--text-2); }

.storyboard-ref-list {
  min-height: 0;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
/* 嵌入中栏时：不自带内边距；高度封顶内部滚动，避免把下方提示词顶出首屏 */
.storyboard-ref-list.is-embedded { overflow: visible; padding: 0; }
.video-main-grid .storyboard-ref-list.is-embedded { max-height: 300px; overflow-y: auto; }
/* 视频列表选择模式快捷操作：复用分段芯片样式，去掉顶部虚线分隔 */
.video-quick-actions { margin: 0 12px 10px; padding-top: 0; border-top: none; }
.storyboard-ref-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}
.storyboard-ref-group + .storyboard-ref-group {
  margin-top: 4px;
}
.storyboard-ref-group-label {
  grid-column: 1 / -1;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  letter-spacing: 0.02em;
  padding: 0 2px;
}
.storyboard-ref-scope-hint {
  margin: 2px 0 6px;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--text-3);
}
.storyboard-ref-scope {
  display: inline-block;
  margin-left: 5px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--surface-outline);
  color: var(--text-3);
  font-size: 9.5px;
  font-weight: 600;
  vertical-align: 1px;
}
.storyboard-ref-scope:empty { display: none; }
.storyboard-ref-goto {
  flex-shrink: 0;
  align-self: center;
  border: none;
  background: transparent;
  padding: 0 2px;
  border-radius: var(--radius-sm, 6px);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--accent);
  cursor: pointer;
}
.storyboard-ref-goto:hover {
  background: var(--accent-bg);
}
.storyboard-ref-item {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  padding: 5px 7px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface-raised);
  cursor: pointer;
  transition: border-color 0.15s var(--ease-out), opacity 0.15s var(--ease-out);
}
.storyboard-ref-item:not(.is-readonly):hover { border-color: var(--accent); }
.storyboard-ref-item:not(.bound) {
  background: transparent;
  border-color: var(--border);
  opacity: 0.72;
}
.storyboard-ref-item:not(.bound):not(.is-readonly):hover { opacity: 1; border-color: var(--accent); }
.storyboard-ref-item:not(.bound) .storyboard-ref-main .storyboard-ref-name { color: var(--text-2); }
.storyboard-ref-item.bound {
  border-color: var(--accent);
  background: var(--accent-bg);
}
.storyboard-ref-item.bound:not(.is-readonly):hover { border-color: var(--accent); }
.storyboard-ref-item.is-readonly { cursor: default; }
.storyboard-ref-thumb {
  width: 30px;
  aspect-ratio: 1;
  border-radius: var(--radius-sm);
  border: 1px solid var(--surface-outline);
  overflow: hidden;
  background: var(--bg-2);
  color: var(--text-3);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 800;
}
.storyboard-ref-thumb:disabled { cursor: default; }
.storyboard-ref-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.storyboard-ref-main { min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 6px; }
.storyboard-ref-name {
  flex: none;
  max-width: 42%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-0);
}
.storyboard-ref-state {
  flex-shrink: 0;
  margin-left: auto;
  font-size: 10px;
  color: var(--text-3);
}
.storyboard-ref-state.is-ready { color: var(--success); }
.storyboard-ref-meta {
  flex: 1;
  min-width: 0;
  font-size: 10.5px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.storyboard-ref-empty {
  padding: 14px 10px;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.5;
  border: 1px dashed var(--surface-outline);
  border-radius: var(--radius);
}

/* Field */
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 500; color: var(--text-1); }
.field-row { display: flex; gap: 12px; }
.field-grid { display: grid; gap: 12px; }
.field-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.field-grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.locked-config {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  background: var(--surface-muted);
  border: 1px solid var(--surface-outline);
  color: var(--text-1);
  font-size: 11px;
  font-weight: 600;
}
.locked-config-banner {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--text-2);
}

/* Production tabs */
.prod-tabs { display: flex; gap: 4px; background: var(--bg-2); border-radius: var(--radius); padding: 2px; }
.prod-tab {
  display: flex; align-items: center; gap: 4px; min-height: 26px; padding: 0 10px; font-size: 11px;
  border: 1px solid transparent; background: transparent; color: var(--text-2); cursor: pointer;
  border-radius: calc(var(--radius) - 2px); transition: all 0.18s var(--ease-out); font-weight: 650;
  line-height: 1;
}
.prod-tab:hover { color: var(--text-0); background: var(--button-bg); border-color: var(--button-border); }
.prod-tab.active { background: var(--accent-bg); color: var(--accent-text); font-weight: 650; border-color: var(--accent-glow); box-shadow: none; }
.prod-tab:focus-visible {
  outline: none;
  border-color: var(--action-primary);
  box-shadow: 0 0 0 3px var(--button-focus), var(--button-shadow);
}
.prod-tab-badge { font-size: 10px; font-family: var(--font-mono); padding: 0 4px; background: var(--bg-3); border-radius: 99px; }
.prod-tab.active .prod-tab-badge { background: var(--accent-bg); color: var(--accent-text); }

/* 视频制作模式切换：原生逐镜头 / ComfyUI 整集工作流 */
.video-mode-tabs {
  display: inline-flex; gap: 2px; padding: 2px; flex-shrink: 0;
  background: var(--bg-2); border: 1px solid var(--border); border-radius: var(--radius);
}
.video-mode-tab {
  min-height: 22px; padding: 0 9px; font-size: 11px; font-weight: 600; line-height: 1;
  border: 1px solid transparent; border-radius: calc(var(--radius) - 2px);
  background: transparent; color: var(--text-3); cursor: pointer;
  transition: all 0.18s var(--ease-out);
}
.video-mode-tab:hover { color: var(--text-0); background: var(--bg-hover); }
.video-mode-tab.active {
  background: var(--surface-raised); color: var(--text-0);
  border-color: var(--border); box-shadow: var(--shadow-card);
}
.video-mode-tab:focus-visible {
  outline: none;
  border-color: var(--action-primary);
  box-shadow: 0 0 0 3px var(--button-focus);
}
/* ComfyUI 监控舞台：右侧嵌入官方工作流页面，网关校验路径票据 */
.comfy-embed-stage {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--surface-outline);
  background: var(--surface-muted);
  overflow: hidden;
}
.comfy-embed-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--surface-outline);
  background: var(--surface-raised);
}
.comfy-embed-heading { min-width: 0; }
.comfy-embed-title { font-size: 12.5px; font-weight: 800; color: var(--text-0); }
.comfy-embed-sub { margin-top: 2px; font-size: 10.5px; color: var(--text-3); }
.comfy-embed-metrics { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.comfy-embed-metrics span {
  display: inline-flex; align-items: baseline; gap: 2px;
  padding: 3px 7px; border: 1px solid var(--border); border-radius: 999px;
  background: var(--bg-2); color: var(--text-3); font-size: 10px; white-space: nowrap;
}
.comfy-embed-metrics b { color: var(--text-0); font-size: 11px; font-weight: 700; }
.comfy-embed-live {
  display: inline-flex; align-items: center; gap: 5px; margin-left: auto;
  padding: 3px 8px; border: 1px solid var(--surface-outline); border-radius: 999px;
  background: var(--overlay-track); color: var(--text-2); font-size: 10.5px; font-weight: 700; white-space: nowrap;
}
.comfy-embed-live.running { color: var(--accent-text); border-color: var(--accent-glow); background: var(--accent-bg); }
.comfy-embed-live.running .dot { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); }
.comfy-embed-actions { display: flex; align-items: center; gap: 6px; }
.comfy-embed-notice {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px;
  padding: 6px 12px; border-bottom: 1px solid var(--surface-outline);
  background: var(--bg-2); color: var(--text-2); font-size: 10.5px; line-height: 1.5;
}
.comfy-embed-notice.is-warning { border-left: 2px solid var(--warning, #d97706); }
.comfy-embed-body { flex: 1; min-height: 0; display: flex; background: #1b1b1b; }
.comfy-embed-state {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 10px; padding: 24px; color: var(--text-3); font-size: 12px; text-align: center;
}
.comfy-embed-state.is-error { color: var(--text-2); }
.comfy-embed-state-actions { display: flex; gap: 6px; }
.comfy-embed-frame {
  flex: 1; width: 100%; height: 100%; min-height: 0;
  border: 0; background: #1b1b1b; display: block;
}
.comfy-embed-foot {
  flex: none; padding: 5px 12px; border-top: 1px solid var(--surface-outline);
  background: var(--surface-raised); color: var(--text-3); font-size: 10px; line-height: 1.4;
}
/* 左侧任务列表底部常驻操作：修改切回原生逐镜，提交直接提交整集工作流 */
.video-task-footer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 12px;
  border-top: 1px solid var(--surface-outline);
  background: var(--surface-raised);
}
.video-task-footer-status {
  display: flex; align-items: center; gap: 6px;
  font-size: 10.5px; color: var(--text-2);
}
.video-task-footer-actions { display: flex; gap: 6px; }
.video-task-footer-actions .btn { flex: 1; justify-content: center; min-height: 28px; }

/* Production content */
.prod-content { flex: 1; overflow-y: auto; padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 10px; }
.prod-section-bar { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }

/* 资产栏动作：提取（虚线中性）与批量生成（强调色）视觉分组 */
.asset-bar-actions { align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.asset-bar-divider { width: 1px; height: 16px; margin: 0 4px; background: var(--surface-outline-strong); }
.asset-btn-extract {
  background: transparent;
  color: var(--text-2);
  box-shadow: none;
  border: 1px dashed var(--surface-outline-strong);
}
.asset-btn-extract:hover { background: var(--surface-muted); color: var(--text-1); }
.asset-btn-batch {
  background: var(--accent-bg);
  color: var(--accent-text);
  box-shadow: none;
}
.asset-btn-batch:hover { background: var(--accent); color: var(--on-accent); }

/* 资产分区标题：新增入口 + 卡片删除按钮 */
.asset-section-title { display: flex; align-items: center; gap: 8px; }
.asset-add-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px dashed var(--surface-outline-strong);
  background: transparent;
  color: var(--text-3);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}
.asset-add-btn:hover { color: var(--accent-text); border-color: var(--accent-text); }
.character-asset-card, .asset-click-card { position: relative; }
.asset-del-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 3;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, background 0.15s;
}
.asset-del-btn:hover { background: var(--action-danger); }
.character-asset-card:hover .asset-del-btn,
.asset-click-card:hover .asset-del-btn { opacity: 1; }

/* 分镜勾选：选择后批量生成视频提示词 */
.shot-check {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1.5px solid var(--surface-outline-strong);
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--on-accent);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.shot-check:hover { border-color: var(--accent); }
.shot-check.on { background: var(--accent); border-color: var(--accent); }
.shot-quick-btn {
  border: none;
  background: transparent;
  color: var(--accent-text);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  padding: 0;
  white-space: nowrap;
}
.shot-quick-btn:hover { text-decoration: underline; }
/* 多选模式：头部快捷操作独立一行，分段芯片样式 */
.shot-quick-actions {
  display: flex;
  gap: 6px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--surface-outline);
}
.shot-quick-actions .shot-quick-btn {
  flex: 1;
  padding: 5px 0;
  border-radius: 6px;
  background: var(--bg-2);
  color: var(--text-2);
  text-align: center;
  transition: background 0.15s, color 0.15s;
}
.shot-quick-actions .shot-quick-btn:hover {
  background: var(--accent-bg);
  color: var(--accent-text);
  text-decoration: none;
}

/* 新增资产弹窗 */

/* Asset grid */
.asset-section-title {
  margin-top: 2px;
  font-size: 12px;
  font-weight: 800;
  color: var(--text-1);
  letter-spacing: 0.04em;
}
.prop-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.prop-name-row .asset-name {
  min-width: 0;
}
.asset-props-empty {
  padding: 14px;
  border: 1px dashed var(--surface-outline);
  border-radius: var(--radius);
  color: var(--text-3);
  font-size: 12px;
  text-align: center;
}
.asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; align-items: stretch; }
.character-asset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 260px));
  justify-content: start;
  gap: 10px;
}
.asset-card {
  display: flex; flex-direction: column; overflow: hidden;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s var(--ease-out);
}
.asset-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-lift); }
.asset-click-card,
.character-asset-card {
  cursor: pointer;
}
.asset-click-card:focus-visible,
.character-asset-card:focus-visible {
  outline: none;
  border-color: var(--accent-glow);
  box-shadow: 0 0 0 3px var(--button-focus), var(--shadow-panel);
}
.character-asset-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s var(--ease-out);
}
.character-asset-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-lift);
  border-color: var(--border-strong);
}
.character-portrait {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  align-self: start;
  margin: 0;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius);
  background: var(--bg-2);
  overflow: hidden;
}
.character-portrait img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.character-portrait-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
}
.character-asset-main {
  min-width: 0;
  width: 100%;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.character-asset-overview {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.character-asset-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.character-title-block {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.character-name-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  flex-wrap: wrap;
}
.character-name {
  font-size: 13px;
  line-height: 1.25;
  color: var(--text-0);
}
.character-gen-btn { flex-shrink: 0; align-self: center; }
.studio-model-picks {
  display: flex; flex-wrap: nowrap;
  align-items: center;
  gap: 12px;
  margin-right: 12px;
  padding-right: 12px;
  border-right: 1px solid var(--border);
  /* 顶栏空间不足时选择器横向滚动，不换行（换行会把顶栏撑到 4 行、挤掉主工作区） */
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.studio-model-picks::-webkit-scrollbar { display: none; }
.studio-model-picks > * { flex-shrink: 0; }
.asset-final-prompt {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 7px;
  border-top: 1px solid var(--border);
  font-size: 10.5px;
  line-height: 1.5;
}
.afp-label {
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.05em;
  color: var(--text-3);
}
.afp-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-word;
  color: var(--text-2);
}
.afp-text.dim { color: var(--text-3); }
.asset-final {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-word;
  color: var(--text-2);
}
.asset-final .afp-label { margin-right: 4px; }
.character-visual-summary {
  max-width: 100%;
  display: flex;
  gap: 8px;
  overflow: hidden;
  color: var(--text-3);
  font-size: 10.5px;
  line-height: 1.45;
  white-space: nowrap;
}
.character-visual-summary span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.asset-cover { position: relative; aspect-ratio: 1; background: var(--bg-2); overflow: hidden; }
.asset-cover.wide { aspect-ratio: 16/9; }
.asset-cover img { width: 100%; height: 100%; object-fit: cover; }
.previewable-image { cursor: zoom-in; transition: transform 0.18s var(--ease-out), filter 0.18s var(--ease-out); }
.previewable-image:hover { transform: scale(1.015); filter: saturate(1.04); }
.asset-cover-badge {
  position: absolute;
  top: 7px;
  left: 7px;
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(255,255,255,0.85);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: 0 1px 4px rgba(0,0,0,0.08);
  color: var(--text-2);
  font-size: 9.5px;
  font-weight: 700;
}
.asset-cover-badge.is-ready {
  background: var(--success-bg);
  color: var(--tag-success-text);
}
.asset-cover-badge.is-pending {
  background: var(--accent-bg);
  color: var(--accent-text);
}
.asset-cover-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.asset-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px 8px;
  min-width: 0;
}
.asset-name {
  font-size: 13px;
  font-weight: 650;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 本集 / 其他集归属徽标（全剧共享资产展示） */
.asset-ep-badge {
  flex: none;
  font-size: 10px;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 999px;
  white-space: nowrap;
}
.asset-ep-badge.is-current {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
}
.asset-ep-badge.is-other {
  color: var(--text-2);
  background: var(--surface-muted);
  border: 1px solid var(--surface-outline);
}
.asset-shared-hint {
  font-size: 11px;
  color: var(--text-2);
  white-space: nowrap;
}
.asset-meta { font-size: 11px; line-height: 1.5; }
.asset-desc {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  word-break: break-word;
}
.asset-light {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.asset-foot { display: flex; align-items: center; gap: 4px; padding: 7px 11px; border-top: 1px solid var(--border); }

/* Frame grid */
.frame-grid { display: flex; flex-direction: column; gap: 8px; }
.frame-row {
  display: flex; align-items: center; gap: 14px;
  padding: 12px 14px; cursor: pointer;
  border-radius: var(--radius-lg);
  transition: all 0.15s;
  border: 1.5px solid transparent;
}
.frame-row:hover { background: var(--bg-0); border-color: var(--border); }
.frame-row.active {
  background: var(--bg-0);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}
.frame-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.frame-top { display: flex; align-items: center; gap: 8px; }
.frame-num {
  font-size: 13px; font-family: var(--font-mono); font-weight: 800;
  color: var(--accent);
}
.frame-badge {
  font-size: 11px; font-weight: 600; padding: 2px 8px;
  border-radius: 20px;
  background: var(--accent-bg); color: var(--accent);
  border: 1px solid var(--accent-glow);
  white-space: nowrap;
}
.frame-desc {
  font-size: 12px; line-height: 1.5; color: var(--text-1);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden;
}
.frame-meta { display: flex; align-items: center; gap: 6px; }
.frame-thumbs { display: flex; gap: 8px; flex-shrink: 0; }
.frame-thumb-wrap { display: flex; flex-direction: column; gap: 3px; align-items: center; }
.frame-thumb-label { font-size: 10px; font-weight: 600; color: var(--text-3); }
.frame-thumb {
  position: relative; width: 130px; aspect-ratio: 16/9;
  border-radius: 6px; overflow: hidden;
  background: var(--bg-2); cursor: pointer;
  transition: all 0.15s; border: 1.5px solid var(--border);
}
.frame-thumb:hover { border-color: var(--accent); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
.frame-thumb img { width: 100%; height: 100%; object-fit: cover; }
.frame-thumb-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.frame-re {
  position: absolute; top: 3px; right: 3px; width: 18px; height: 18px;
  border-radius: 50%; background: rgba(0,0,0,0.5); color: #fff;
  display: none; align-items: center; justify-content: center;
}
.frame-thumb:hover .frame-re { display: flex; }
.frame-scroll { flex: 1; overflow-y: auto; padding: 10px 12px; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--bg-3); flex-shrink: 0; }
.dot.ok { background: var(--success); }
.dot.pending {
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}

/* Video tasks */
.video-task-workbench {
  position: relative;
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(460px, 55%);
  overflow: hidden;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius-lg);
  background: var(--surface-raised);
}
.video-task-workbench.has-player {
  grid-template-columns: var(--vleft, 320px) minmax(0, 1fr);
}
.video-task-side {
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--vright, 340px);
  border-left: 1px solid var(--border);
  background: var(--surface-muted);
}
/* 三栏拖拽分隔条：透明热区覆盖分界，悬停/拖动时亮起 */
.video-col-divider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 9px;
  z-index: 6;
  cursor: col-resize;
  touch-action: none;
}
.video-col-divider.is-left { left: calc(var(--vleft, 320px) - 4px); }
.video-col-divider.is-right { right: calc(var(--vright, 340px) - 4px); }
.video-col-divider::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 4px;
  width: 1px;
  background: transparent;
  transition: background 0.15s, box-shadow 0.15s;
}
.video-col-divider:hover::after,
.video-col-divider:active::after {
  background: var(--accent);
  box-shadow: 0 0 6px var(--accent-glow);
}
:global(body.is-video-col-dragging) { cursor: col-resize; user-select: none; }
/* 中列：纯编辑区（分镜描述/氛围/视频提示词），占满高度 */
.video-main-col {
  min-width: 0;
  min-height: 0;
  display: flex;
}
.video-main-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 14px 16px 16px;
  background: var(--surface-raised);
}
/* 生成前检查动线集中一屏：上双栏（画面描述/氛围 ｜ 参考绑定），下整宽（视频提示词） */
.video-main-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.video-remote-source {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 12px;
  font-size: 12px;
  color: var(--text-2);
}
.video-remote-source a { max-width: 100%; overflow-wrap: anywhere; color: var(--accent); }

.video-player-history {
  min-height: 0;
  padding: 8px 12px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-raised);
}
.video-player-history-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
  font-size: 11px;
  font-weight: 700;
  color: var(--text-2);
}
.video-player-history-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--overlay-track);
  color: var(--text-3);
  font-size: 10px;
  font-weight: 750;
}
.video-player-history-list {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.video-history-item {
  position: relative;
  flex: 0 0 auto;
  width: 96px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1.5px solid var(--surface-outline);
  border-radius: var(--radius);
  background: var(--media-surface);
  cursor: pointer;
  transition: border-color 0.16s var(--ease-out), box-shadow 0.16s var(--ease-out);
}
.video-history-item:hover { border-color: var(--border-strong); }
.video-history-item video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.video-history-item.current {
  border-color: var(--accent);
}
.video-history-item.viewing {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}
.video-history-time {
  position: absolute;
  left: 4px;
  bottom: 4px;
  padding: 1px 4px;
  border-radius: 3px;
  background: rgba(0,0,0,0.6);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 9px;
}
.video-history-badge {
  position: absolute;
  right: 4px;
  top: 4px;
  padding: 1px 5px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--on-accent);
  font-size: 9px;
  font-weight: 700;
}
.video-history-del {
  position: absolute;
  right: 3px;
  top: 3px;
  width: 16px;
  height: 16px;
  display: none;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 50%;
  background: rgba(0,0,0,0.62);
  color: #fff;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.video-history-item:hover .video-history-del { display: flex; }
.video-task-player {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-bottom: 1px solid var(--border);
  background: var(--surface-raised);
}
.video-player-head {
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--surface-outline);
}
.video-player-head-info {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.video-player-title { color: var(--text-0); font-size: 13px; font-weight: 700; white-space: nowrap; }
.video-player-sub { color: var(--text-3); font-size: 11px; white-space: nowrap; }
.video-player-stage {
  flex: none;
  aspect-ratio: 16 / 9;
  max-height: 220px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--media-surface);
}
.video-player-video {
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  display: block;
}
/* 空态：保留 16:9 播放框，内容居中（图标 + 文案 + 生成按钮） */
.video-player-empty {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 6px;
  padding: 14px 16px;
  color: var(--text-3);
}
.video-player-empty-copy { display: flex; flex-direction: column; align-items: center; }
.video-player-empty-title { color: var(--text-1); font-size: 12.5px; font-weight: 700; }
.video-player-empty-desc { margin-top: 2px; font-size: 11px; line-height: 1.5; }
.video-player-empty-action { flex-shrink: 0; margin-top: 4px; }
.video-task-list {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: 0;
  border-radius: 0;
  background: var(--surface-raised);
}
.video-task-head {
  min-height: 48px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--surface-outline);
}
.video-task-title {
  font-size: 13px;
  line-height: 1.2;
  font-weight: 850;
  color: var(--text-0);
}
.video-task-meta {
  margin-top: 3px;
  font-size: 11px;
  line-height: 1.35;
  color: var(--text-3);
}
.video-task-metrics {
  margin-left: auto;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: wrap;
}
.video-task-metric,
.video-task-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 22px;
  padding: 0 8px;
  border: 1px solid var(--surface-outline);
  border-radius: 999px;
  background: var(--overlay-track);
  color: var(--text-2);
  font-size: 11px;
  font-weight: 750;
  white-space: nowrap;
}
.video-task-metric.is-done,
.video-task-status.is-done {
  color: var(--success);
  border-color: var(--success-bg);
  background: var(--success-bg);
}
.video-task-metric.is-pending,
.video-task-status.is-pending,
.video-task-status.is-ready {
  color: var(--accent-text);
  border-color: var(--accent-glow);
  background: var(--accent-bg);
}
.video-task-metric.is-failed,
.video-task-status.is-failed,
.video-task-status.is-blocked {
  color: var(--warning);
  border-color: var(--warning-bg);
  background: var(--warning-bg);
}
.video-task-table {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
/* 统计徽章兼作筛选器 */
button.video-task-metric { cursor: pointer; font-family: inherit; transition: box-shadow 0.15s; }
button.video-task-metric:hover { box-shadow: 0 0 0 2px var(--sel-glow); }
button.video-task-metric.on { box-shadow: 0 0 0 2px var(--accent); }
/* 批量视频：选择模式 */
.btn.is-on { border-color: var(--accent); color: var(--accent-text); background: var(--accent-bg); }
.video-retry-failed { color: var(--warning); border-color: var(--warning-bg); }
.video-task-row.is-selected { background: var(--sel-bg); box-shadow: inset 0 0 0 1.5px var(--sel); }
.video-task-check {
  position: absolute;
  top: 5px;
  right: 5px;
  z-index: 2;
  background: rgba(0,0,0,0.45);
  border-color: rgba(255,255,255,0.55);
}
.video-task-check.on { background: var(--accent); border-color: var(--accent); }
/* 生成前生效配置小结 */
.video-inspector-effective {
  margin: 0;
  padding: 4px 8px;
  border: 1px solid var(--accent-glow);
  border-radius: var(--radius);
  background: var(--accent-bg);
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.4;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 生成参数：强调卡片，时长是当前分镜生成的核心参数 */
.video-params-card {
  padding: 7px 10px;
  border: 1px solid var(--accent-glow);
  border-radius: var(--radius-lg);
  background: var(--accent-bg);
}
/* 审核失败引导 */
.video-task-error-hint {
  margin-top: 3px;
  color: var(--accent-text);
  font-weight: 600;
}
/* 批量生成确认弹窗 */
/* 批量进度：排队/处理/完成/失败一屏可见，运行中可停止后续 */
.video-batch-strip {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 10px 8px;
  padding: 10px 12px;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius);
  background: var(--bg-input);
}
.video-batch-strip-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.video-batch-strip-title { font-size: 12px; font-weight: 600; color: var(--text-0); }
.video-batch-strip-counts { font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; }
.video-batch-stop { margin-left: auto; }
.video-batch-progress { height: 4px; border-radius: 2px; background: var(--sel-bg); overflow: hidden; }
.video-batch-progress-fill { height: 100%; border-radius: 2px; background: var(--accent); transition: width 0.3s ease; }
.video-batch-strip.is-stopped .video-batch-progress-fill { background: var(--text-3); }
.video-batch-strip.is-done .video-batch-progress-fill { background: var(--success, var(--accent)); }
.video-batch-strip-note { margin: 0; font-size: 11px; color: var(--text-3); line-height: 1.5; }
@media (max-width: 720px) {
  .video-batch-strip { margin: 0 8px 8px; }
  .video-batch-strip-counts { width: 100%; }
}
.video-task-row {
  position: relative;
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) auto; flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-top: 1px solid var(--surface-outline);
  transition: background 0.16s var(--ease-out), border-color 0.16s var(--ease-out);
  cursor: pointer;
}
.video-task-row:first-child {
  border-top: 0;
}
.video-task-row:hover,
.video-task-row.is-pending {
  background: var(--bg-hover);
}
.video-task-row.is-failed {
  background: var(--error-bg);
}
.video-task-row.active {
  background: var(--sel-bg);
  box-shadow: inset 0 0 0 1.5px var(--sel), 0 0 0 3px var(--sel-glow);
}
.video-task-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.video-task-preview {
  position: relative;
  width: 56px;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius-sm);
  background: var(--bg-2);
}
.video-task-preview video,
.video-task-preview img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}
.video-task-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
}
.video-task-index {
  position: absolute;
  left: 3px;
  top: 3px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(0,0,0,0.56);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 800;
}
.video-task-main {
  min-width: 0;
}
.video-task-line {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.video-task-name {
  min-width: 0;
  font-size: 12px;
  line-height: 1.35;
  color: var(--text-0);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.video-task-transition-tag {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent);
  font-size: 10px;
  line-height: 1.5;
  white-space: nowrap;
}
.video-task-tags {
  position: relative;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 3px;
}
.storyboard-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--text-2);
  font-size: 9.5px;
  line-height: 1.5;
  white-space: nowrap;
}
.storyboard-tag.is-transition { background: #e0f2fe; color: #0369a1; }
.storyboard-tag.is-character { background: #dcfce7; color: #15803d; }
.storyboard-tag.is-empty { background: #f1f5f9; color: #64748b; }
.storyboard-tag.is-dialogue { background: #fef3c7; color: #b45309; }
.storyboard-tag.is-narration { background: #ede9fe; color: #6d28d9; }
.storyboard-tag.is-combat { background: #fee2e2; color: #b91c1c; }
.storyboard-tag.is-competition { background: #ffedd5; color: #c2410c; }
.storyboard-tag.is-memory { background: #fae8ff; color: #a21caf; }
.storyboard-tag.is-more { background: transparent; color: var(--text-3); }
.storyboard-tag-add {
  width: 16px;
  height: 16px;
  border: 1px dashed var(--border);
  border-radius: 50%;
  background: transparent;
  color: var(--text-3);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.storyboard-tag-add:hover { color: var(--accent); border-color: var(--accent); }
.storyboard-tag-menu {
  position: absolute;
  top: 20px;
  left: 0;
  z-index: 40;
  display: grid;
  grid-template-columns: repeat(2, minmax(90px, 1fr));
  gap: 4px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--panel-bg);
  box-shadow: var(--shadow-lg);
}
.storyboard-tag-menu button {
  padding: 4px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--text-2);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.storyboard-tag-menu button.on {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-bg);
}
.video-task-meta-line {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-size: 10.5px;
  color: var(--text-3);
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
}
.video-task-loc {
  color: var(--text-2);
}
.video-task-sep { color: var(--text-3); opacity: 0.5; }
.video-task-error {
  margin-top: 5px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--error);
}
.video-task-error-hint {
  margin-top: 3px;
  color: var(--accent-text, var(--accent));
  font-weight: 600;
}
.video-task-status {
  justify-self: end;
  align-self: center;
}
/* 行内紧凑状态（窄列表用）：小圆点 + 文字 */
.video-task-state {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  white-space: nowrap;
}
.video-task-state.is-done { color: var(--success); }
.video-task-state.is-pending { color: var(--accent-text); }
.video-task-state.is-failed { color: var(--warning); }
.video-task-actions {
  justify-self: end;
  align-self: center;
  display: flex;
  align-items: center;
  gap: 4px;
}
.video-task-action {
  justify-self: end;
  align-self: center;
  min-width: 0;
  width: 24px;
  height: 24px;
  padding: 0;
}
.video-task-more {
  justify-self: end;
  align-self: center;
  min-width: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  display: none;
}
.video-task-inspector {
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--border);
  background: var(--surface-muted);
}
.video-task-inspector .video-task-player,
.video-task-inspector .video-player-history {
  flex: none;
}
.video-task-inspector .video-preview-pane {
  flex: none;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.video-inspector-head {
  min-height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--surface-outline);
}
.video-inspector-title { color: var(--text-0); font-size: 14px; font-weight: 700; }
.video-inspector-sub { margin-top: 2px; color: var(--text-3); font-size: 11px; }
.video-inspector-body { flex: none; min-height: 0; display: flex; flex-direction: column; gap: 16px; padding: 16px 18px 18px; }
/* 检查器整体滚动，避免预览和参数挤占候选操作区。 */
.video-inspector-footer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 14px 11px;
  border-top: 1px solid var(--border);
  background: var(--surface-muted);
}
.video-inspector-section { flex-shrink: 0; display: flex; flex-direction: column; gap: 7px; }
.video-legacy-fields {
  padding: 8px;
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  background: var(--bg-1);
}
.video-legacy-fields summary {
  display: flex; align-items: center; gap: 6px;
  cursor: pointer; list-style: none; user-select: none;
}
.video-legacy-fields summary::-webkit-details-marker { display: none; }
.video-legacy-fields summary::before {
  content: '▸'; color: var(--text-3); font-size: 10px; transition: transform .15s ease;
}
.video-legacy-fields[open] summary::before { transform: rotate(90deg); }
.video-script-source {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: var(--radius);
  background: var(--bg-1);
}
.video-script-source-text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-1);
}
.video-script-speech { display: flex; flex-direction: column; gap: 3px; }
.video-script-speech-label { font-size: 11px; font-weight: 600; color: var(--text-3); }
.video-script-speech-line { margin: 0; font-size: 12px; line-height: 1.5; color: var(--text-0); }
.video-script-speaker { color: var(--accent); }
.video-shot-basics {
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-1);
}
.video-inspector-label { color: var(--text-0); font-size: 12px; font-weight: 700; }
.video-final-prompt { display: flex; flex-direction: column; gap: 7px; margin-top: 8px; padding-top: 10px; border-top: 1px dashed var(--border); }
.video-formal-prompt-text {
  min-height: 150px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: 10px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-1);
  color: var(--text-1);
}
.video-inspector-label-hero {
  color: var(--accent);
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.video-inspector-label-hero::before {
  content: '';
  width: 3px;
  height: 13px;
  border-radius: 2px;
  background: var(--accent);
}
.video-inspector-prompt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
/* MentionTextarea 内部元素需 :deep 穿透（scoped 样式默认到不了子组件内部） */
:deep(.video-inspector-prompt) {
  min-height: 176px;
  font-size: 13px;
  line-height: 1.6;
}
.video-inspector-params { display: grid; gap: 8px; }
.video-inspector-params div { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; }
.video-inspector-params dt { color: var(--text-3); }
.video-inspector-params dd { margin: 0; color: var(--text-1); text-align: right; }
.video-inspector-action { width: 100%; min-height: 32px; height: 32px; padding: 0 12px; font-size: 12.5px; }
/* 生成失败原因常驻显示：不再只靠 5 秒 toast */
.video-gen-error {
  margin: 8px 0 0;
  padding: 6px 8px;
  border-radius: 5px;
  border: 1px solid rgba(226, 84, 84, 0.45);
  background: rgba(226, 84, 84, 0.1);
  color: #e25454;
  font-size: 11.5px;
  line-height: 1.5;
  word-break: break-word;
}
/* 绑定参考图：当前分镜已绑定素材的图片平铺（生成时作为参考图提交） */
.video-bound-refs { display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 8px; }
.video-bound-ref {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  padding: 0;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius);
  background: var(--bg-2);
  color: var(--text-3);
  cursor: pointer;
  transition: border-color 0.15s var(--ease-out);
}
.video-bound-ref:hover { border-color: var(--accent); }
.video-bound-ref:disabled { cursor: default; }
.video-bound-ref:disabled:hover { border-color: var(--surface-outline); }
.video-bound-ref img { width: 100%; height: 100%; object-fit: cover; display: block; }
.video-bound-ref small {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 2px 5px;
  background: rgba(0,0,0,0.58);
  color: #fff;
  font-size: 9.5px;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.video-bound-ref-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-size: 11px; }
.video-bound-refs-empty { padding: 10px; border: 1px dashed var(--surface-outline); border-radius: var(--radius); color: var(--text-3); font-size: 11px; line-height: 1.5; }
/* L2 视觉预检 / L3 生成后验收 */
.visual-check-section { border-top: 1px dashed var(--border); padding-top: 10px; }
.visual-check-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.visual-check-report { display: flex; flex-direction: column; gap: 6px; }
.visual-check-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: var(--text-2); }
/* 验收未通过时的重生成提示：系统不再自动重出，由用户确认 */
.visual-check-retry { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 8px; border-radius: 6px; background: var(--warning-bg, rgba(245, 158, 11, 0.1)); border: 1px solid var(--warning, #f59e0b); font-size: 11.5px; }
.visual-check-retry-text { flex: 1 1 200px; min-width: 0; color: var(--text-1); line-height: 1.45; }
.visual-check-name { font-weight: 600; color: var(--text-1); }
.visual-check-checks { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 4px 12px; }
.visual-check-checks li { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: var(--text-2); }
.visual-check-state { flex-shrink: 0; font-size: 10.5px; }
.visual-check-state.is-pass { color: var(--success); }
.visual-check-state.is-warn { color: var(--warning, #f59e0b); }
.visual-check-state.is-block, .visual-check-state.is-fail { color: var(--error); }
.visual-check-state.is-skipped { color: var(--text-3); }
.visual-verdict.is-pass { background: var(--success-bg); color: var(--tag-success-text); }
.visual-verdict.is-warn { background: var(--warning-bg); color: var(--tag-warning-text); }
.visual-verdict.is-block, .visual-verdict.is-fail { background: var(--error-bg); color: var(--error); }
.visual-check-issues { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 4px; font-size: 11px; line-height: 1.5; color: var(--text-2); }
.visual-check-issues small { display: block; color: var(--text-3); }
.visual-check-ok { font-size: 11px; color: var(--success); }
.visual-check-frames { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; }
.visual-check-frame { flex: 0 0 92px; aspect-ratio: 16 / 9; padding: 0; border: 1px solid var(--surface-outline); border-radius: 6px; overflow: hidden; background: var(--bg-2); cursor: pointer; }
.visual-check-frame:hover { border-color: var(--accent); }
.visual-check-frame img { display: block; width: 100%; height: 100%; object-fit: cover; }
.video-param-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; white-space: nowrap; }
.video-param-name { color: var(--text-1); font-weight: 600; flex-shrink: 0; }
.video-param-value { color: var(--text-1); text-align: right; font-size: 11px; }
.video-param-control { display: inline-flex; align-items: center; gap: 6px; }
.video-param-unit { font-size: 11px; color: var(--text-2); }
.video-param-hint { margin-top: 6px; font-size: 11px; line-height: 1.5; color: var(--text-3); white-space: normal; }
.video-param-warn { color: var(--warning, #f59e0b); }

/* Prod grid */
.prod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.prod-card {
  display: flex; flex-direction: column; overflow: hidden;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s var(--ease-out);
  border-radius: 20px;
  background: var(--surface-raised);
  border: 1px solid var(--surface-outline);
}
.prod-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-lift); }
.prod-cover { position: relative; aspect-ratio: 16/9; background: var(--bg-2); overflow: hidden; }
.prod-cover img { width: 100%; height: 100%; object-fit: cover; }
.prod-video { width: 100%; height: 100%; object-fit: cover; background: #000; display: block; }
.prod-cover-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.prod-idx {
  position: absolute; top: 5px; left: 5px; font-size: 10px; font-weight: 700;
  font-family: var(--font-mono); background: rgba(0,0,0,0.5); color: #fff; padding: 1px 5px; border-radius: 3px;
}
.prod-overlay-badge {
  position: absolute; bottom: 5px; right: 5px; font-size: 10px; font-weight: 600;
  background: var(--success); color: var(--on-accent); padding: 1px 5px; border-radius: 3px;
}
.prod-info { padding: 10px 12px 8px; }
.prod-desc { font-size: 12px; line-height: 1.4; }
.prod-meta-line { margin-top: 5px; font-size: 10px; color: var(--text-3); }
.prod-dots { display: flex; align-items: center; gap: 4px; margin-top: 5px; color: var(--text-3); }
.prod-error {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--error);
}
.prod-actions { display: flex; gap: 6px; padding: 8px 10px 10px; border-top: 1px solid var(--surface-outline); }
.prod-actions .btn { flex: 1; justify-content: center; }

.asset-ref-chip {
  font-size: 10px;
  font-weight: 700;
  color: var(--text-3);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 1px 6px;
  white-space: nowrap;
}
.tag-ref { color: var(--accent-text); background: var(--accent-bg); border-color: transparent; }
/* Export */
.export-split { flex: 1; display: flex; min-height: 0; }
.export-main { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; align-items: stretch; gap: 18px; padding: 16px 20px 24px; }
/* 平板底部粘性操作栏：仅在 1180 内显示（基础态隐藏，桌面不出现） */
.export-sticky-bar { display: none; }
.export-section { display: flex; flex-direction: column; min-height: 0; }
.export-section-grow { flex: 1; }
.export-section-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.export-section-title { font-size: 13px; font-weight: 800; color: var(--text-0); }
.export-merge-strip { display: flex; gap: 12px; overflow-x: auto; padding-bottom: 4px; }
.merge-card {
  flex: 0 0 auto;
  width: 260px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--radius);
  background: var(--surface-raised);
  border: 1px solid var(--border);
}
.merge-card video {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 6px;
  background: var(--media-surface);
  display: block;
}
.merge-card-pending {
  width: 100%;
  aspect-ratio: 16 / 9;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 12px;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-3);
  font-size: 11px;
  text-align: center;
}
.merge-card-pending.is-failed { color: var(--error); background: var(--error-bg); }
.merge-card-title { font-size: 12px; font-weight: 600; color: var(--text-1); padding: 6px 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.merge-card-meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-3); min-width: 0; }
.merge-card-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.merge-card-actions .btn { padding: 3px 8px; }
.merge-card-actions .merge-card-del { margin-left: auto; color: var(--text-3); }
.merge-card-actions .merge-card-del:hover { color: var(--error); }
.merge-card.playable { cursor: pointer; }
.merge-card.playable:hover { border-color: var(--border-strong); box-shadow: var(--shadow-card); }
.merge-card-thumb { position: relative; }
.merge-card-play {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: rgba(0,0,0,0.28);
  color: #fff;
  opacity: 0;
  transition: opacity 0.15s var(--ease-out);
  pointer-events: none;
}
.merge-card.playable:hover .merge-card-play { opacity: 1; }
.export-merge-empty {
  padding: 14px;
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  color: var(--text-3);
  font-size: 12px;
  text-align: center;
}
.export-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  align-content: start;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 12px;
}
.exp-card { display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 8px; border-radius: var(--radius); background: var(--surface-raised); border: 1px solid var(--border); }
.exp-card:hover { border-color: var(--border-strong); box-shadow: var(--shadow-card); }
.exp-card.playable { cursor: pointer; }
.exp-card.selected { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-glow); }
.exp-check {
  position: absolute;
  right: 6px;
  top: 6px;
  width: 18px;
  height: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1.5px solid rgba(255,255,255,0.9);
  background: rgba(0,0,0,0.35);
  color: #fff;
}
.exp-check.on { background: var(--accent); border-color: var(--accent); }
.exp-thumb {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1px solid var(--surface-outline);
  border-radius: 6px;
  background: var(--media-surface);
}
.exp-thumb video { width: 100%; height: 100%; object-fit: cover; display: block; }
.exp-thumb-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.exp-thumb-index {
  position: absolute;
  left: 5px;
  top: 5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(0,0,0,0.56);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 800;
}
.exp-thumb-duration {
  position: absolute;
  right: 5px;
  bottom: 5px;
  padding: 1px 4px;
  border-radius: 3px;
  background: rgba(0,0,0,0.6);
  color: #fff;
  font-family: var(--font-mono);
  font-size: 9px;
}
/* 镜头预览：悬停浮现的居中播放钮，点击打开预览弹窗（不影响卡片勾选） */
.exp-play {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%) scale(0.9);
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: rgba(0,0,0,0.62);
  color: #fff;
  opacity: 0;
  cursor: pointer;
  transition: opacity 0.15s, transform 0.15s, background 0.15s;
}
.exp-card:hover .exp-play { opacity: 1; transform: translate(-50%, -50%) scale(1); }
.exp-play:hover { background: var(--accent); }
.exp-row-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.exp-transition-tag {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent);
  font-size: 10px;
  line-height: 1.6;
  white-space: nowrap;
}

/* ===== 平板页签 / 步骤抽屉 / 底部操作栏 ===== */
.video-tablet-bar { display: none; }
.video-tablet-tabs { display: flex; align-items: center; gap: 4px; min-width: 0; }
.video-tablet-tab {
  min-width: 44px;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-2);
  font: 700 12px var(--font-body);
  white-space: nowrap;
  cursor: pointer;
}
.video-tablet-tab.on { background: var(--sel-bg); color: var(--sel-text); }
.video-tablet-tab:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--button-focus);
}
.video-tablet-steps-btn {
  margin-left: auto;
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--surface-outline);
  border-radius: var(--radius-pill);
  background: var(--bg-hover);
  color: var(--text-1);
  font: 700 12px var(--font-body);
  cursor: pointer;
}
.video-tablet-back { min-width: 44px; min-height: 44px; justify-content: flex-start; }
.video-tablet-actions { display: none; }

/* Shared */
.dim { color: var(--text-3); }

@media (max-width: 1180px) {
  .sidebar { width: 180px; }
  .sidebar.collapsed { width: 46px; }

  /* 平板/窄窗口：顶栏单行放不下模型选择器与全部操作按钮，
     单行会把标题挤成 0 宽并把右侧按钮裁出屏幕；改为分行并允许内部换行 */
  .studio-topbar {
    flex-direction: column;
    align-items: stretch;
  }
  .studio-topbar-side {
    flex-wrap: wrap;
    justify-content: space-between; flex: 0 0 auto;
  }
  .studio-model-picks {
    flex-wrap: wrap;
    margin-right: 0;
    padding-right: 0;
    border-right: 0;
    /* 窄屏：选择器之间收紧，并允许整块横向滚动，尽量少占顶栏高度 */
    gap: 6px;
    overflow-x: auto;
  }
  .studio-model-picks :deep(.model-select) { max-width: 170px; }
  .studio-actions {
    flex-wrap: wrap;
  }


  .asset-grid,
  .character-asset-grid,
  .prod-grid {
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  }

  .character-asset-grid { justify-content: start; }

  .export-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }



  /* 平板：导出头部操作收进底部粘性栏 */
  .export-head-actions { display: none; }
  .export-sticky-bar {
    position: sticky;
    bottom: 0;
    z-index: 3;
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    padding: 10px 12px calc(10px + var(--safe-bottom));
    border-top: 1px solid var(--border);
    background: var(--panel-bg);
  }
  .export-sticky-bar .btn { min-height: 44px; }
  .export-main:has(.delivery-review[open]) .export-sticky-bar { position: static; }
  .export-main { padding-bottom: calc(24px + var(--safe-bottom)); }

  /* 平板：合并状态常驻卡（后端无百分比，只做不确定进度；无重试接口） */
  .merge-status-card { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-raised); }
  .merge-status-head { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 12px; color: var(--text-1); }
  .merge-status-title { font-weight: 800; }
  .merge-status-name { font-size: 11px; color: var(--text-3); }
  .merge-status-bar { position: relative; height: 4px; overflow: hidden; border-radius: 999px; background: var(--border); }
  .merge-status-bar span { position: absolute; top: 0; bottom: 0; left: -40%; width: 40%; border-radius: inherit; background: var(--accent); animation: merge-status-slide 1.4s ease-in-out infinite; }
  .merge-status-card.is-failed { border-color: var(--error); }
  .merge-status-card.is-failed .merge-status-head { color: var(--error); }
  .merge-status-error { margin: 0; font-size: 11px; color: var(--error); word-break: break-word; }
  @keyframes merge-status-slide {
    0% { left: -40%; }
    100% { left: 100%; }
  }
}

@media (max-width: 1080px) {
  .studio-body {
    grid-template-columns: 1fr;
  }

  .sidebar,
  .sidebar.collapsed { width: 100%; flex-direction: row; overflow: visible; min-width: 0; }

  /* 横向侧栏：流程项可滚动，右侧操作区（刷新）不被挤压、也不遮挡流程项 */
  .pipeline { flex: 1 1 0; min-width: 0; flex-direction: row; overflow-x: auto; overflow-y: hidden; }

  .pipe-section { flex-direction: row; align-items: center; gap: 2px; flex-shrink: 0; }

  .pipe-section-label { display: none; }

  .pipe-item {
    flex-shrink: 0;
    width: auto;
    min-height: 40px;
  }

  .pipe-item-sub:not(:last-child)::after { display: none; }

  .sidebar.collapsed .pipeline { padding: 12px 10px 8px; gap: 8px; }
  .sidebar.collapsed .pipe-section-label { display: none; }
  .sidebar.collapsed .pipe-item { grid-template-columns: auto 1fr auto; justify-content: flex-start; padding: 7px 10px; min-height: 40px; }
  .sidebar.collapsed .pipe-item .pipe-copy { display: block; }

  .sidebar-toggle { display: none; }
  .sidebar-progress { display: none; }

  .sidebar-bottom {
    flex-direction: row;
    align-items: center;
    border-top: 0;
    background: transparent;
    padding: 4px 6px;
  }

  .refresh-btn { display: inline-flex; width: auto; flex-shrink: 0; }

  .video-task-workbench.has-player {
    grid-template-columns: var(--vleft, 180px) minmax(0, 1fr);
  }

  .video-task-side {
    grid-template-columns: minmax(0, 1fr) var(--vright, 280px);
  }

  .video-main-grid {
    grid-template-columns: 1fr;
  }

  .split-layout,
  .export-split {
    flex-direction: column;
  }

  .sb-scene-select { max-width: none; flex: 1; }


  .field-grid-4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .character-asset-grid {
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  }

  .video-task-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .video-task-metrics {
    width: 100%;
    margin-left: 0;
    justify-content: flex-start;
  }

  .video-task-row {
    grid-template-columns: 56px minmax(0, 1fr) auto;
  }

}

/* ===== 任务列表面板 ===== */

/* 任务触发按钮(顶栏) */
.task-drawer-trigger {
  position: relative;
}
.task-drawer-badge {
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--action-primary-text);
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.ai-transition-kind {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 10px;
}
.ai-transition-degraded {
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 0 5px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.55);
  color: var(--warning);
  font-size: 9px;
}

@media (max-width: 900px) {
  .studio {
    padding: 8px;
    gap: 8px;
  }

  .studio-topbar-main {
    align-items: flex-start;
  }

  .studio-topbar {
    flex-direction: column;
    align-items: stretch;
  }

  .studio-topbar-side {
    justify-content: space-between;
  }

  .sidebar {
    max-height: 340px;
  }

  .studio-topbar-side,
  .studio-actions {
    flex-wrap: wrap;
  }

  .toolbar-right,
  .export-bar {
    flex-wrap: wrap;
  }

  .asset-grid,
  .character-asset-grid,
  .prod-grid {
    grid-template-columns: 1fr;
  }

  .character-asset-card {
    min-height: 0;
  }

  .character-asset-overview {
    grid-template-columns: 1fr;
  }

  .character-portrait {
    width: auto;
  }

  .character-asset-main {
    padding: 10px;
  }

  .character-asset-head {
    align-items: stretch;
    flex-direction: column;
  }

  .video-task-workbench {
    grid-template-columns: 1fr;
    overflow-y: auto;
    scroll-padding-bottom: calc(72px + var(--safe-bottom));
  }

  /* 紧凑平板：has-player 的两列规则特异性更高，必须同级覆盖，否则页签会被塞进左侧 180px 列 */
  .video-task-workbench.has-player {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .video-task-workbench.has-player .video-tablet-bar { grid-column: 1 / -1; }

  .video-tablet-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    position: sticky;
    top: 0;
    z-index: 5;
    padding: 6px 8px;
    background: var(--surface-raised);
    border-bottom: 1px solid var(--surface-outline);
  }

  .video-tablet-actions {
    display: flex;
    align-items: stretch;
    gap: 8px;
    position: sticky;
    bottom: calc(100dvh - var(--app-vvh, 100dvh));
    z-index: 4;
    padding: 8px 10px;
    padding-bottom: calc(8px + var(--safe-bottom));
    background: var(--surface-raised);
    border-top: 1px solid var(--surface-outline);
  }

  .video-tablet-actions .btn {
    flex: 1;
    min-height: 44px;
    justify-content: center;
  }

  .video-tablet-back {
    min-width: 44px;
    min-height: 44px;
    align-self: flex-start;
    margin: 8px 10px 0;
  }

  .video-param-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
    white-space: normal;
  }

  /* 窄屏纵向堆叠后无栏间分界，隐藏拖拽分隔条 */
  .video-col-divider { display: none; }

  .video-task-inspector {
    border-top: 1px solid var(--surface-outline);
    border-left: 0;
  }

  .video-task-side {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--surface-outline);
    border-left: 0;
  }

  /* 窄屏：ComfyUI 监控页纵向堆叠，保留可操作的页面高度 */
  .comfy-embed-stage {
    min-height: 72vh;
    border-top: 1px solid var(--surface-outline);
    border-left: 0;
  }

  /* 窄屏：中列改为纵向堆叠，由外层 workbench 整体滚动 */
  .video-main-col {
    display: flex;
    flex-direction: column;
    flex: none;
  }

  .video-main-scroll {
    flex: none;
    overflow: visible;
  }

  .video-task-side .video-task-inspector {
    flex: none; /* 窄屏下由外层 workbench 整体滚动，检查器按内容撑开，不参与 flex 收缩 */
    border-top: 0;
    display: flex;
    flex-direction: column;
    overflow: visible;
  }

  .video-inspector-body {
    overflow: visible;
  }

  .video-task-player {
    flex: none; /* 禁止收缩：否则 stage 的 min-height 会使其溢出播放器并遮挡下方检查器 */
  }

  .video-player-stage {
    flex: none;
    max-height: 220px;
  }

  .video-task-workbench[data-pane="preview"] .video-player-stage {
    aspect-ratio: auto;
    max-height: none;
    height: clamp(240px, calc(var(--app-vvh, 100dvh) - 260px), 70vh);
  }

  .frame-row {
    flex-direction: column;
    align-items: stretch;
  }

  .field-grid-2,
  .field-grid-4 {
    grid-template-columns: 1fr;
  }

  .frame-thumbs {
    width: 100%;
  }

  .frame-thumb {
    width: 100%;
  }

}

/* ===== 窄平板步骤抽屉（复用同一个侧栏节点） ===== */
@media (max-width: 744px) {
  .video-steps-scrim { position: fixed; inset: 0; background: var(--scrim); z-index: 130; }

  .video-steps-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--surface-outline);
    flex-shrink: 0;
  }

  .video-steps-drawer-title { font-size: 13px; font-weight: 800; color: var(--text-0); }
  .video-steps-drawer-close { min-width: 44px; min-height: 44px; }

  .sidebar.is-steps-drawer {
    position: fixed;
    left: var(--safe-left);
    top: var(--safe-top);
    bottom: var(--safe-bottom);
    width: min(340px, calc(100vw - 32px));
    max-height: none;
    z-index: 131;
    flex-direction: column;
    background: var(--panel-bg);
    border: 1px solid var(--panel-border);
    box-shadow: var(--shadow-xl);
    overflow: hidden;
  }

  .sidebar.is-steps-drawer:not(.open) { display: none; }
  .sidebar.is-steps-drawer .pipeline { flex-direction: column; overflow-y: auto; overflow-x: hidden; }
  .sidebar.is-steps-drawer .pipe-section { flex-direction: column; align-items: stretch; }
  .sidebar.is-steps-drawer .pipe-section-label { display: flex; }
  .sidebar.is-steps-drawer .pipe-item { flex-direction: row; width: 100%; }
  .sidebar.is-steps-drawer .sidebar-bottom {
    flex-direction: column;
    align-items: stretch;
    border-top: 1px solid var(--border);
    background: var(--surface-soft);
  }

  .export-grid { grid-template-columns: 1fr; }
  .character-asset-card { min-height: 0; }

  /* 顶栏全局步骤入口：窄屏任意面板都能打开同一个抽屉；
     选择器需与 .studio-topbar .btn 同特异性，否则 height/padding 被其覆盖 */
  .studio-topbar .topbar-steps-btn { min-height: 44px; height: 44px; padding: 0 12px; flex-shrink: 0; }
}

/* ===== AI 过渡片段（导出页 + 拼接弹窗） ===== */
.ai-transition-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: 4px;
  padding: 2px 4px 2px 10px;
  border: 1px solid var(--surface-outline);
  border-radius: 999px;
  background: var(--bg-hover);
  font-size: 11px;
  color: var(--text-1);
  white-space: nowrap;
}
.ai-transition-chip.unsupported { opacity: 0.65; }
.ai-transition-chip-state { display: inline-flex; align-items: center; gap: 4px; color: var(--text-3); }
.ai-transition-status {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-outline);
  color: var(--text-2);
}
.ai-transition-status.ok { color: var(--success); }
.ai-transition-status.failed { color: var(--error); }
.ai-transition-status.pending { color: var(--accent); }
.ai-transition-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 10px;
}
.ai-transition-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-raised);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s var(--ease-out), box-shadow 0.15s var(--ease-out);
}
.ai-transition-card:hover {
  border-color: var(--border-strong);
  box-shadow: var(--shadow-card);
}
.ai-transition-card-thumb {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: 6px;
  overflow: hidden;
  background: var(--media-surface);
}
.ai-transition-card-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ai-transition-card-thumb .ai-transition-status {
  position: absolute;
  top: 6px;
  left: 6px;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(8px);
}
.ai-transition-card-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: var(--text-3);
}
.ai-transition-card-play {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.22);
  color: #fff;
  opacity: 0;
  transition: opacity 0.15s var(--ease-out);
}
.ai-transition-card:hover .ai-transition-card-play { opacity: 1; }
.ai-transition-card-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
  color: var(--text-1);
}
@media (hover: none) and (pointer: coarse) {
  .video-task-row { grid-template-columns: 56px minmax(0, 1fr) auto; }
  .video-task-actions { gap: 6px; }
  .video-task-more {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    min-width: 44px;
  }
  .video-task-action {
    width: 44px;
    height: 44px;
    min-width: 44px;
    opacity: 1;
  }
}

/* 平板粗指针：镜头行放大缩略图与命中区，删除收进「更多」菜单 */
@media (max-width: 1180px) and (hover: none) and (pointer: coarse) {
  .video-task-row {
    min-height: 48px;
    grid-template-columns: 96px minmax(0, 1fr) auto;
  }

  .video-task-preview {
    width: 96px;
    height: 54px;
    aspect-ratio: auto;
  }

  .video-task-action,
  .video-task-more {
    min-width: 44px;
    min-height: 44px;
    width: 44px;
    height: 44px;
  }
}

/* 第四步声音计划：按声音单元和时间线轨道只读展示 */

@media (max-width: 744px) and (hover: none) and (pointer: coarse) { .video-task-row { grid-template-columns: 72px minmax(0, 1fr); grid-template-areas: "preview main" "actions actions"; row-gap: 6px; } .video-task-preview { grid-area: preview; width: 72px; height: auto; } .video-task-main { grid-area: main; } .video-task-actions { grid-area: actions; justify-content: flex-end; } }

/* ——— 资产工具条：默认只露主操作，分类动作收进下拉 ——— */
.asset-toolbar { align-items: center; gap: 8px; }
.asset-toolbar-kicker { color: var(--text-2); font-size: 12px; font-weight: 600; }
.asset-more { position: relative; }
.asset-more-trigger {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 5px;
  color: var(--text-2);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
  list-style: none;
}
.asset-more-trigger::-webkit-details-marker { display: none; }
.asset-more[open] .asset-more-trigger { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); color: var(--text-1); }
.asset-more-body {
  position: absolute;
  z-index: 30;
  top: calc(100% + 4px);
  right: 0;
  display: grid;
  gap: 4px;
  min-width: 140px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
.asset-more-body .btn { justify-content: flex-start; }
.asset-empty-blocker { max-width: 560px; margin: 2px 0 0; color: #a16207; font-size: 11.5px; line-height: 1.55; }
/* 资产解锁进度：一行放完，缺的项用空心点，已完成的用实心点，不额外占竖向空间 */
.asset-unlock-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  margin: 0 0 10px;
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-2) 60%, transparent);
  font-size: 11.5px;
  line-height: 1.6;
}
.asset-unlock-kicker { color: var(--text-2); font-weight: 600; }
.asset-unlock-item { display: inline-flex; align-items: center; gap: 5px; color: var(--text-1); white-space: nowrap; }
.asset-unlock-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, var(--text-3) 70%, transparent);
  background: transparent;
  flex: none;
}
.asset-unlock-item.is-done { color: var(--text-2); }
.asset-unlock-item.is-done .asset-unlock-dot { border-color: var(--success, #16a34a); background: var(--success, #16a34a); }
/* 六类已齐、只差音色/设定图时，提示改成"已可生成"，避免用户误以为按钮该是灰的 */
.asset-unlock-hint.is-ready {
  border-color: color-mix(in srgb, var(--success, #16a34a) 32%, var(--border));
  background: color-mix(in srgb, var(--success, #16a34a) 7%, transparent);
}
.asset-unlock-hint.is-ready .asset-unlock-kicker { color: var(--success, #16a34a); }
.asset-unlock-item.is-optional { color: var(--text-2); white-space: normal; }
</style>
