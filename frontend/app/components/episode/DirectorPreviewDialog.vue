<template>
      <div v-if="open || embedded" :class="embedded ? 'director-page-shell' : 'overlay'" @click.self="!embedded && $emit('update:open', false)">
        <div
          ref="dialogEl"
          :class="['dialog', 'v2-preview-dialog', 'dp-dialog', { 'is-embedded': embedded }]"
          :role="embedded ? 'region' : 'dialog'"
          :aria-modal="embedded ? undefined : 'true'"
          :aria-label="stageTitle"
          tabindex="-1"
          @keydown="onDialogKeydown"
        >
          <!-- 页内嵌时，页面顶部状态条已经写明阶段、版本和状态，这里不再重复标题 -->
          <header v-if="!embedded" class="dialog-head">
            <div class="dp-head-main">
              <h2 class="dialog-title">{{ stageTitle }}</h2>
              <div v-if="view" class="dp-head-meta">
                <span class="tag mono">v{{ view.version }}</span>
                <span class="tag" :class="{ 'tag-success': view.status === 'approved' }">{{ statusText }}</span>
                <span class="tag" :class="directorGatePassed ? 'tag-success' : 'tag-warning'">
                  门禁{{ directorGatePassed ? '通过' : '未过' }}
                  <template v-if="gateCounts">· {{ gateCounts }}</template>
                </span>
                <span v-if="view.stale" class="tag tag-warning">已过期</span>
              </div>
            </div>
            <div v-if="!embedded" class="v2-preview-kind-tabs">
              <button class="btn btn-sm" :class="{ 'btn-primary': directorPreview.stage === 'preproduction' }" @click="switchDirectorStage('preproduction')">
                {{ t('storyboardV2.preview.directorD0') }}
              </button>
              <button class="btn btn-sm" :class="{ 'btn-primary': directorPreview.stage === 'production' }" @click="switchDirectorStage('production')">
                {{ t('storyboardV2.preview.directorD1') }}
              </button>
            </div>
            <button v-if="!embedded" class="btn btn-ghost btn-sm" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
          </header>

          <div class="dialog-body dp-body">
            <div v-if="directorPreview.loading" class="v2-preview-state">
              <Loader2 :size="18" class="animate-spin" />
              {{ t('storyboardV2.preview.loading') }}
            </div>
            <div v-else-if="directorPreview.error" class="v2-preview-state is-error">{{ directorPreview.error }}</div>

            <!-- 还没有方案：一句话说明 + 一个主按钮 -->
            <template v-else-if="!view">
              <section class="dp-empty">
                <h3>{{ directorPreview.stage === 'preproduction' ? '还没有导演剧本方案' : '还没有导演拍摄方案' }}</h3>
                <p>
                  {{ directorPreview.stage === 'preproduction'
                    ? '导演会先读原文，确定这集讲什么、分几场、有哪些关键节拍，再据此改写剧本。'
                    : '导演会基于当前剧本与资产，确定空间、覆盖方式、逐镜任务和连续性，再交给分镜。' }}
                </p>
                <button
                  class="btn btn-primary"
                  :disabled="directorPreview.generating || rn || remoteReadonly || !workflowActionEnabled('generate')"
                  :title="workflowActionReason('generate')"
                  @click="generateDirectorPlan(false)"
                >
                  <Loader2 v-if="directorPreview.generating" :size="13" class="animate-spin" />
                  {{ directorPreview.stage === 'preproduction' ? '生成导演剧本方案' : '生成导演拍摄方案' }}
                </button>
                <p v-if="!workflowActionEnabled('generate') && workflowActionReason('generate')" class="dp-note">
                  {{ workflowActionReason('generate') }}
                </p>
                <!-- 上次生成失败的原因：不做这一步，按钮转完回来还是"未生成"，用户不知道发生了什么 -->
                <p v-if="lastGenerateError" class="dp-note is-error" role="alert">
                  上次生成没有成功：{{ lastGenerateError }}
                </p>
              </section>

              <details v-if="directorPreview.legacyStatus" class="dp-fold">
                <summary>兼容旧稿</summary>
                <div class="dp-fold-body">
                  <p class="dp-note">
                    {{ t('storyboardV2.preview.directorLegacySummary', {
                      scriptChars: directorPreview.legacyStatus.script_chars,
                      storyboards: directorPreview.legacyStatus.storyboard_count,
                    }) }}
                  </p>
                  <p v-if="!directorPreview.legacyStatus.can_seed_d0 && directorPreview.stage === 'preproduction'" class="dp-note">
                    {{ t('storyboardV2.preview.directorLegacyNoScript') }}
                  </p>
                  <p v-if="directorPreview.stage === 'production' && !directorPreview.legacyStatus.can_seed_d1" class="dp-note">
                    {{ t('storyboardV2.preview.directorLegacyNeedD0') }}
                  </p>
                  <button
                    v-if="directorPreview.stage === 'preproduction' ? directorPreview.legacyStatus.can_seed_d0 : directorPreview.legacyStatus.can_seed_d1"
                    class="btn btn-sm"
                    :disabled="directorPreview.legacySeeding || directorPreview.generating || rn || remoteReadonly || !workflowActionEnabled('save')"
                    :title="workflowActionReason('save')"
                    @click="seedLegacyDirectorDraft"
                  >
                    <Loader2 v-if="directorPreview.legacySeeding" :size="12" class="animate-spin" />
                    {{ directorPreview.stage === 'preproduction' ? t('storyboardV2.preview.directorLegacySeedD0') : t('storyboardV2.preview.directorLegacySeedD1') }}
                  </button>
                  <p class="dp-note">{{ t('storyboardV2.preview.directorLegacySeedHint') }}</p>
                </div>
              </details>
            </template>

            <template v-else>
              <!-- 1. 这集讲什么：先给结论，再给数字 -->
              <section class="dp-hero">
                <span class="dp-eyebrow">这集讲什么</span>
                <p class="dp-hero-text">{{ intentCore || '—' }}</p>
                <div class="dp-facts">
                  <span v-if="directorScenes.length"><b>{{ directorScenes.length }}</b> 场</span>
                  <span v-if="keyBeats.length"><b>{{ keyBeats.length }}</b> 个关键节拍</span>
                  <!-- 段级方案是分镜划分的唯一依据：它的镜数才是「这集实际会怎么拍」。
                       旧口径的 keyShots 只是重点镜头，两者不可混报。 -->
                  <span v-if="segmentShotTotal"><b>{{ segmentShotTotal }}</b> 个镜头（按段拍摄方案）</span>
                  <span v-else-if="directorKeyShots.length"><b>{{ directorKeyShots.length }}</b> 个关键镜头</span>
                  <span v-if="totalSeconds"><b>{{ totalSeconds }}</b> 秒</span>
                </div>
                <details v-if="intentArc || intentEnd || structureRows.length" class="dp-hero-more">
                  <summary>情绪走向、集尾钩子与本集结构</summary>
                  <p v-if="intentArc"><b>情绪</b>{{ intentArc }}</p>
                  <p v-if="intentEnd"><b>集尾</b>{{ intentEnd }}</p>
                  <p v-for="row in structureRows" :key="row.label"><b>{{ row.label }}</b>{{ row.text }}</p>
                </details>
              </section>

              <p v-if="deliveryNotice" class="dp-note is-warn">{{ deliveryNotice }}</p>

              <!-- 2. 卡在哪：只在真有阻塞时出现，最多三条 -->
              <section v-if="blockingIssues.length || view.stale" class="dp-blockers">
                <strong>先处理这些</strong>
                <ul>
                  <li v-for="issue in topIssues" :key="`${issue.ruleId}-${issue.message}`">
                    <span class="tag">{{ issue.ruleId }}</span>
                    <span>{{ issue.message }}</span>
                  </li>
                  <li v-if="view.stale">
                    <span class="tag tag-warning">已过期</span>
                    <span>{{ t('storyboardV2.preview.directorStaleHint') }}</span>
                  </li>
                </ul>
                <p v-if="moreIssueCount" class="dp-note">另有 {{ moreIssueCount }} 条提示，见下方「技术核对」。</p>
                <!-- 过期时给一个当场就能点的入口；只写「已过期」用户不知道下一步做什么 -->
                <div v-if="view.stale" class="dp-blocker-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    :disabled="directorPreview.generating || rn || remoteReadonly || !workflowActionEnabled('generate')"
                    :title="workflowActionReason('generate')"
                    @click="generateDirectorPlan(true)"
                  >
                    <Loader2 v-if="directorPreview.generating" :size="12" class="animate-spin" />
                    {{ directorPreview.stage === 'production' ? '重新生成导演拍摄方案' : '重新生成导演剧本方案' }}
                  </button>
                  <span class="dp-note">重新生成后会按当前剧本与资产自动复核并采用。</span>
                </div>
              </section>

              <!-- 3. 拍摄方案：镜头板就是重点，直接放在最上面 -->
              <!-- 段级方案优先：它是分镜划分的唯一依据，keyShots 只是其中的重点镜头。 -->
              <section v-if="directorPreview.stage === 'production' && segmentPlans.length" class="dp-section">
                <h3 class="dp-section-title">按段拍摄方案<span class="dp-count">{{ segmentShotTotal }} 镜</span></h3>
                <p class="dp-note">分镜按这里的切换点划分：每个镜头对应一个大分镜，机位与站位原样继承。</p>
                <article v-for="segment in segmentPlans" :key="segment.segmentLabel" class="dp-segment">
                  <header>
                    <strong>{{ segment.segmentLabel }}</strong>
                    <span class="tag">{{ segment.shots.length }} 镜</span>
                    <span v-if="segment.space?.axisSide" class="tag">轴线 {{ segment.space.axisSide }}</span>
                  </header>
                  <ul v-if="segment.space?.positions?.length" class="dp-positions">
                    <li v-for="position in segment.space.positions" :key="position.name">
                      <b>{{ position.name }}</b>
                      <!-- 身份必须看得见：地标（摊位/载具）不是资产，不会绑参考图，
                           混在角色里看就分不清「糖葫芦车」到底会不会出现在画面里。 -->
                      <span class="dp-position-kind" :class="`is-${position.kind || 'unknown'}`">{{ kindLabel(position.kind) }}</span>
                      <span>{{ position.side }}</span>
                      <span v-if="position.depth" class="tag">{{ depthLabel(position.depth) }}</span>
                    </li>
                  </ul>
                  <ol class="dp-segment-shots">
                    <li v-for="shot in segment.shots" :key="shot.shotId">
                      <span class="dp-shot-id">{{ shot.shotId }}</span>
                      <span class="tag">{{ cameraLabel(shot.camera) }}</span>
                      <!-- 镜型与切换点类型：前者决定这一镜怎么覆盖（insert 不再被反推成反应镜），
                           后者决定这一刀成不成立（只换景别不算切换点）。 -->
                      <span class="dp-shot-function" :class="{ 'is-missing': !shot.shotFunction }">{{ functionLabel(shot.shotFunction) }}</span>
                      <span class="dp-shot-beats">{{ shot.beatIds?.length || 0 }} 拍</span>
                      <span class="dp-shot-cast" :class="{ 'is-empty': !shot.castOnScreen?.length }">{{ castLabel(shot.castOnScreen) }}</span>
                      <span class="dp-shot-props" :class="{ 'is-empty': !shot.propsOnScreen?.length, 'is-missing': !Array.isArray(shot.propsOnScreen) }">{{ propsLabel(shot.propsOnScreen) }}</span>
                      <span class="dp-shot-purpose">{{ shot.purpose }}</span>
                      <span class="dp-shot-cut">切：{{ shot.cutReason || cutTypeLabel(shot.cutType) }}</span>
                    </li>
                  </ol>
                </article>
              </section>
              <section v-else-if="directorPreview.stage === 'production' && directorKeyShots.length" class="dp-section">
                <DirectorShotBoard
                  :shots="directorKeyShots"
                  :scenes="directorScenes"
                  :aspect-ratio="dramaAspectRatio"
                  :sketch-urls="directorSketchUrls"
                  :character-models="directorCharacterModels"
                />
              </section>
              <!-- 还没有按剧本段的拍摄方案：必须说清楚，否则用户会把「9 个关键镜头」当成已经按段做过。 -->
              <section v-if="directorPreview.stage === 'production' && !segmentPlans.length" class="dp-section">
                <h3 class="dp-section-title">按段拍摄方案<span class="dp-count">未产出</span></h3>
                <p class="dp-note">
                  这一集还没有按剧本段的拍摄方案，分镜无法按段划分；下面的
                  {{ directorKeyShots.length }} 个关键镜头是系统基础版，只覆盖重点。
                </p>
                <div class="dp-segment-actions">
                  <button
                    class="btn btn-sm btn-primary"
                    :disabled="rn || remoteReadonly || segmentBusy || !generateSegmentPlans"
                    @click="runSegmentPlans()"
                  >
                    <Loader2 v-if="segmentBusy" :size="12" class="animate-spin" />
                    {{ segmentBusy ? '正在按剧本段生成…' : '按剧本段补齐拍摄方案' }}
                  </button>
                  <span v-if="segmentError" class="dp-note is-error">{{ segmentError }}</span>
                </div>
              </section>

              <!-- 4. 场次：每场三行，目标 → 转折 → 落点 -->
              <section v-if="directorScenes.length" class="dp-section">
                <h3 class="dp-section-title">场次<span class="dp-count">{{ directorScenes.length }}</span></h3>
                <div class="dp-scenes">
                  <article v-for="scene in directorScenes" :key="scene.sceneKey" class="dp-scene">
                    <header>
                      <strong>{{ scene.location || scene.sceneKey }}</strong>
                      <span class="tag">{{ scene.time || '—' }}</span>
                      <span class="dp-cast">{{ (scene.cast || []).join('、') || '—' }}</span>
                    </header>
                    <p v-if="scene.goal"><b>目标</b>{{ scene.goal }}</p>
                    <p v-if="scene.turn"><b>转折</b>{{ scene.turn }}</p>
                    <p v-if="scene.result"><b>落点</b>{{ scene.result }}</p>
                    <details v-if="scene.obstacle || scene.playMode || scene.beatIds?.length" class="dp-scene-more">
                      <summary>障碍、打法与节拍</summary>
                      <p v-if="scene.obstacle"><b>障碍</b>{{ scene.obstacle }}</p>
                      <p v-if="scene.playMode"><b>打法</b>{{ scene.playMode }}</p>
                      <p v-if="scene.beatIds?.length"><b>节拍</b>{{ scene.beatIds.join('、') }}</p>
                    </details>
                  </article>
                </div>
              </section>

              <!-- 5. 关键节拍：默认八条，其余折叠 -->
              <section v-if="keyBeats.length" class="dp-section">
                <h3 class="dp-section-title">关键节拍<span class="dp-count">{{ keyBeats.length }}</span></h3>
                <ol class="dp-beats">
                  <li v-for="beat in visibleBeats" :key="beat.beatId || beat.id">
                    <span class="mono">{{ beat.beatId || beat.id }}</span>
                    <span class="dp-beat-text">{{ beat.text || beat.summary || beat.description || '—' }}</span>
                    <span v-if="beat.changeType || beat.beatType" class="tag">{{ beat.changeType || beat.beatType }}</span>
                  </li>
                </ol>
                <details v-if="hiddenBeats.length" class="dp-scene-more">
                  <summary>展开其余 {{ hiddenBeats.length }} 个节拍</summary>
                  <ol class="dp-beats">
                    <li v-for="beat in hiddenBeats" :key="beat.beatId || beat.id">
                      <span class="mono">{{ beat.beatId || beat.id }}</span>
                      <span class="dp-beat-text">{{ beat.text || beat.summary || beat.description || '—' }}</span>
                    </li>
                  </ol>
                </details>
              </section>

              <!-- 6. 逐镜执行说明（D1 才有）：默认收起 -->
              <details v-if="directorPreview.stage === 'production' && scenePlans.length" class="dp-fold">
                <summary>逐镜执行说明（覆盖顺序 / 站位 / 表演 / 声音）</summary>
                <div class="dp-fold-body dp-segment-list">
                  <article v-for="plan in scenePlans" :key="plan.scene.sceneKey" class="dp-segment-card">
                    <header>
                      <strong>{{ plan.scene.location || plan.scene.sceneKey }}</strong>
                      <span class="tag">{{ [plan.scene.time].filter(Boolean).join(' · ') || '—' }}</span>
                    </header>
                    <div v-if="plan.coverageSteps.length" class="dp-coverage">
                      <b>覆盖顺序</b>
                      <span v-for="(step, stepIndex) in plan.coverageSteps" :key="stepIndex">{{ stepIndex ? ' → ' : '' }}{{ step.text }}</span>
                    </div>
                    <div v-for="shot in plan.shots" :key="shot.directorShotId" class="dp-segment-shot">
                      <strong class="mono">{{ shot.directorShotId }} ← {{ shot.sourceD0ShotId || '—' }}</strong>
                      <p>{{ shot.purpose }}</p>
                      <p><b>站位</b>{{ fieldText(shot.blocking) || '—' }}</p>
                      <p><b>表演</b>{{ fieldText(shot.performance) || '—' }}</p>
                      <p><b>声音/特效</b>{{ fieldText(shot.soundVfx) || '—' }}</p>
                    </div>
                  </article>
                </div>
              </details>

              <!-- 7. 技术核对：所有“给机器看”的东西收一处 -->
              <details class="dp-fold dp-tech">
                <summary>技术核对（勾稽 / 镜头映射 / 动作链 / 改写依据 / 门禁与版本）</summary>
                <div class="dp-fold-body">
                  <div class="dp-tech-grid">
                    <p><b>场次</b>{{ directorScenes.length }}</p>
                    <p><b>镜头</b>{{ directorKeyShots.length }}</p>
                    <p><b>勾稽状态</b>{{ continuityStates.length }}</p>
                    <p><b>动作链</b>{{ actionChains.length }}</p>
                  </div>

                  <div v-if="directorPreview.stage === 'production'" class="dp-tech-block">
                    <strong>镜头映射</strong>
                    <div class="director-mapping">
                      <span v-for="mapping in d1Mappings" :key="mapping.id" class="tag mono">{{ mapping.id }} ← {{ mapping.source || '—' }}</span>
                    </div>
                  </div>

                  <div v-if="blockingIssues.length || warningIssues.length" class="dp-tech-block">
                    <strong>门禁明细（{{ blockingIssues.length }} 错误 / {{ warningIssues.length }} 提示）</strong>
                    <p v-for="issue in blockingIssues" :key="`e-${issue.ruleId}-${issue.message}`">
                      <span class="tag tag-warning">{{ issue.ruleId }}</span>{{ issue.message }}（{{ issue.evidence }}）
                    </p>
                    <p v-for="issue in warningIssues" :key="`w-${issue.ruleId}-${issue.message}`">
                      <span class="tag">{{ issue.ruleId }}</span>{{ issue.message }} · {{ issue.action }}
                    </p>
                  </div>

                  <div v-if="derivations.length" class="dp-tech-block">
                    <strong>改写依据（{{ derivations.length }}）</strong>
                    <p v-for="(item, index) in derivations" :key="`deriv-${index}`">
                      <span class="tag">{{ item.kind || 'rewrite' }}</span>
                      {{ derivationSource(item) }} → {{ item.result }}；{{ item.reason }}
                      <span v-if="derivationTarget(item)">（{{ derivationTarget(item) }}）</span>
                    </p>
                  </div>

                  <div v-if="actionChains.length" class="dp-tech-block">
                    <strong>动作链（{{ actionChains.length }}）</strong>
                    <article v-for="(chain, index) in actionChains" :key="`action-${index}`" class="dp-action-chain">
                      <p>
                        <span class="tag">{{ chain.kind || 'action' }}</span>
                        {{ chain.actionId || `#${index + 1}` }}
                        · 阶段 {{ actionPhases(chain) || '—' }}
                        · 覆盖 {{ actionCoverage(chain) || '—' }}
                        <span v-if="actionScore(chain)">（{{ actionScore(chain) }}）</span>
                      </p>
                      <p v-for="(event, eventIndex) in actionEventRows(chain)" :key="`event-${index}-${eventIndex}`" class="dp-action-event">
                        <span class="tag">{{ event.phase || '事件' }}</span>
                        <strong>{{ event.description || '—' }}</strong>
                        <span v-if="event.participants">参与：{{ event.participants }}</span>
                        <span v-if="event.blocking">阻挡：{{ event.blocking }}</span>
                        <span v-if="event.props">道具：{{ event.props }}</span>
                        <span v-if="event.state">状态：{{ event.state }}</span>
                        <span v-if="event.cutPoint">切点：{{ event.cutPoint }}</span>
                      </p>
                      <p v-if="actionFactsText(chain)" class="dp-note">器材/边界/音效：{{ actionFactsText(chain) }}</p>
                    </article>
                  </div>

                  <div class="dp-tech-block" data-testid="director-continuity">
                    <strong>勾稽状态（{{ continuityStates.length }}）</strong>
                    <p v-if="continuityProblem" class="dp-note">{{ t(`storyboardV2.preview.directorContinuityProblem.${continuityProblem}`) }}</p>
                    <details v-for="(item, index) in continuityStates" :key="`continuity-${index}`" class="dp-continuity">
                      <summary>
                        <span class="tag">{{ item.shotRef || '—' }}</span>
                        {{ continuityChanges(item) ? `变化：${continuityChanges(item)}` : '前后一致' }}
                      </summary>
                      <div class="v2-continuity-row">
                        <span>{{ item.sceneKey || '—' }}</span>
                        <b>{{ t('storyboardV2.preview.directorContinuityEntry') }}</b>
                        <b>{{ t('storyboardV2.preview.directorContinuityExit') }}</b>
                      </div>
                      <div v-for="field in CONTINUITY_STATE_FIELDS" :key="field" class="v2-continuity-row">
                        <b>{{ t(`storyboardV2.preview.directorContinuityFields.${field}`) }}</b>
                        <span>{{ item.entry[field] || '—' }}</span>
                        <span>{{ item.exit[field] || '—' }}</span>
                      </div>
                      <p v-for="(change, changeIndex) in item.changes" :key="changeIndex" class="dp-note">
                        {{ change.eventRef || '—' }} · {{ change.reason || '—' }} · {{ change.resolution || '—' }}
                        <span v-if="changeSourceText(change)"> · 来源：{{ changeSourceText(change) }}</span>
                      </p>
                    </details>
                  </div>

                  <div v-if="directorPreview.versions.length" class="dp-tech-block">
                    <strong>历史版本</strong>
                    <p v-for="version in directorPreview.versions" :key="version.id">
                      <span class="tag mono">v{{ version.version }}</span>
                      <span class="tag" :class="{ 'tag-success': version.status === 'approved' }">{{ version.status }}</span>
                      <span v-if="version.stale" class="tag tag-warning">{{ t('storyboardV2.preview.directorStale') }}</span>
                    </p>
                  </div>

                  <div v-if="directorPreview.lastDiff.length" class="dp-tech-block">
                    <strong>{{ t('storyboardV2.preview.directorDiff') }}</strong>
                    <p v-for="(op, i) in directorPreview.lastDiff" :key="i">
                      <span class="tag">{{ op.op }}</span> {{ op.path }}
                    </p>
                  </div>

                  <p v-if="view.document?.lastChange?.reason" class="dp-note">
                    {{ t('storyboardV2.preview.directorLastChange') }}：{{ view.document.lastChange.reason }}
                  </p>
                </div>
              </details>

              <!-- 8. 分镜草图：默认收起 -->
              <details class="dp-fold dp-sketches">
                <summary>导演分镜草图（{{ sketchCards.length }}）</summary>
                <div class="dp-fold-body">
                  <div class="dp-sketch-bar">
                    <button class="btn btn-sm" :disabled="directorPreview.sketching || directorSketchBusy || remoteReadonly || !workflowActionEnabled('generate')" :title="workflowActionReason('generate')" @click="generateDirectorSketches">
                      <Loader2 v-if="directorPreview.sketching" :size="12" class="animate-spin" />
                      {{ sketchCards.length ? t('storyboardV2.preview.directorSketchRegenerate') : t('storyboardV2.preview.directorSketchGenerate') }}
                    </button>
                    <button class="btn btn-sm" :disabled="directorSketchBusy || remoteReadonly" @click="refreshDirectorSketches">
                      {{ t('storyboardV2.preview.directorSketchRefresh') }}
                    </button>
                    <select
                      v-model="singleSketchId"
                      class="input director-sketch-target"
                      :disabled="directorPreview.sketching || remoteReadonly"
                      :aria-label="t('storyboardV2.preview.directorSketchSelectShot')"
                    >
                      <option value="">{{ t('storyboardV2.preview.directorSketchSelectShot') }}</option>
                      <option v-for="shot in singleSketchOptions" :key="shot.directorShotId" :value="shot.directorShotId">
                        {{ shot.directorShotId }}{{ shot.purpose ? ` · ${shot.purpose}` : '' }}
                      </option>
                    </select>
                    <button class="btn btn-sm" :disabled="!singleSketchId || directorPreview.sketching || remoteReadonly || !workflowActionEnabled('generate')" :title="workflowActionReason('generate')" @click="generateSingleDirectorSketch">
                      {{ t('storyboardV2.preview.directorSketchGenerateSingle') }}
                    </button>
                  </div>
                  <p class="dp-note">{{ t('storyboardV2.preview.directorSketchPurpose') }} {{ t('storyboardV2.preview.directorSketchCost') }}</p>
                  <div v-if="sketchCards.length" class="v2-preview-shots">
                    <article v-for="sketch in sketchCards" :key="sketch.id" class="v2-shot-card">
                      <header class="v2-shot-head">
                        <strong>
                          <template v-if="sketch.shotNumber">{{ t('storyboardV2.preview.directorSketchShotLabel', { n: sketch.shotNumber }) }} · </template>
                          {{ sketch.director_shot_id }}
                        </strong>
                        <span class="tag">{{ sketch.status }}</span>
                      </header>
                      <img v-if="sketchSrc(sketch)" :src="sketchSrc(sketch)" alt="director sketch" class="director-sketch-image" />
                      <div v-if="sketch.error" class="dp-note">{{ sketch.error }}</div>
                      <button v-if="canRegenerateSketch(sketch)" class="btn btn-sm" :disabled="directorPreview.sketching || remoteReadonly || !workflowActionEnabled('generate')" :title="workflowActionReason('generate')" @click="regenerateDirectorSketch(sketch)">
                        {{ t('storyboardV2.preview.directorSketchRegenerateOne') }}
                      </button>
                    </article>
                  </div>
                  <p v-else class="dp-note">{{ t('storyboardV2.preview.directorSketchNone') }}</p>
                </div>
              </details>

              <!-- 9. 让导演改：需要时再打开 -->
              <details class="dp-fold dp-repair">
                <summary>让导演改这一版</summary>
                <div class="dp-fold-body">
                  <p class="dp-note">{{ t('storyboardV2.preview.directorRepairHint') }}</p>
                  <textarea
                    v-model="directorPreview.requirement"
                    class="input"
                    rows="3"
                    :placeholder="t('storyboardV2.preview.directorRepairPlaceholder')"
                  />
                  <button
                    type="button"
                    class="btn btn-sm"
                    :disabled="!directorPreview.requirement.trim() || directorPreview.repairing || remoteReadonly || !workflowActionEnabled('repair')"
                    :title="workflowActionReason('repair')"
                    @click="repairDirectorPlanUI"
                  >
                    <Loader2 v-if="directorPreview.repairing" :size="12" class="animate-spin" />
                    {{ t('storyboardV2.preview.directorRepair') }}
                  </button>
                  <p v-if="directorPreview.repairError" class="v2-preview-state is-error">{{ directorPreview.repairError }}</p>
                </div>
              </details>
            </template>
          </div>

          <footer class="dialog-foot">
            <button v-if="!embedded" class="btn" @click="$emit('update:open', false)">{{ t('storyboardV2.preview.close') }}</button>
            <button class="btn" :disabled="directorPreview.generating || rn || remoteReadonly || !workflowActionEnabled('generate')" :title="workflowActionReason('generate')" @click="generateDirectorPlan(Boolean(view))">
              <Loader2 v-if="directorPreview.generating" :size="12" class="animate-spin" />
              {{ view ? t('storyboardV2.preview.directorRegenerate') : t('storyboardV2.preview.directorGenerate') }}
            </button>
            <span class="dim ml-auto" role="status">岗位 AI 自动审核与返修；这里只展示结论，不改计划 JSON。</span>
          </footer>
        </div>
      </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useOverlayHistory } from '~/composables/useOverlayHistory'
import DirectorShotBoard from '~/components/DirectorShotBoard.vue'
import { parseCoverageText } from '~/utils/director-blocking-layout'
import { actionCoverageItems, actionCoverageSummary, actionEventSummary, actionEvents, chainFacts, changeSourceText } from '~/utils/director-plan-display'
import { CONTINUITY_STATE_FIELDS, normalizeDirectorContinuityStates } from '../../../../backend/src/services/director-plan-continuity.ts'

const { t } = useI18n()

const props = defineProps({
  open: { type: Boolean, default: false },
  embedded: { type: Boolean, default: false },
  directorPreview: { type: Object, required: true },
  directorPlan: { type: Object, default: null },
  directorGateBlocked: { type: Boolean, default: false },
  directorKeyShots: { type: Array, default: () => [] },
  directorScenes: { type: Array, default: () => [] },
  directorSketchUrls: { type: Object, default: () => ({}) },
  directorCharacterModels: { type: Object, default: () => ({}) },
  dramaAspectRatio: { type: String, default: '' },
  directorSketchBusy: { type: Boolean, default: false },
  workflowNode: { type: Object, default: null },
  workflowLoading: { type: Boolean, default: false },
  workflowError: { type: String, default: '' },
  rn: { type: Boolean, default: false },
  remoteReadonly: { type: Boolean, default: false },
  switchDirectorStage: { type: Function, required: true },
  generateDirectorPlan: { type: Function, required: true },
  generateDirectorSketches: { type: Function, required: true },
  refreshDirectorSketches: { type: Function, required: true },
  sketchSrc: { type: Function, required: true },
  repairDirectorPlanUI: { type: Function, required: true },
  seedLegacyDirectorDraft: { type: Function, required: true },
  deriveSceneBeats: { type: Function, default: null },
  sceneBeatsRepairing: { type: Boolean, default: false },
  /** 按剧本段补齐 D1 段级拍摄方案；由页面提供，未传时不显示按钮。 */
  generateSegmentPlans: { type: Function, default: null },
})

const emit = defineEmits(['update:open'])
const dialogEl = ref(null)
const directorGatePassed = computed(() => {
  const gate = props.directorPreview.view?.gate
  return Boolean(gate?.passed) && (gate?.errorCount || 0) === 0
})
const directorWorkflowNodeId = computed(() =>
  props.directorPreview.stage === 'production' ? 'd1' : 'd0')

function workflowAction(kind) {
  const actionId = `${directorWorkflowNodeId.value}.${kind}`
  return props.workflowNode?.actions?.find(item => item.id === actionId) || null
}

function workflowActionEnabled(kind) {
  if (props.workflowLoading || props.workflowError || !props.workflowNode) return false
  return Boolean(workflowAction(kind)?.enabled)
}

function workflowActionReason(kind) {
  if (props.workflowLoading) return t('episode.workflowState.loading')
  if (props.workflowError) return props.workflowError
  return workflowAction(kind)?.reason || ''
}

const directorHistory = useOverlayHistory(() => emit('update:open', false))

watch(() => props.open, async (open) => {
  if (props.embedded) return
  if (open) {
    directorHistory.open()
    await nextTick()
    dialogEl.value?.focus()
  } else {
    directorHistory.close()
  }
})

watch(() => props.directorPreview.view?.id, async () => {
  if (!props.open || props.embedded) return
  await nextTick()
  if (!dialogEl.value?.contains(document.activeElement)) dialogEl.value?.focus({ preventScroll: true })
})

watch(() => props.directorPreview.generating, async (generating, previous) => {
  if (!previous || generating || !props.open || props.embedded) return
  await nextTick()
  if (!dialogEl.value?.contains(document.activeElement)) dialogEl.value?.focus({ preventScroll: true })
})

function dialogFocusables() {
  const root = dialogEl.value
  if (!root) return []
  return Array.from(root.querySelectorAll('button, a[href], input, select, textarea, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])'))
    .filter(element => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true' && element.offsetParent !== null)
}

function onDialogKeydown(event) {
  if (event.key !== 'Tab') return
  const focusables = dialogFocusables()
  if (!focusables.length) {
    event.preventDefault()
    dialogEl.value?.focus()
    return
  }
  const first = focusables[0]
  const last = focusables[focusables.length - 1]
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogEl.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogEl.value)) {
    event.preventDefault()
    first.focus()
  }
}

const blockingIssues = computed(() => (props.directorPreview.view?.issues || []).filter(issue => issue.severity === 'error'))
const warningIssues = computed(() => (props.directorPreview.view?.issues || []).filter(issue => issue.severity !== 'error'))

const view = computed(() => props.directorPreview.view || null)
/** 上一次自动生成的失败原因（后端写入 workflow-state 的 d1.summary.lastError）。 */
const lastGenerateError = computed(() => {
  if (props.directorPreview.stage !== 'production') return ''
  return String(props.workflowNode?.summary?.lastError || '')
})
/**
 * 兜底交付说明：AI 未交付时后端按 D0 生成基础版，这里如实说明来源和改进建议。
 *
 * 有段级方案时不显示「只有 N 个关键镜头」那句：那说的是旧口径的 keyShots，
 * 而段级方案已经给出真正的镜头序列——照原样显示会让用户以为 39 镜不存在。
 * 此时只保留「关键镜头这一层来自系统基础版」的事实。
 */
const deliveryNotice = computed(() => {
  if (props.directorPreview.stage !== 'production') return ''
  const summary = props.workflowNode?.summary
  const mode = String(summary?.deliveryMode || '')
  const note = String(summary?.deliveryNote || '')
  if (!note || mode === 'agent') return ''
  if (segmentPlans.value.length) {
    return `关键镜头这一层由系统按已批准的导演剧本方案生成；按段拍摄方案（${segmentShotTotal.value} 镜）已产出，分镜按它的切换点划分。`
  }
  return note
})

/**
 * 段级拍摄方案：D1 的现行交付物（docs/说明.md 3.2），分镜按它的切换点划分。
 * 旧口径的 keyShots 只是重点镜头——有段级方案时不能再拿它当「这集有几个镜头」。
 */
const segmentPlans = computed(() => {
  if (props.directorPreview.stage !== 'production') return []
  const raw = props.directorPlan?.segmentPlans
  return Array.isArray(raw) ? raw : []
})
const segmentShotTotal = computed(() =>
  segmentPlans.value.reduce((sum, segment) => sum + (segment?.shots?.length || 0), 0))

/**
 * 按剧本段补齐：服务端只补还没有方案的段，已有的不重跑。
 * 失败时把原因留在页面上（点名是哪一段），不只弹一下。
 */
const segmentBusy = ref(false)
const segmentError = ref('')
async function runSegmentPlans() {
  if (!props.generateSegmentPlans || segmentBusy.value) return
  segmentBusy.value = true
  segmentError.value = ''
  try {
    const result = await props.generateSegmentPlans()
    const failed = (result?.issues || []).filter(item => item.severity === 'error')
    if (failed.length) segmentError.value = failed.map(item => item.message).slice(0, 3).join('；')
  } catch (error) {
    segmentError.value = error?.message || String(error)
  } finally {
    segmentBusy.value = false
  }
}

const DEPTH_LABELS = { far: '画面最远端', mid: '画面中段', near: '画面近处' }
function depthLabel(depth) {
  return DEPTH_LABELS[depth] || depth || '纵深未写'
}
/**
 * 站位主体的身份。D1 契约要求每个主体都写 kind：
 * landmark（摊位/载具/地标）不是资产，既不进画内人物也不进道具，不会绑参考图。
 * 历史方案可能没写，这时如实显示「身份未写」，不替它猜成角色。
 */
const KIND_LABELS = { character: '角色', crowd: '群众', prop: '道具', landmark: '地标' }
function kindLabel(kind) {
  return KIND_LABELS[kind] || '身份未写'
}
function cameraLabel(camera) {
  if (!camera) return '机位未写'
  return [camera.shotSize, camera.angle, camera.movement].filter(Boolean).join(' / ') || '机位未写'
}
/**
 * 画内人物是 D1 的合同字段：导演必须写，画面没人就写空数组。
 * 「没写」与「没人」是两件事——没写要显式提示，因为分镜层只能按调度文本兜底。
 */
function castLabel(castOnScreen) {
  if (!Array.isArray(castOnScreen)) return '画内人物未写'
  return castOnScreen.length ? `画内：${castOnScreen.join('、')}` : '画内：无人'
}
/**
 * 画面内道具与画内人物同一套口径：只能写本集道具资产清单里的名字，没有就写空数组。
 * 落镜按它绑参考图——没写就只能退回节拍 prop，所以「未写」必须显式提示。
 */
function propsLabel(propsOnScreen) {
  if (!Array.isArray(propsOnScreen)) return '道具未写'
  return propsOnScreen.length ? `道具：${propsOnScreen.join('、')}` : '道具：无'
}
/**
 * 镜型是导演声明的覆盖方式，落镜原样继承（不再由景别反推）。
 * 没写时落镜只能按机位兜底，所以要显式提示——历史方案都没有这个字段。
 */
const FUNCTION_LABELS = {
  establishing: '建立', master: '主镜', two_shot: '双人', ots: '过肩',
  reverse: '反打', reaction: '反应', insert: '插入', narration: '旁白',
}
function functionLabel(shotFunction) {
  return FUNCTION_LABELS[shotFunction] || '镜型未写'
}
/**
 * 切换点类型：只有内容层面的变化才算切点。
 * 「换机位」「景别推近」不是切换理由——同主体同调度只换景别，本该是一个镜。
 */
const CUT_LABELS = {
  scene_change: '换场', subject_change: '换主体', insert_detail: '插入细节',
  time_jump: '时间跳跃', space_change: '空间变化', information_turn: '信息转折',
}
function cutTypeLabel(cutType) {
  return CUT_LABELS[cutType] || '切换点未写'
}
const stageTitle = computed(() => props.directorPreview.stage === 'preproduction'
  ? t('storyboardV2.preview.directorD0')
  : t('storyboardV2.preview.directorD1'))
const statusText = computed(() => view.value?.status === 'approved'
  ? t('storyboardV2.preview.directorApproved')
  : String(view.value?.status || ''))
const gateCounts = computed(() => {
  const gate = view.value?.gate
  if (!gate) return ''
  return [
    gate.errorCount ? `${gate.errorCount} 错误` : '',
    gate.warningCount ? `${gate.warningCount} 提示` : '',
  ].filter(Boolean).join(' · ')
})

/** D0 的 episodeIntent 是整段文本，D1 拆成 coreHook / emotionArc / episodeEndHook。 */
function intentField(name) {
  const value = props.directorPlan?.episodeIntent
  if (!value) return ''
  if (typeof value === 'string') return name === 'coreHook' ? value : ''
  return String(value[name] || '')
}
const intentCore = computed(() => intentField('coreHook'))
const intentArc = computed(() => intentField('emotionArc'))
const intentEnd = computed(() => intentField('episodeEndHook'))

const STRUCTURE_LABELS = { openingHook: '开场', development: '推进', turn: '转折', ending: '收尾', targetDuration: '时长', sceneBudget: '场次' }
const structureRows = computed(() => {
  const value = props.directorPlan?.episodeStructure
  if (!value) return []
  if (typeof value === 'string') return [{ label: '结构', text: value }]
  return Object.entries(STRUCTURE_LABELS)
    .map(([key, label]) => ({ label, text: String(value[key] || '').trim() }))
    .filter(row => row.text)
})

const totalSeconds = computed(() => {
  const sum = (props.directorKeyShots || [])
    .reduce((acc, shot) => acc + Number(shot?.durationSec ?? shot?.duration ?? 0), 0)
  return sum ? Math.round(sum * 10) / 10 : 0
})

/** 阻塞项最多露三条：只露真正的错误，提示类统一收进技术核对。 */
const topIssues = computed(() => blockingIssues.value.slice(0, 3))
const moreIssueCount = computed(() => Math.max(0, blockingIssues.value.length - 3))

const visibleBeats = computed(() => keyBeats.value.slice(0, 8))
const hiddenBeats = computed(() => keyBeats.value.slice(8))

const singleSketchId = ref('')
const singleSketchOptions = computed(() => (props.directorKeyShots || []).filter(shot => shot?.directorShotId))
const keyBeats = computed(() => (props.directorPlan?.keyBeats || []).filter(Boolean))
const derivations = computed(() => (Array.isArray(props.directorPlan?.derivations) ? props.directorPlan.derivations : []).filter(Boolean))
function derivationSource(item) {
  const refs = Array.isArray(item?.sourceRefs) ? item.sourceRefs : []
  return refs.map(ref => typeof ref === 'string'
    ? ref
    : [ref?.start, ref?.end, ref?.text].filter(value => value !== undefined && value !== null && value !== '').join(' → '))
    .filter(Boolean)
    .join('；') || '-'
}
function derivationTarget(item) {
  const target = item?.target || {}
  return [target.sceneKey, target.beatId, target.directorShotId].filter(Boolean).join(' / ')
}
const actionChains = computed(() => (Array.isArray(props.directorPlan?.actionChains) ? props.directorPlan.actionChains : []).filter(Boolean))
function actionPhases(chain) {
  return actionEvents(chain).map(event => event?.phase).filter(Boolean).join(' → ')
}
function actionCoverage(chain) {
  return actionCoverageItems(chain).map(item => item?.type).filter(Boolean).join('、')
}
function actionEventRows(chain) {
  return actionEvents(chain).map(actionEventSummary)
}
function actionCoverageRows(chain) {
  return actionCoverageItems(chain).map(actionCoverageSummary)
}
function actionFactsText(chain) {
  const facts = chainFacts(chain)
  return [facts.equipment, facts.boundary, facts.sfx, facts.vfx, facts.safety].filter(Boolean).join(' · ')
}
function actionScore(chain) {
  return [chain?.score, chain?.round].filter(Boolean).join(' / ')
}
const continuityStates = computed(() => {
  return normalizeDirectorContinuityStates(props.directorPlan?.continuityStates ?? props.directorPlan?.continuity?.shots)
})
const continuityProblem = computed(() => {
  const raw = props.directorPlan?.continuityStates ?? props.directorPlan?.continuity?.shots
  if (raw == null) return 'missing'
  if (!Array.isArray(raw) && !Array.isArray(raw?.shots) && !Array.isArray(raw?.states)) return 'invalid'
  if (!continuityStates.value.length) return 'empty'
  if (continuityStates.value.some(item => !item.shotRef || !item.entryProvided || !item.exitProvided)) return 'incomplete'
  return ''
})
function continuityChanges(item) {
  return (Array.isArray(item?.changes) ? item.changes : []).map(change => {
    const fields = (Array.isArray(change?.changedFields) ? change.changedFields : []).join('/')
    return `${fields}${change?.eventRef ? `@${change.eventRef}` : ''}${change?.resolution ? `(${change.resolution})` : ''}`
  }).filter(Boolean).join('；')
}
const d1Mappings = computed(() => (props.directorKeyShots || [])
  .filter(shot => shot?.directorShotId)
  .map(shot => ({ id: shot.directorShotId, source: shot.sourceD0ShotId || '' })))
function fieldText(value) {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    if (value.schemaVersion === 1 && Array.isArray(value.steps)) return value
    return [value.start, value.end, value.text].filter(Boolean).map(item => String(item).trim()).join(' → ')
  }
  return ''
}

const scenePlans = computed(() => (props.directorScenes || []).map((scene, index) => {
  const shots = (props.directorKeyShots || []).filter(shot => shot.sceneKey === scene.sceneKey)
  return {
    scene,
    index,
    coverageSteps: parseCoverageText(fieldText(scene.coverageMode)).steps,
    shots: shots.map(shot => ({
      ...shot,
      coverageSteps: parseCoverageText(fieldText(shot.coverage)).steps,
    })),
  }
}))
const needsSceneBeats = computed(() => props.directorPreview.stage === 'production'
  && (props.directorPreview.view?.issues || []).some(issue =>
    issue.ruleId === 'D1-SCENE' && /beatIds/i.test(issue.message)))
const autoSceneBeatViews = new Set()
watch(
  () => [
    props.directorPreview.view?.id,
    needsSceneBeats.value,
    workflowActionEnabled('repair'),
    props.sceneBeatsRepairing,
  ],
  async ([viewId, needsRepair, actionEnabled, repairing]) => {
    if (!viewId || !needsRepair || !actionEnabled || repairing || autoSceneBeatViews.has(viewId)) return
    autoSceneBeatViews.add(viewId)
    await nextTick()
    await props.deriveSceneBeats?.()
  },
  { immediate: true, flush: 'post' },
)
const sketchCards = computed(() => {
  const shots = props.directorKeyShots || []
  const order = new Map(shots.map((shot, index) => [shot.directorShotId, index]))
  const meta = new Map(shots.map((shot, index) => [shot.directorShotId, { number: index + 1, purpose: shot.purpose || '' }]))
  return [...(props.directorPreview.sketches || [])]
    .sort((a, b) => {
      const left = order.get(a.director_shot_id) ?? 999
      const right = order.get(b.director_shot_id) ?? 999
      return left - right || Number(b.id) - Number(a.id)
    })
    .map(sketch => ({
      ...sketch,
      shotNumber: meta.get(sketch.director_shot_id)?.number || 0,
      shotPurpose: meta.get(sketch.director_shot_id)?.purpose || '',
    }))
})
watch(
  () => singleSketchOptions.value.map(shot => shot.directorShotId).join('|'),
  () => {
    if (!singleSketchOptions.value.some(shot => shot.directorShotId === singleSketchId.value)) singleSketchId.value = ''
  },
)
function generateSingleDirectorSketch() {
  if (!singleSketchId.value) return
  props.generateDirectorSketches(singleSketchId.value)
}
function regenerateDirectorSketch(sketch) {
  if (!sketch?.director_shot_id) return
  props.generateDirectorSketches(sketch.director_shot_id)
}
function canRegenerateSketch(sketch) {
  return ['completed', 'failed', 'rejected'].includes(sketch?.status)
}
</script>


<style scoped>
.director-edit-form, .director-edit-form label { display: grid; gap: 8px; }
.director-edit-form { gap: 16px; margin-top: 12px; }
.director-approval-note { padding: 12px 20px; border-top: 1px solid var(--border); }
.director-approval-note label { display: grid; gap: 6px; font-size: 13px; }
.director-edit-form textarea, .director-approval-note textarea { width: 100%; box-sizing: border-box; }
/* 页内通用类在本组件内复制一份（子组件不继承父页 scope，样式保持渲染等价） */

.dialog-sub { margin: 4px 0 0; color: var(--text-2); font-size: 12px; line-height: 1.5; }
.director-page-shell {
  display: block;
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 18px;
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--accent) 4%, transparent), transparent 180px),
    var(--surface-soft);
}
.v2-preview-dialog.is-embedded {
  width: 100%;
  max-width: none;
  max-height: none;
  min-height: 0;
  height: auto;
  margin: 0 auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: var(--shadow-card);
  background: var(--surface);
}
.v2-preview-dialog.is-embedded .dialog-body { flex: none; overflow: visible; }
.v2-preview-dialog.is-embedded .dialog-foot {
  position: sticky;
  bottom: 0;
  z-index: 2;
  background: var(--surface);
}
.v2-preview-dialog { width: min(1000px, calc(100vw - 48px)); max-height: 88vh; display: flex; flex-direction: column; }
.v2-preview-body { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.v2-preview-state { display: flex; align-items: center; gap: 8px; padding: 28px 0; color: var(--text-2); font-size: 13px; }
.v2-preview-state.is-error { color: var(--danger, #dc2626); }
.v2-preview-summary { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.director-action-chains { align-items: stretch; flex-direction: column; }
.director-action-chain { display: flex; flex-direction: column; gap: 6px; width: 100%; padding: 8px 0; border-top: 1px dashed var(--border); }
.director-action-chain:first-of-type { padding-top: 0; border-top: 0; }
.director-action-event { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; margin: 0; color: var(--text-2); font-size: 11.5px; line-height: 1.5; }
.director-action-event strong { color: var(--text); font-weight: 600; }
.director-action-coverage { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; }
.director-action-coverage-item { display: inline-flex; flex-wrap: wrap; gap: 4px; align-items: baseline; color: var(--text-3); font-size: 11px; }
.v2-preview-kind-tabs { display: flex; gap: 6px; margin-left: auto; margin-right: 8px; }
.v2-preview-issues, .v2-preview-ok { border-radius: 8px; padding: 10px 12px; font-size: 12px; line-height: 1.6; }
.v2-preview-issues { border: 1px solid color-mix(in srgb, var(--danger, #dc2626) 35%, var(--border)); background: color-mix(in srgb, var(--danger, #dc2626) 7%, transparent); }
.v2-preview-issues p { margin: 5px 0 0; }
.v2-preview-ok { border: 1px solid color-mix(in srgb, #16a34a 30%, var(--border)); color: #15803d; background: color-mix(in srgb, #16a34a 7%, transparent); }
.v2-preview-scenes { display: flex; flex-direction: column; gap: 8px; }
.v2-preview-scenes h3 { margin: 0; font-size: 12px; }
.v2-preview-shots { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 10px; }
.v2-shot-card { display: flex; flex-direction: column; gap: 6px; padding: 10px 11px; border: 1px solid var(--border); border-radius: 9px; background: var(--surface-2); min-width: 0; }
/* 随组件迁出的导演预演样式（计划点7） */
.director-sketch-image { width: 100%; max-height: 260px; object-fit: contain; border-radius: 6px; background: #111; }
.director-sketch-target { width: min(300px, 100%); min-width: 0; }
.director-stage-guide { padding: 9px 12px; border: 1px solid var(--border); border-left: 3px solid var(--accent); border-radius: 8px; background: var(--surface-soft); }
.director-stage-guide strong { font-size: 12px; }
.director-stage-guide p { margin: 4px 0 0; color: var(--text-2); font-size: 11px; line-height: 1.5; }
.director-workflow-actions {
  display: grid;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
}
.director-workflow-action-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.director-workflow-detail {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.director-workflow-detail > summary {
  color: var(--text-2);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.director-workflow-detail p {
  margin: 0;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.5;
}
.director-workflow-detail textarea,
.director-plan-editor {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.5;
  resize: vertical;
}
.director-approval-note-inline {
  display: grid;
  gap: 5px;
  color: var(--text-2);
  font-size: 10px;
}
.director-ladder, .director-mapping { display: flex; flex-wrap: wrap; gap: 6px; }
.director-ladder .tag, .director-mapping .tag { background: var(--surface-2); }
.director-segment-plan { display: flex; flex-direction: column; gap: 10px; }
.director-segment-card { gap: 6px; }
.director-segment-shot { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px dashed var(--border); }
.director-segment-shot-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.director-coverage-steps { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; color: var(--text-2); font-size: 10px; line-height: 1.55; }
.director-coverage-steps b { min-width: 60px; color: var(--text-3); font-weight: 500; }
.director-coverage-steps span { padding: 2px 6px; border-radius: 999px; background: var(--surface-2); }
.director-segment-transition { margin: 4px 0 0; color: var(--text-3); font-size: 10px; line-height: 1.5; }
.v2-shot-head { display: flex; align-items: center; gap: 7px; }
.v2-shot-head .mono { margin-left: auto; color: var(--text-3); font-size: 11px; }
.v2-shot-meta, .v2-shot-scene { color: var(--text-3); font-size: 11.5px; line-height: 1.45; }
@media (hover: none) and (pointer: coarse) {
  .v2-preview-dialog .btn,
  .v2-preview-dialog .input,
  .v2-preview-dialog .director-sketch-target { min-height: 44px; min-width: 44px; }
}
@media (max-width: 640px) {
  .director-page-shell { padding: 10px; }
  .v2-preview-dialog.is-embedded { border-radius: 7px; }
  .v2-preview-dialog { width: calc(100vw - 20px); max-height: 92vh; }
  .v2-preview-shots { grid-template-columns: 1fr; }
}
.v2-continuity-detail { width: 100%; min-width: 0; font-size: 12px; }
.v2-continuity-detail summary { cursor: pointer; overflow-wrap: anywhere; }
.v2-continuity-row { display: grid; grid-template-columns: 1fr 1.5fr 1.5fr; gap: 8px; padding: 5px 0; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }

/* ——— 导演方案页：先给结论与镜头，技术细节全部折叠 ——— */
.dp-dialog .dialog-body { gap: 14px; }
.dp-head-main { min-width: 0; }
.dp-head-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 5px; }
.dp-body { display: flex; flex-direction: column; gap: 14px; min-height: 0; }

.dp-empty { display: grid; justify-items: start; gap: 8px; padding: 24px 4px; }
.dp-empty h3 { margin: 0; font-size: 15px; }
.dp-empty p { max-width: 620px; margin: 0; color: var(--text-2); font-size: 12px; line-height: 1.6; }

.dp-hero {
  display: grid;
  gap: 8px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--accent);
  border-radius: 8px;
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--accent) 5%, transparent), transparent 120px),
    var(--surface);
}
.dp-eyebrow { color: var(--accent); font-size: 10px; font-weight: 700; letter-spacing: .05em; }
.dp-hero-text {
  margin: 0;
  color: var(--text-1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.65;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dp-facts { display: flex; flex-wrap: wrap; gap: 6px; }
.dp-facts span {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--text-2);
  font-size: 10.5px;
  background: var(--surface-2);
}
.dp-facts b { margin-right: 3px; color: var(--text-1); font-size: 12px; }
.dp-hero-more > summary { width: fit-content; color: var(--text-3); cursor: pointer; font-size: 10.5px; font-weight: 700; }
.dp-hero-more p { display: grid; grid-template-columns: 46px minmax(0, 1fr); gap: 6px; margin: 6px 0 0; color: var(--text-2); font-size: 11.5px; line-height: 1.55; }
.dp-hero-more p b { color: var(--text-3); font-weight: 600; }

.dp-blockers {
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #d97706 38%, var(--border));
  border-radius: 8px;
  background: color-mix(in srgb, #f59e0b 6%, var(--surface));
  font-size: 11.5px;
}
.dp-blockers > strong { color: #a16207; font-size: 11px; }
.dp-blockers ul { display: grid; gap: 5px; margin: 0; padding: 0; list-style: none; }
.dp-blockers li { display: flex; gap: 6px; align-items: baseline; color: var(--text-2); line-height: 1.5; overflow-wrap: anywhere; }
.dp-blocker-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 2px; }
.dp-blocker-actions .dp-note { margin: 0; }

.dp-section { display: grid; gap: 8px; }
.dp-section-title { display: flex; align-items: center; gap: 7px; margin: 0; font-size: 12px; }
.dp-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--text-3);
  font-size: 10px;
  font-weight: 600;
}

.dp-scenes { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; }
.dp-scene {
  display: grid;
  gap: 6px;
  padding: 11px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  min-width: 0;
}
.dp-scene header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.dp-scene header strong { font-size: 12.5px; }
.dp-cast { margin-left: auto; color: var(--text-3); font-size: 10.5px; }
.dp-scene p { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 6px; margin: 0; color: var(--text-2); font-size: 11px; line-height: 1.55; }
.dp-scene p b { color: var(--text-3); font-weight: 600; }
.dp-scene-more > summary { width: fit-content; color: var(--text-3); cursor: pointer; font-size: 10px; font-weight: 700; }

.dp-beats { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.dp-beats li {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: baseline;
  padding: 6px 2px;
  border-bottom: 1px dashed var(--border);
  font-size: 11.5px;
  line-height: 1.5;
}
.dp-beats li:last-child { border-bottom: 0; }
.dp-beats .mono { color: var(--accent); font-size: 10.5px; font-weight: 700; }
.dp-beat-text { color: var(--text-1); overflow-wrap: anywhere; }

.dp-fold { border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
.dp-fold > summary {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 6px 12px;
  color: var(--text-2);
  cursor: pointer;
  font-size: 11.5px;
  font-weight: 700;
}
.dp-fold-body { display: grid; gap: 8px; padding: 0 12px 12px; }
.dp-tech-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.dp-tech-grid p { display: flex; gap: 6px; margin: 0; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; font-size: 10.5px; color: var(--text-2); }
.dp-tech-grid b { color: var(--text-3); font-weight: 600; }
.dp-tech-block { display: grid; gap: 4px; padding-top: 8px; border-top: 1px dashed var(--border); }
.dp-tech-block > strong { color: var(--text-2); font-size: 11px; }
.dp-tech-block p { display: flex; flex-wrap: wrap; gap: 5px; align-items: baseline; margin: 0; color: var(--text-2); font-size: 10.5px; line-height: 1.5; overflow-wrap: anywhere; }
.dp-action-chain { display: grid; gap: 4px; padding: 6px 0; border-bottom: 1px dashed var(--border); }
.dp-action-chain:last-child { border-bottom: 0; }
.dp-action-event { color: var(--text-3); }
.dp-action-event strong { color: var(--text-1); font-weight: 600; }
.dp-continuity { font-size: 11px; }
.dp-continuity > summary { cursor: pointer; color: var(--text-2); }
.dp-note { margin: 0; color: var(--text-3); font-size: 10.5px; line-height: 1.55; }
.dp-note.is-error { color: var(--error, #dc2626); }
.dp-segment { border: 1px solid var(--border); border-radius: 9px; padding: 9px 11px; margin-top: 8px; background: var(--surface); }
.dp-segment > header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; }
.dp-positions { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 10.5px; color: var(--text-3); }
.dp-positions li { display: inline-flex; align-items: center; gap: 4px; }
.dp-segment-shots { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.dp-segment-shots li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; font-size: 11px; line-height: 1.5; padding: 4px 6px; border-radius: 6px; background: var(--surface-2, transparent); }
.dp-shot-id { font-family: var(--font-mono, monospace); font-size: 10px; color: var(--text-3); }
.dp-shot-beats { color: var(--text-3); font-size: 10px; }
.dp-shot-cast { color: var(--text-2); font-size: 10px; }
.dp-shot-cast.is-empty { color: var(--text-3); }
.dp-shot-function { font-size: 10px; padding: 0 4px; border-radius: 4px; border: 1px solid var(--border); color: var(--text-2); }
.dp-shot-function.is-missing { color: var(--warning, #b45309); border-style: dashed; }
.dp-shot-props { color: var(--text-2); font-size: 10px; }
.dp-shot-props.is-empty { color: var(--text-3); }
/* 「未写」与「没有」是两件事：没写要显眼，否则用户以为这一镜本来就没道具。 */
.dp-shot-props.is-missing { color: var(--warning, #b45309); }
.dp-position-kind { font-size: 9.5px; padding: 0 4px; border-radius: 4px; border: 1px solid var(--border); color: var(--text-3); }
.dp-position-kind.is-landmark { border-style: dashed; }
.dp-position-kind.is-unknown { color: var(--warning, #b45309); border-color: color-mix(in srgb, var(--warning, #f59e0b) 40%, transparent); }
.dp-segment-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 8px; }
.dp-shot-purpose { flex: 1 1 180px; min-width: 0; color: var(--text-2); }
.dp-shot-cut { flex-basis: 100%; color: var(--text-3); font-size: 10px; }
.dp-note.is-warn { color: var(--warning, #b45309); background: color-mix(in srgb, var(--warning, #f59e0b) 8%, transparent); border: 1px solid color-mix(in srgb, var(--warning, #f59e0b) 28%, transparent); border-radius: 8px; padding: 8px 10px; }

.dp-segment-list { gap: 10px; }
.dp-segment-card { display: grid; gap: 5px; padding: 9px 10px; border: 1px solid var(--border); border-radius: 7px; background: var(--surface-2); }
.dp-segment-card header { display: flex; align-items: center; gap: 6px; }
.dp-segment-shot { display: grid; gap: 3px; padding-top: 7px; border-top: 1px dashed var(--border); }
.dp-segment-shot p { margin: 0; display: grid; grid-template-columns: 62px minmax(0, 1fr); gap: 6px; color: var(--text-2); font-size: 10.5px; line-height: 1.5; }
.dp-segment-shot p b { color: var(--text-3); font-weight: 600; }
.dp-coverage { display: flex; flex-wrap: wrap; gap: 4px; align-items: baseline; color: var(--text-2); font-size: 10px; }
.dp-coverage b { color: var(--text-3); font-weight: 600; }

.dp-sketch-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.dp-repair .dp-fold-body { gap: 6px; }
.dp-repair textarea { width: 100%; box-sizing: border-box; }

@media (max-width: 744px) {
  .dp-scenes { grid-template-columns: 1fr; }
  .dp-tech-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
