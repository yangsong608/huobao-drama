<template>
  <div class="settings-page" :class="{ 'is-dialog-open': settingsDialogOpen }">
    <div class="settings-layout">
      <aside class="settings-nav" ref="navRef">
        <div
          class="nav-group"
          role="tablist"
          :aria-orientation="isCompact ? 'horizontal' : 'vertical'"
          :aria-label="t('settings.groupBase')"
        >
          <div class="nav-group-label" aria-hidden="true">{{ t('settings.groupBase') }}</div>
          <button
            v-for="nt in baseTabs"
            :id="`settings-tab-${nt.id}`"
            :key="nt.id"
            type="button"
            role="tab"
            :aria-selected="tab === nt.id"
            :aria-controls="`settings-panel-${nt.id}`"
            :tabindex="tab === nt.id ? 0 : -1"
            :class="['nav-item', { active: tab === nt.id }]"
            @click="tab = nt.id"
            @keydown="onSettingsTabKeydown($event, nt.id)"
          >
            <component :is="nt.icon" :size="14" />
            {{ nt.label }}
          </button>
        </div>
      </aside>

      <div class="settings-content" :inert="remoteReadonly || null">
        <div v-if="remoteReadonly" class="settings-readonly-banner" role="status">
          <ShieldCheck :size="14" />
          <span>{{ t('remote.readonly.notice') }}</span>
        </div>

        <!-- ===== 通用（内容语言） ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-general" aria-labelledby="settings-tab-general" tabindex="0" :hidden="tab !== 'general'">
        <div v-if="tab === 'general'" class="settings-scroll">
          <div class="settings-head">
            <h2 class="settings-title">{{ t('settings.general.title') }}</h2>
            <p class="settings-desc">{{ t('settings.general.desc') }}</p>
          </div>
          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.general.contentLanguage') }}</span>
                <div class="svc-group-sub">{{ t('settings.general.contentLanguageSub') }}</div>
              </div>
            </div>
            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><Languages :size="15" /></div>
              <div class="config-main">
                <div class="config-line"><span class="config-name">{{ t('settings.general.languageLabel') }}</span></div>
                <div class="config-sub">{{ t('settings.general.languageNote') }}</div>
              </div>
              <div class="lang-picker">
                <button
                  v-for="l in contentLangOptions"
                  :key="l.value"
                  type="button"
                  :class="['lang-option', { on: contentLanguage === l.value }]"
                  @click="setContentLanguage(l.value)"
                >{{ l.label }}</button>
              </div>
            </div>
            <p class="config-empty">{{ t('settings.general.languageHint') }}</p>
          </section>

          <!-- 本地 H3 提示词翻译 -->
          <section v-if="!isGuest" class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.general.h3TranslationTitle') }}</span>
                <div class="svc-group-sub">{{ t('settings.general.h3TranslationSub') }}</div>
              </div>
              <span v-if="h3TranslationSaving" class="tag tag-accent ml-auto">{{ t('settings.breakdown.saving') }}</span>
            </div>
            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><Languages :size="15" /></div>
              <div class="config-main">
                <div class="config-line"><span class="config-name">{{ t('settings.general.h3TranslationLabel') }}</span></div>
                <div class="config-sub">{{ t('settings.general.h3TranslationNote') }}</div>
              </div>
              <label class="config-switch" :title="h3TranslationEnabled ? t('settings.general.h3TranslationOn') : t('settings.general.h3TranslationOff')">
                <input
                  type="checkbox"
                  class="sr-only"
                  :checked="h3TranslationEnabled"
                  :disabled="h3TranslationSaving"
                  @change="saveH3Translation($event.target.checked)"
                />
                <span class="switch" :class="{ on: h3TranslationEnabled }"></span>
              </label>
            </div>
            <p v-if="!h3TranslationEnabled" class="config-empty">{{ t('settings.general.h3TranslationWarning') }}</p>
          </section>

          <!-- 外观主题 -->
          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.general.appearance') }}</span>
                <div class="svc-group-sub">{{ t('settings.general.appearanceSub') }}</div>
              </div>
            </div>
            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><SunMoon :size="15" /></div>
              <div class="config-main">
                <div class="config-line"><span class="config-name">{{ t('settings.general.appearanceLabel') }}</span></div>
                <div class="config-sub">{{ t('settings.general.appearanceNote') }}</div>
              </div>
              <div class="lang-picker">
                <button
                  v-for="o in themeOptions"
                  :key="o.value"
                  type="button"
                  :class="['lang-option', { on: themeMode === o.value }]"
                  @click="setThemeMode(o.value)"
                >{{ o.label }}</button>
              </div>
            </div>
          </section>

          <!-- 媒体工具（FFmpeg）：仅主机可见 -->
          <section v-if="!isGuest" class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.general.mediaTitle') }}</span>
                <div class="svc-group-sub">{{ t('settings.general.mediaSub') }}</div>
              </div>
              <button v-if="desktopBridge" class="btn btn-sm ml-auto" :disabled="mediaSaving" @click="pickFfmpegDir">
                <HardDrive :size="13" /> {{ t('settings.general.mediaChoose') }}
              </button>
            </div>
            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><HardDrive :size="15" /></div>
              <div class="config-main">
                <div class="config-line"><span class="config-name">{{ t('settings.general.ffmpegDir') }}</span></div>
                <div class="config-sub">{{ t('settings.general.ffmpegDirNote') }}</div>
              </div>
              <div class="media-dir-actions">
                <input
                  v-model="mediaFfmpegDir"
                  class="input mono media-dir-input"
                  type="text"
                  spellcheck="false"
                  :placeholder="t('settings.general.ffmpegDirPlaceholder')"
                />
                <button class="btn btn-primary btn-sm" :disabled="mediaSaving" @click="saveMediaSettings">
                  <Loader2 v-if="mediaSaving" :size="13" class="animate-spin" />
                  {{ t('settings.general.mediaSave') }}
                </button>
                <button class="btn btn-sm" :disabled="mediaSaving" @click="restoreMediaAuto">{{ t('settings.general.mediaAuto') }}</button>
              </div>
            </div>
            <template v-if="mediaStatus">
              <div class="config-row">
                <div class="provider-badge style-badge"><HardDrive :size="15" /></div>
                <div class="config-main">
                  <div class="config-line">
                    <span class="config-name mono">ffmpeg</span>
                    <span class="tag" :class="{ 'tag-accent': mediaStatus.ffmpeg.available }">{{ mediaStatus.ffmpeg.available ? t('settings.general.mediaAvailable') : t('settings.general.mediaUnavailableTag') }}</span>
                    <span class="tag">{{ t(MEDIA_SOURCE_LABELS[mediaStatus.ffmpeg.source] || 'settings.general.mediaSourceNone') }}</span>
                  </div>
                  <div class="config-sub mono truncate">{{ mediaStatus.ffmpeg.path || '—' }}</div>
                  <div v-if="mediaStatus.ffmpeg.version" class="config-sub mono truncate">{{ mediaStatus.ffmpeg.version }}</div>
                </div>
              </div>
              <div class="config-row">
                <div class="provider-badge style-badge"><HardDrive :size="15" /></div>
                <div class="config-main">
                  <div class="config-line">
                    <span class="config-name mono">ffprobe</span>
                    <span class="tag" :class="{ 'tag-accent': mediaStatus.ffprobe.available }">{{ mediaStatus.ffprobe.available ? t('settings.general.mediaAvailable') : t('settings.general.mediaUnavailableTag') }}</span>
                    <span class="tag">{{ t(MEDIA_SOURCE_LABELS[mediaStatus.ffprobe.source] || 'settings.general.mediaSourceNone') }}</span>
                  </div>
                  <div class="config-sub mono truncate">{{ mediaStatus.ffprobe.path || '—' }}</div>
                  <div v-if="mediaStatus.ffprobe.version" class="config-sub mono truncate">{{ mediaStatus.ffprobe.version }}</div>
                </div>
              </div>
            </template>
            <p class="config-empty">{{ t('settings.general.ffmpegDirHint') }}</p>
          </section>
        </div>
        </div>

        <!-- ===== 跨端接力（仅主机） ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-remote" aria-labelledby="settings-tab-remote" tabindex="0" :hidden="tab !== 'remote'">
        <RemoteSection v-if="tab === 'remote'" ref="remoteSectionRef" />
        </div>

        <!-- ===== AI 服务配置 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-ai" aria-labelledby="settings-tab-ai" tabindex="0" :hidden="tab !== 'ai'">
        <!-- AI 服务面板已组件化（components/settings/AiServiceSettings.vue）：挂载即渲染，弹窗开关由页内持有，经 v-model 双向同步 -->
        <AiServiceSettings v-if="tab === 'ai'" v-model:dialog-open="cfgDialog" />
        </div>

                <!-- ===== 配音默认 ===== -->
        <!-- 配音设置面板已组件化（components/settings/DubbingPanel.vue）：挂载即自加载 -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-dubbing" aria-labelledby="settings-tab-dubbing" tabindex="0" :hidden="tab !== 'dubbing'">
        <DubbingPanel v-if="tab === 'dubbing'" ref="dubbingPanelRef" @navigate="tab = $event" />
        </div>

        <!-- ===== 小说生成 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-novel" aria-labelledby="settings-tab-novel" tabindex="0" :hidden="tab !== 'novel'">
        <div v-if="tab === 'novel'" class="settings-scroll">
          <div class="settings-head">
            <h2 class="settings-title">{{ t('settings.novel.title') }}</h2>
            <p class="settings-desc">{{ t('settings.novel.desc') }}</p>
          </div>

          <template v-if="novelSettings">
            <section class="card svc-group">
              <div class="svc-group-head">
                <div class="svc-group-heading">
                  <span class="svc-group-title">{{ t('settings.novel.textConfigTitle') }}</span>
                </div>
              </div>
              <div class="config-row">
                <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><BookOpen :size="15" /></div>
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t('settings.novel.textConfig') }}</span></div>
                  <div class="config-sub">{{ t('settings.novel.textConfigHint') }}</div>
                </div>
                <div class="novel-select">
                  <BaseSelect
                    :model-value="novelSettings.textConfigId || 0"
                    :options="novelTextCfgOptions"
                    :placeholder="t('settings.novel.followDefault')"
                    @update:model-value="saveNovel({ textConfigId: Number($event) || 0 })"
                  />
                </div>
              </div>
            </section>

            <section class="card svc-group">
              <div class="svc-group-head">
                <div class="svc-group-heading">
                  <span class="svc-group-title">{{ t('settings.novel.stageTitle') }}</span>
                  <div class="svc-group-sub">{{ t('settings.novel.stageHint') }}</div>
                </div>
              </div>
              <div v-for="stage in NOVEL_STAGE_KEYS" :key="stage" class="config-row novel-stage-row">
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t(`settings.novel.stage.${stage}`) }}</span></div>
                </div>
                <div class="novel-select">
                  <BaseSelect
                    :model-value="novelSettings.stageModels?.[stage] || 0"
                    :options="novelStageCfgOptions"
                    :placeholder="t('settings.novel.followDefault')"
                    @update:model-value="saveNovelStage(stage, $event)"
                  />
                </div>
              </div>
            </section>

            <section class="card svc-group">
              <div class="svc-group-head">
                <div class="svc-group-heading">
                  <span class="svc-group-title">{{ t('settings.novel.generationTitle') }}</span>
                </div>
              </div>

              <div class="config-row">
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t('settings.novel.temperature') }}</span></div>
                  <div class="config-sub">{{ t('settings.novel.temperatureHint') }}</div>
                </div>
                <input
                  class="dub-range"
                  type="range"
                  min="0"
                  max="2"
                  step="0.05"
                  :value="novelSettings.temperature"
                  :disabled="novelSaving"
                  @change="saveNovel({ temperature: Number($event.target.value) })"
                >
                <span class="dub-value mono">{{ Number(novelSettings.temperature).toFixed(2) }}</span>
              </div>

              <div class="config-row">
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t('settings.novel.autosave') }}</span></div>
                  <div class="config-sub">{{ t('settings.novel.autosaveHint') }}</div>
                </div>
                <input
                  class="dub-range"
                  type="range"
                  min="300"
                  max="10000"
                  step="100"
                  :value="novelSettings.autosaveMs"
                  :disabled="novelSaving"
                  @change="saveNovel({ autosaveMs: Number($event.target.value) })"
                >
                <span class="dub-value mono">{{ novelSettings.autosaveMs }}ms</span>
              </div>

              <div class="config-row">
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t('settings.novel.aspectRatio') }}</span></div>
                  <div class="config-sub">{{ t('settings.novel.aspectRatioHint') }}</div>
                </div>
                <div class="lang-picker">
                  <button
                    v-for="ratio in ['16:9', '9:16']"
                    :key="ratio"
                    type="button"
                    :class="['lang-option', { on: novelSettings.defaultAspectRatio === ratio }]"
                    @click="saveNovel({ defaultAspectRatio: ratio })"
                  >{{ ratio }}</button>
                </div>
              </div>

              <div class="config-row">
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t('settings.novel.importWords') }}</span></div>
                  <div class="config-sub">{{ t('settings.novel.importWordsHint') }}</div>
                </div>
                <input
                  class="input novel-number"
                  type="number"
                  min="600"
                  max="5000"
                  step="100"
                  :value="novelSettings.importTargetWords"
                  :placeholder="String(NOVEL_IMPORT_WORDS_DEFAULT)"
                  :disabled="novelSaving"
                  @change="saveNovelImportWords($event)"
                >
                <span class="dub-unit">{{ t('novels.detail.wordUnit') }}</span>
              </div>
            </section>

            <section class="card svc-group">
              <div class="svc-group-head">
                <div class="svc-group-heading">
                  <span class="svc-group-title">{{ t('settings.novel.writingStyleTitle') }}</span>
                  <div class="svc-group-sub">{{ t('settings.novel.writingStyleHint') }}</div>
                </div>
                <button class="btn btn-ghost btn-sm ml-auto" @click="addWritingStyle">
                  <Plus :size="13" /> {{ t('settings.novel.writingStyleAdd') }}
                </button>
              </div>

              <div class="config-row">
                <div class="config-main">
                  <div class="config-line"><span class="config-name">{{ t('settings.novel.writingStyleDefault') }}</span></div>
                  <div class="config-sub">{{ t('settings.novel.writingStyleDefaultHint') }}</div>
                </div>
                <div class="novel-select">
                  <BaseSelect
                    :model-value="novelSettings.defaultWritingStyleKey || ''"
                    :options="writingStyleSelectOptions"
                    :searchable="false"
                    @update:model-value="saveNovel({ defaultWritingStyleKey: $event })"
                  />
                </div>
              </div>

              <div v-for="(style, index) in novelSettings.writingStyles" :key="style.key" class="writing-style-row">
                <div class="writing-style-head">
                  <input
                    class="input writing-style-name"
                    :value="style.name"
                    maxlength="80"
                    :aria-label="t('settings.novel.writingStyleName')"
                    @change="updateWritingStyle(index, { name: $event.target.value })"
                  >
                  <span class="tag mono">{{ style.key }}</span>
                  <button class="btn btn-danger btn-icon btn-sm" :aria-label="t('common.delete')" @click="removeWritingStyle(index)">
                    <Trash2 :size="13" />
                  </button>
                </div>
                <textarea
                  class="textarea writing-style-prompt"
                  rows="3"
                  maxlength="2000"
                  :value="style.prompt"
                  :aria-label="t('settings.novel.writingStylePrompt')"
                  @change="updateWritingStyle(index, { prompt: $event.target.value })"
                />
              </div>
              <p v-if="!novelSettings.writingStyles?.length" class="config-empty">{{ t('settings.novel.writingStyleEmpty') }}</p>
            </section>
          </template>
          <p v-else class="config-empty">{{ t('common.loading') }}</p>
        </div>
        </div>

        <!-- ===== 风格预设 ===== -->
        <!-- 风格预设面板已组件化（components/settings/StylePresetsSection.vue）：挂载即自加载；
             预设编辑 / 参考图提炼两个弹窗开关由页内持有，经 v-model 双向同步 -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-styles" aria-labelledby="settings-tab-styles" tabindex="0" :hidden="tab !== 'styles'">
          <StylePresetsSection
            v-if="tab === 'styles'"
            ref="stylePresetsSectionRef"
            v-model:edit-open="styleDialog"
            v-model:ref-open="styleRefDialog"
          />
        </div>
        <!-- ===== 流程规则（AI 改写 / 资产提取 / 分镜拆分 / 视频提示词） ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-rules" aria-labelledby="settings-tab-rules" tabindex="0" :hidden="tab !== 'rules'">
        <div v-if="tab === 'rules'" class="settings-scroll">
          <div class="settings-head">
            <h2 class="settings-title">{{ t('settings.rules.title') }}</h2>
            <p class="settings-desc">{{ t('settings.rules.desc') }}</p>
          </div>

          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.rules.taskTitle') }}</span>
                <div class="svc-group-sub">{{ t('settings.rules.taskSub') }}</div>
              </div>
            </div>

            <div v-for="r in pipelineRules" :key="r.key" class="rule-item">
              <div class="rule-head">
                <span class="rule-name">{{ extendedRuleLabels[r.key] || t(`settings.rules.key.${ruleI18nKey(r.key)}`) }}</span>
                <span class="tag" :class="{ 'tag-success': !r.is_default }">{{ r.is_default ? t('common.default') : t('settings.common.custom') }}</span>
                <span v-if="RULE_PLACEHOLDERS[r.key]" class="rule-ph mono">{{ RULE_PLACEHOLDERS[r.key] }}</span>
                <button class="btn btn-ghost btn-sm ml-auto" :disabled="ruleSavingKey === r.key" @click="resetPipelineRuleItem(r)">
                  {{ t('settings.agents.reset') }}
                </button>
                <button class="btn btn-primary btn-sm" :disabled="ruleSavingKey === r.key" @click="savePipelineRuleItem(r)">
                  <Loader2 v-if="ruleSavingKey === r.key" :size="12" class="animate-spin" />
                  {{ t('common.save') }}
                </button>
              </div>
              <textarea
                v-model="r.rule"
                class="textarea rule-input"
                maxlength="12000"
                :rows="r.key === 'rewrite' ? 3 : (r.key.startsWith('extract') ? 5 : 10)"
              />
            </div>
            <p v-if="!pipelineRules.length" class="config-empty">{{ t('common.loading') }}</p>
          </section>

          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.rules.agentTitle') }}</span>
                <div class="svc-group-sub">{{ t('settings.rules.agentSub') }}</div>
              </div>
              <button class="btn btn-sm ml-auto" @click="tab = 'agents'">{{ t('settings.rules.agentOpen') }}</button>
            </div>
            <p class="config-empty">{{ t('settings.rules.agentHint') }}</p>
          </section>
        </div>
        </div>

        <!-- ===== 分镜拆分方案 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-breakdown" aria-labelledby="settings-tab-breakdown" tabindex="0" :hidden="tab !== 'breakdown'">
        <BreakdownPanel v-if="tab === 'breakdown'" />
        </div>

        <!-- ===== 分镜检验 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-pipeline" aria-labelledby="settings-tab-pipeline" tabindex="0" :hidden="tab !== 'pipeline'">
        <div v-if="tab === 'pipeline'" class="settings-scroll">
          <div class="settings-head">
            <h2 class="settings-title">{{ t('settings.pipeline.v3Title') }}</h2>
            <p class="settings-desc">{{ t('settings.pipeline.v3Desc') }}</p>
          </div>
          <section class="card svc-group">
            <ol class="v3-settings-flow">
              <li><strong>01</strong><span>{{ t('episode.v3.plan.title') }}</span></li>
              <li><strong>02</strong><span>{{ t('episode.v3.specialists.title') }}</span></li>
              <li><strong>03</strong><span>{{ t('episode.v3.sound.title') }}</span></li>
              <li><strong>04</strong><span>{{ t('episode.v3.review.title') }}</span></li>
              <li><strong>05</strong><span>{{ t('episode.v3.apply.title') }}</span></li>
            </ol>
            <p class="config-empty">{{ t('settings.pipeline.v3Readonly') }}</p>
          </section>
        </div>
        </div>

        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-queue" aria-labelledby="settings-tab-queue" tabindex="0" :hidden="tab !== 'queue'">
        <div v-if="tab === 'queue'" class="settings-scroll">
          <div class="settings-head">
            <h2 class="settings-title">{{ t('settings.queue.title') }}</h2>
            <p class="settings-desc">{{ t('settings.queue.desc') }}</p>
          </div>
          <QueuePanel />
        </div>
        </div>

        <!-- ===== 存储位置 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-storage" aria-labelledby="settings-tab-storage" tabindex="0" :hidden="tab !== 'storage'">
        <StorageAboutSection v-if="tab === 'storage'" section="storage" :storage-info="storageInfo" :migrating="migrating" @pick="pickTarget" />
        </div>

        <!-- ===== MCP 服务 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-mcp" aria-labelledby="settings-tab-mcp" tabindex="0" :hidden="tab !== 'mcp'">
        <div v-if="tab === 'mcp'" class="settings-scroll">
          <div class="settings-head">
            <h2 class="settings-title">{{ t('settings.mcp.title') }}</h2>
            <p class="settings-desc">{{ t('settings.mcp.desc') }}</p>
          </div>

          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.mcp.service') }}</span>
                <div class="svc-group-sub">
                  {{ mcpStatus.running ? t('settings.mcp.running', { port: mcpStatus.port }) : t('settings.mcp.stopped') }}
                </div>
              </div>
              <label class="config-switch ml-auto">
                <input type="checkbox" class="sr-only" :checked="mcpStatus.enabled" :disabled="mcpBusy" @change="toggleMcp">
                <span class="switch" :class="{ on: mcpStatus.enabled }"></span>
              </label>
            </div>

            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><Plug :size="15" /></div>
              <div class="config-main">
                <div class="config-line">
                  <span class="config-name">{{ t('settings.mcp.endpoint') }}</span>
                  <span class="tag mono">{{ mcpStatus.running ? t('settings.mcp.on') : t('settings.mcp.off') }}</span>
                </div>
                <div class="config-sub mono truncate">{{ mcpStatus.url }}</div>
              </div>
              <input
                v-model.number="mcpPort"
                class="input mcp-port-input"
                type="number"
                min="1024"
                max="65535"
                :disabled="mcpBusy"
                @change="saveMcpPort"
              >
            </div>

            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><KeyRound :size="15" /></div>
              <div class="config-main">
                <div class="config-line"><span class="config-name">{{ t('settings.mcp.token') }}</span></div>
                <div class="config-sub mono truncate">{{ mcpStatus.token || t('settings.mcp.noToken') }}</div>
                <div class="config-sub">{{ t('settings.mcp.tokenHint') }}</div>
              </div>
              <button class="btn btn-sm" :disabled="mcpBusy || !mcpStatus.token" @click="copyMcpToken"><Copy :size="12" /> {{ t('settings.mcp.copy') }}</button>
              <button class="btn btn-sm" :disabled="mcpBusy" @click="rotateMcpToken">{{ t('settings.mcp.regenerate') }}</button>
            </div>

            <p v-if="mcpStatus.error" class="config-empty mcp-error">{{ t('settings.mcp.error', { msg: mcpStatus.error }) }}</p>
            <p v-else class="config-empty">{{ t('settings.mcp.hint') }}</p>
          </section>

          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.dsh.title') }}</span>
                <div class="svc-group-sub">
                  {{ dshBridgeStatus.enabled ? t('settings.dsh.enabled') : t('settings.dsh.disabled') }}
                </div>
              </div>
              <label class="config-switch ml-auto">
                <input type="checkbox" class="sr-only" :checked="dshBridgeStatus.enabled" :disabled="dshBridgeBusy" @change="toggleDshBridge">
                <span class="switch" :class="{ on: dshBridgeStatus.enabled }"></span>
              </label>
            </div>
            <p class="config-empty">{{ t('settings.dsh.desc') }}</p>
            <div class="config-row">
              <div class="provider-badge" style="background:var(--accent-bg);color:var(--accent)"><Plug :size="15" /></div>
              <div class="config-main">
                <div class="config-line">
                  <span class="config-name">{{ t('settings.dsh.endpoint') }}</span>
                  <span class="tag mono">{{ dshBridgeStatus.descriptorPresent ? t('settings.dsh.connected') : t('settings.dsh.notFound') }}</span>
                </div>
                <div class="config-sub mono truncate">{{ dshBridgeStatus.bridgeBaseUrl || t('settings.dsh.noEndpoint') }}</div>
                <div class="config-sub">{{ t('settings.dsh.version', { plugin: dshBridgeStatus.pluginVersion || '-', dsh: dshBridgeStatus.dshVersion || '-' }) }}</div>
              </div>
            </div>
            <p v-if="dshBridgeStatus.error" class="config-empty mcp-error">{{ t('settings.dsh.error', { msg: dshBridgeStatus.error }) }}</p>
            <p v-else class="config-empty">{{ t('settings.dsh.hint') }}</p>
          </section>

          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.mcp.clientConfig') }}</span>
                <div class="svc-group-sub">{{ t('settings.mcp.clientConfigSub', { n: mcpStatus.tool_count || 0 }) }}</div>
              </div>
              <button class="btn btn-sm ml-auto" :disabled="!mcpStatus.token" @click="copyMcpConfig"><Copy :size="12" /> {{ t('settings.mcp.copyConfig') }}</button>
            </div>
            <pre class="mcp-snippet">{{ mcpConfigText }}</pre>
            <p class="config-empty">{{ t('settings.mcp.security') }}</p>
          </section>

          <section class="card svc-group">
            <div class="svc-group-head">
              <div class="svc-group-heading">
                <span class="svc-group-title">{{ t('settings.mcp.toolsTitle') }}</span>
              </div>
            </div>
            <div class="settings-table-scroll">
            <div class="storage-breakdown">
              <span v-for="name in (mcpStatus.tools || [])" :key="name" class="tag mono">{{ name }}</span>
            </div>
            </div>
          </section>
        </div>
        </div>

        <!-- ===== 关于更新 ===== -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-about" aria-labelledby="settings-tab-about" tabindex="0" :hidden="tab !== 'about'">
        <StorageAboutSection v-if="tab === 'about'" ref="aboutSectionRef" section="about" />
        </div>

        <!-- ===== Agent 配置（左侧 tab 切换，Prompt 与 Skills 整合在同一 Agent 下） ===== -->
        <!-- Agent/Skills/知识库面板已组件化（components/settings/AgentsPanel.vue）：挂载即自加载 -->
        <div class="settings-tabpanel" role="tabpanel" id="settings-panel-agents" aria-labelledby="settings-tab-agents" tabindex="0" :hidden="tab !== 'agents'">
        <AgentsPanel
          v-if="tab === 'agents'"
          ref="agentsPanelRef"
          :agent="selectedAgent"
          :load-gate="remoteRole.ready && !isGuest"
          v-model:add-skill-open="addSkillDialog"
          v-model:knowledge-open="knowledgeDialog"
          @select="selectAgent"
        />
        </div>
      </div>
      </div>

    <!-- 迁移确认（自建 dialog：ConfirmDialog 的删除语义/Enter 快捷键不合此处） -->
    <div v-if="migrateDialog" class="overlay" @click.self="!migrating && (migrateDialog = false)">
      <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="settings-migrate-title" @submit.prevent="startMigrate" @keydown="onSettingsDialogKeydown">
        <div class="dialog-head"><span class="dialog-title" id="settings-migrate-title">{{ t('settings.migrate.title') }}</span></div>
        <div class="dialog-body">
          <div class="field">
            <span class="field-label">{{ t('settings.migrate.newDir') }}</span>
            <div class="input mono" style="word-break: break-all">{{ migrateTarget }}</div>
          </div>
          <div class="field">
            <span class="field-label">{{ t('settings.migrate.dataToMove') }}</span>
            <div class="field-hint">
              {{ t('settings.migrate.sizeNote', { size: formatBytes(storageInfo?.usage?.total || 0) }) }}<template v-if="migrateTargetFree != null">{{ t('settings.migrate.freeNote', { size: formatBytes(migrateTargetFree) }) }}</template>
            </div>
          </div>
          <label class="field" style="display:flex; align-items:center; gap:8px; cursor:pointer">
            <input v-model="migrateFiles" type="checkbox" :disabled="migrating" />
            <span class="field-label" style="margin:0">{{ t('settings.migrate.moveFiles') }}</span>
          </label>
          <p v-if="!migrateFiles" class="field-hint migrate-warn">{{ t('settings.migrate.emptyWarn') }}</p>
          <p class="field-hint">{{ t('settings.migrate.note') }}</p>
        </div>
        <div class="dialog-foot">
          <button type="button" class="btn" :disabled="migrating" @click="migrateDialog = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary" :disabled="migrating">
            <Loader2 v-if="migrating" :size="12" class="animate-spin" />
            {{ t('settings.migrate.start') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { Plus, Trash2, Loader2, HardDrive, Languages, SunMoon, Plug, KeyRound, Copy, BookOpen, ShieldCheck } from 'lucide-vue-next'
import BaseSelect from '~/components/BaseSelect.vue'
import QueuePanel from '~/components/QueuePanel.vue'
import RemoteSection from '~/components/settings/RemoteSection.vue'
import BreakdownPanel from '~/components/settings/BreakdownPanel.vue'
import StorageAboutSection from '~/components/settings/StorageAboutSection.vue'
import AgentsPanel from '~/components/settings/AgentsPanel.vue'
import DubbingPanel from '~/components/settings/DubbingPanel.vue'
import StylePresetsSection from '~/components/settings/StylePresetsSection.vue'
import AiServiceSettings from '~/components/settings/AiServiceSettings.vue'
import { useAiConfigsStore } from '~/stores/aiConfigs'
import { useSettingsTabs } from '~/composables/useSettingsTabs'
import { useDialogA11y } from '~/composables/useDialogA11y'
import { toast } from 'vue-sonner'
import { toastError } from '~/composables/useToast'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { storageAPI, settingsAPI, mcpAPI, dshBridgeAPI, pipelineRuleAPI } from '~/composables/useApi'
import { useRemoteRole } from '~/composables/useRemoteGuest'
import { useDesktopBridge } from '~/composables/useDesktopBridge'
import { useMigrateState } from '~/composables/useMigrateState'
import { useTheme } from '~/composables/useTheme'
import { useVisibilityPolling } from '~/composables/useVisibilityPolling'
import { startTour, autoTour } from '~/composables/useTour'
import { confirmUnifiedLanguage } from '~/composables/useUnifiedLanguage'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()

const remoteRole = useRemoteRole()
const isGuest = computed(() => remoteRole.role === 'guest')
const remoteReadonly = computed(() => remoteRole.role === 'guest' && remoteRole.readonly)
const { tab, baseTabs, isCompact, navRef, onSettingsTabKeydown } = useSettingsTabs()

// 手机接力面板已组件化（components/settings/RemoteSection.vue）：挂载即自加载，
// 这里保留委托桩以维持「进入页签即加载」的入口 watch 语义
function loadRemoteTab() { void remoteSectionRef.value?.loadRemoteTab() }
const remoteSectionRef = ref(null)

// ===== MCP 服务 =====
const mcpStatus = ref({ enabled: false, running: false, port: 5780, url: '', token: '', tool_count: 0, tools: [], error: null })
const mcpPort = ref(5780)
const mcpBusy = ref(false)

const mcpConfigText = computed(() => JSON.stringify({
  mcpServers: {
    'huobao-drama': {
      type: 'http',
      url: mcpStatus.value.url || 'http://127.0.0.1:5780/mcp',
      headers: { Authorization: `Bearer ${mcpStatus.value.token || '<token>'}` },
    },
  },
}, null, 2))

async function loadMcp() {
  try {
    const s = await mcpAPI.status()
    if (s) {
      mcpStatus.value = s
      mcpPort.value = s.port || 5780
    }
  } catch (e) {
    toastError(e)
  }
}

async function applyMcp(patch) {
  mcpBusy.value = true
  try {
    const s = await mcpAPI.update(patch)
    if (s) {
      mcpStatus.value = s
      mcpPort.value = s.port || 5780
    }
    toast.success(t('settings.mcp.saved'))
  } catch (e) {
    toastError(e)
    await loadMcp()
  } finally {
    mcpBusy.value = false
  }
}

function toggleMcp(event) {
  applyMcp({ enabled: Boolean(event?.target?.checked) })
}

function saveMcpPort() {
  const port = Number(mcpPort.value)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    toast.error(t('settings.mcp.badPort'))
    mcpPort.value = mcpStatus.value.port || 5780
    return
  }
  if (port === mcpStatus.value.port) return
  applyMcp({ port })
}

async function rotateMcpToken() {
  mcpBusy.value = true
  try {
    const s = await mcpAPI.rotateToken()
    if (s) mcpStatus.value = s
    toast.success(t('settings.mcp.regenerated'))
  } catch (e) {
    toastError(e)
  } finally {
    mcpBusy.value = false
  }
}

async function copyText(text, messageKey) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t(messageKey))
  } catch {
    toast.error(t('settings.mcp.copyFailed'))
  }
}

// ===== DSH 文本桥 =====
const dshBridgeStatus = ref({
  enabled: false,
  envEnabled: false,
  descriptorPresent: false,
  bridgeBaseUrl: '',
  pluginVersion: '',
  dshVersion: '',
  health: null,
  error: null,
})
const dshBridgeBusy = ref(false)

async function loadDshBridge() {
  try {
    const status = await dshBridgeAPI.status()
    if (status) dshBridgeStatus.value = { ...dshBridgeStatus.value, ...status }
  } catch (e) {
    toastError(e)
  }
}

async function applyDshBridge(enabled) {
  dshBridgeBusy.value = true
  try {
    const saved = await dshBridgeAPI.update(enabled)
    dshBridgeStatus.value = { ...dshBridgeStatus.value, enabled: Boolean(saved?.enabled) }
    toast.success(t('settings.dsh.saved'))
    await loadDshBridge()
  } catch (e) {
    toastError(e, { fallback: 'settings.dsh.saveFailed' })
    await loadDshBridge()
  } finally {
    dshBridgeBusy.value = false
  }
}

function toggleDshBridge(event) {
  applyDshBridge(Boolean(event?.target?.checked))
}

function copyMcpToken() {
  if (!mcpStatus.value.token) return
  copyText(mcpStatus.value.token, 'settings.mcp.copied')
}

function copyMcpConfig() {
  copyText(mcpConfigText.value, 'settings.mcp.copied')
}

// ===== AI Service Configs =====
// cfgs 已提升为 Pinia store（stores/aiConfigs.ts，冻结决策四）：AI/配音/小说/风格/video-swap
// 五域消费点统一读 store，保持单一数据源；AI 服务面板与 AI Config Dialog 已组件化
// （components/settings/AiServiceSettings.vue + VideoSwapSettingsForm.vue），读写随域迁入面板；
// 页内保留小说域的 cfgs 只读消费与 load-once 刷新入口（remote-settings-tab 守卫依赖 loadCfgs 调用点）
const aiConfigsStore = useAiConfigsStore()
const { cfgs } = storeToRefs(aiConfigsStore)
const { load: loadCfgs } = aiConfigsStore
// AI Config Dialog 开关由页内持有（访客返回层 closeSettingsDialogs 统一关闭），面板经 v-model 双向同步
const cfgDialog = ref(false)

// ===== Agent/Skill/知识库面板已组件化（components/settings/AgentsPanel.vue）：挂载即自加载，
// 这里保留委托桩与选中态，维持 loadHostSettingsOnce / 页签入口 watch 的既有加载语义
const agentsPanelRef = ref(null)
const selectedAgent = ref('script_rewriter')
const addSkillDialog = ref(false)
const knowledgeDialog = ref(false)
function selectAgent(type) { selectedAgent.value = type }
function loadAgents() { void agentsPanelRef.value?.loadAgents() }
function loadAllSkills() { void agentsPanelRef.value?.loadAllSkills() }
function loadKnowledge() { void agentsPanelRef.value?.loadKnowledge() }
function loadAgentPrompt(type) { void agentsPanelRef.value?.loadAgentPrompt(type) }
// ===== 通用：AI 内容语言（全局设置，与界面语言相互独立） =====
const contentLanguage = ref('zh')
const contentLangOptions = [
  { value: 'zh', label: '中文', shortLabel: '中文' },
  { value: 'en', label: 'English', shortLabel: 'EN' },
  { value: 'ja', label: '日本語', shortLabel: '日本語' },
  { value: 'ko', label: '한국어', shortLabel: '한국어' },
]
// Agent 编辑语言 = 全局内容语言的只读镜像（改语言请到「通用」页）
const editLang = computed(() => contentLanguage.value)
const contentLangLabel = computed(() =>
  contentLangOptions.find(l => l.value === contentLanguage.value)?.label || contentLanguage.value)
// 编辑语言经 provide 注入迁出的 Agent 面板（AgentsPanel）：只读跟随内容语言
provide('settingsEditLang', { editLang, contentLangLabel })
// ===== 通用：外观主题（localStorage 持久化，即时生效） =====
const { themeMode, setThemeMode } = useTheme()
const themeOptions = computed(() => [
  { value: 'light', label: t('settings.general.appearanceLight') },
  { value: 'dark', label: t('settings.general.appearanceDark') },
  { value: 'system', label: t('settings.general.appearanceSystem') },
])

async function loadContentLanguage() {
  try {
    const lang = (await settingsAPI.contentLanguage())?.language || 'zh'
    contentLanguage.value = lang
  } catch { /* 保持默认 */ }
}
async function setContentLanguage(lang) {
  if (contentLanguage.value === lang) return
  // UI 语言 = AI 内容语言：确认弹窗 → 统一切换 → 刷新（顶栏 LocaleSwitcher 同一入口）
  await confirmUnifiedLanguage(lang)
}
onMounted(loadContentLanguage)

// ===== 配音默认面板已组件化（components/settings/DubbingPanel.vue）：挂载即自加载，
// 这里保留委托桩以维持 onMounted（深链直达配音页签）的既有加载语义
const dubbingPanelRef = ref(null)
function loadDubbing() { void dubbingPanelRef.value?.loadDubbing() }

// ===== 小说生成设置（设置页「小说」） =====
const NOVEL_STAGE_KEYS = ['architecture', 'blueprint', 'chapter', 'finalize', 'enrich', 'compass']
const NOVEL_IMPORT_WORDS_DEFAULT = 1200
const novelSettings = ref(null)
const novelSaving = ref(false)
let novelPendingPatch = null

const novelTextCfgOptions = computed(() => {
  const list = cfgs.value.filter(c => c.service_type === 'text' && c.is_active)
  return [
    { label: t('settings.novel.followDefault'), value: 0 },
    ...list.map(c => ({ label: c.name || `#${c.id}`, value: c.id })),
  ]
})
const novelStageCfgOptions = computed(() =>
  cfgs.value
    .filter(c => c.service_type === 'text' && c.is_active)
    .map(c => ({ label: c.name || `#${c.id}`, value: c.id })),
)

async function loadNovel() {
  try {
    const res = await settingsAPI.novel()
    novelSettings.value = res.settings
  } catch (e) {
    toastError(e)
  }
}

watch(tab, (value) => {
  if (value === 'novel' && !novelSettings.value) loadNovel()
})

async function saveNovel(patch) {
  if (novelSaving.value) {
    novelPendingPatch = { ...(novelPendingPatch || {}), ...patch }
    return
  }
  novelSaving.value = true
  try {
    const res = await settingsAPI.saveNovel(patch)
    novelSettings.value = res.settings
    toast.success(t('settings.novel.saved'))
  } catch (e) {
    toastError(e)
    await loadNovel()
  } finally {
    novelSaving.value = false
    if (novelPendingPatch) {
      const next = novelPendingPatch
      novelPendingPatch = null
      void saveNovel(next)
    }
  }
}

function saveNovelStage(stage, value) {
  const id = Number(value) || 0
  if (!id) return
  saveNovel({ stageModels: { ...(novelSettings.value?.stageModels || {}), [stage]: id } })
}

function saveNovelImportWords(event) {
  const n = Number(event.target.value)
  if (!Number.isFinite(n)) return
  saveNovel({ importTargetWords: Math.max(600, Math.min(5000, Math.round(n))) })
}

const writingStyleSelectOptions = computed(() => [
  { label: t('settings.novel.writingStyleNone'), value: '' },
  ...((novelSettings.value?.writingStyles || []).map(style => ({ label: style.name, value: style.key }))),
])

function addWritingStyle() {
  const current = novelSettings.value?.writingStyles || []
  const key = `custom-${Date.now().toString(36)}`
  const next = [
    ...current,
    {
      key,
      name: t('settings.novel.writingStyleNewName'),
      prompt: t('settings.novel.writingStyleNewPrompt'),
    },
  ]
  saveNovel({ writingStyles: next })
}

function updateWritingStyle(index, patch) {
  const current = novelSettings.value?.writingStyles || []
  if (!current[index]) return
  // 空提示词的文风会被后端过滤，等用户重新填写后再保存
  if ('prompt' in patch && !String(patch.prompt || '').trim()) return
  const next = current.map((style, i) => (i === index ? { ...style, ...patch } : style))
  saveNovel({ writingStyles: next })
}

function removeWritingStyle(index) {
  const current = novelSettings.value?.writingStyles || []
  if (!current[index]) return
  saveNovel({ writingStyles: current.filter((_, i) => i !== index) })
}


// ===== 风格预设面板已组件化（components/settings/StylePresetsSection.vue）：挂载即自加载；
// 弹窗开关仍由页内持有（closeSettingsDialogs 访客返回层 / 弹窗互斥计算），经 v-model 双向同步
const stylePresetsSectionRef = ref(null)
const styleDialog = ref(false)
const styleRefDialog = ref(false)
// 保留 loadStylePresets 委托桩：onMounted 首位调用维持既有语义（remote-settings-tab 守卫）
function loadStylePresets() { void stylePresetsSectionRef.value?.loadStylePresets() }
// ===== 流程规则（AI 改写 / 资产提取 / 分镜拆分 / 视频提示词） =====
const pipelineRules = ref([])
const ruleSavingKey = ref('')
const RULE_PLACEHOLDERS = {
  storyboards: '{{videoModel}} {{characters}} {{scenes}} {{props}}',
  'video_prompts': '{{shotNumber}} {{storyboardId}} {{videoModel}}',
}
const extendedRuleLabels = { 'extract.animals': '提取动物 / 异兽', 'extract.items': '提取物品 / 载具', 'extract.systems': '提取系统 / 化身' }
function ruleI18nKey(key) {
  if (key === 'rewrite') return 'rewrite'
  if (key === 'storyboards') return 'storyboards'
  if (key === 'video_prompts') return 'videoPrompts'
  if (key === 'extract.characters') return 'extractCharacters'
  if (key === 'extract.scenes') return 'extractScenes'
  if (key === 'extract.props') return 'extractProps'
  return 'rewrite'
}
async function loadPipelineRules() {
  try {
    pipelineRules.value = await pipelineRuleAPI.list()
  } catch (e) { toastError(e) }
}
async function savePipelineRuleItem(rule) {
  if (ruleSavingKey.value) return
  ruleSavingKey.value = rule.key
  try {
    const res = await pipelineRuleAPI.save(rule.key, rule.rule)
    rule.rule = res?.rule ?? rule.rule
    rule.is_default = Boolean(res?.is_default)
    toast.success(t('common.saved'))
  } catch (e) { toastError(e) } finally { ruleSavingKey.value = '' }
}
async function resetPipelineRuleItem(rule) {
  try {
    const res = await pipelineRuleAPI.reset(rule.key)
    rule.rule = res?.rule ?? rule.rule
    rule.is_default = true
  } catch (e) { toastError(e) }
}

// 分镜拆分页只展示固定 V3 准则，不再懒加载旧方案或覆盖预设。

onMounted(() => {
  loadStylePresets()
  loadPipelineRules()
  if (tab.value === 'dubbing') loadDubbing()
  if (tab.value === 'novel') loadNovel()
})

// 主机级设置等角色明确后再加载；访客不发起这些请求
let hostSettingsLoaded = false
function loadHostSettingsOnce() {
  if (hostSettingsLoaded) return
  hostSettingsLoaded = true
  loadCfgs()
  loadAgents()
  loadAllSkills()
  loadKnowledge()
  loadAgentPrompt(selectedAgent.value)
  loadMcp()
  loadDshBridge()
  loadMediaSettings()
  loadH3Translation()
  if (tab.value === 'remote') void loadRemoteTab()
}

// ===== 应用内引导（设置页）：快捷配置 + 手动模板两步 =====
const SETTINGS_TOUR = [
  { element: '.quick-card', titleKey: 'tour.settings.quick.title', descKey: 'tour.settings.quick.desc', popoverSide: 'bottom' },
  { element: '.nav-item:has(.lucide-cpu), .nav-item:nth-of-type(1)', titleKey: 'tour.settings.nav.title', descKey: 'tour.settings.nav.desc', popoverSide: 'right' },
]
onMounted(() => setTimeout(() => autoTour('settings', SETTINGS_TOUR, t), 800))
function replaySettingsTour() { startTour('settings', SETTINGS_TOUR, t) }

// ===== 存储位置 =====
const desktopBridge = useDesktopBridge()
const { begin: beginMigrate, update: updateMigrate, end: endMigrate } = useMigrateState()

const storageInfo = ref(null)
const migrateDialog = ref(false)
const migrateTarget = ref('')
const migrateTargetFree = ref(null)
const migrateFiles = ref(true)
const migrating = ref(false)

// 存储占用 2s 轮询至新鲜（后端 stale-while-revalidate）；隐藏暂停、卸载必停
const usagePoll = useVisibilityPolling(async () => {
  try {
    storageInfo.value = await storageAPI.info()
    if (storageInfo.value?.usage && !storageInfo.value?.usageStale) usagePoll.stop()
  } catch { /* 轮询错误静默 */ }
}, 2000)

function stopUsagePoll() {
  usagePoll.stop()
}

async function loadStorage() {
  try {
    storageInfo.value = await storageAPI.info()
    // 占用为空或统计已过期时轮询至新鲜
    stopUsagePoll()
    if (storageInfo.value?.usageStale || !storageInfo.value?.usage) usagePoll.start()
  } catch (e) { toastError(e, { fallback: 'settings.storage.loadFailed' }) }
}

watch([() => remoteRole.ready, isGuest], ([ready]) => {
  if (!ready || isGuest.value) return
  loadHostSettingsOnce()
  if (tab.value === 'storage') loadStorage()
  if (tab.value === 'about') refreshUpdateState()
}, { immediate: true })

watch(tab, (active) => {
  if (active === 'dubbing') loadDubbing()
  if (active !== 'storage') stopUsagePoll()
  if (!remoteRole.ready) return
  if (active === 'storage' && !isGuest.value) loadStorage()
  if (active === 'general' && !isGuest.value) { loadMediaSettings(); loadH3Translation() }
  if (active === 'remote' && !isGuest.value) loadRemoteTab()
})

async function pickTarget() {
  if (!desktopBridge) return
  const res = await desktopBridge.pickDirectory()
  if (res.canceled) return
  if (!res.ok || !res.path) { toastError(res.error, { fallback: 'settings.migrate.pickFailed' }); return }
  migrateTarget.value = res.path
  migrateTargetFree.value = res.freeBytes ?? null
  migrateFiles.value = true
  migrateDialog.value = true
}

async function startMigrate() {
  if (!desktopBridge || !migrateTarget.value) return
  migrating.value = true
  beginMigrate()
  try {
    await desktopBridge.startMigration({ targetDir: migrateTarget.value, migrateFiles: migrateFiles.value })
    // 成功的完成提示与页面刷新由全局进度订阅（app.vue）处理
  } catch (e) {
    endMigrate()
    toastError(e, { fallback: 'settings.migrate.failed' })
  } finally {
    migrating.value = false
    migrateDialog.value = false
    stopUsagePoll()
  }
}

function formatBytes(n) {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${n} B`
}

// ===== 媒体工具（FFmpeg 目录） =====
const MEDIA_SOURCE_LABELS = {
  custom: 'settings.general.mediaSourceCustom',
  env: 'settings.general.mediaSourceEnv',
  static: 'settings.general.mediaSourceStatic',
  path: 'settings.general.mediaSourcePath',
  none: 'settings.general.mediaSourceNone',
}

const mediaFfmpegDir = ref('')
const mediaStatus = ref(null)
const mediaSaving = ref(false)
const h3TranslationEnabled = ref(true)
const h3TranslationSaving = ref(false)

async function loadH3Translation() {
  try {
    const res = await settingsAPI.h3Translation()
    h3TranslationEnabled.value = Boolean(res?.enabled)
  } catch (e) {
    toastError(e, { fallback: 'settings.general.h3TranslationLoadFailed' })
  }
}

async function saveH3Translation(enabled) {
  if (h3TranslationSaving.value) return
  h3TranslationSaving.value = true
  try {
    const res = await settingsAPI.saveH3Translation(Boolean(enabled))
    h3TranslationEnabled.value = Boolean(res?.enabled)
    toast.success(t('settings.general.h3TranslationSaved'))
  } catch (e) {
    toastError(e)
    await loadH3Translation()
  } finally {
    h3TranslationSaving.value = false
  }
}

function applyMediaPayload(payload) {
  mediaFfmpegDir.value = payload?.settings?.ffmpegDir || ''
  mediaStatus.value = payload?.status || null
}

async function loadMediaSettings() {
  try {
    applyMediaPayload(await settingsAPI.media())
  } catch (e) {
    toastError(e, { fallback: 'settings.general.mediaLoadFailed' })
  }
}

async function saveMediaSettings() {
  if (mediaSaving.value) return
  mediaSaving.value = true
  try {
    applyMediaPayload(await settingsAPI.saveMedia(mediaFfmpegDir.value.trim()))
    if (mediaStatus.value?.ffmpeg?.available && mediaStatus.value?.ffprobe?.available) {
      toast.success(t('settings.general.mediaSaved'))
    } else {
      toast.warning(t('settings.general.mediaUnavailable'))
    }
  } catch (e) {
    toastError(e, { fallback: 'settings.general.mediaSaveFailed' })
  } finally {
    mediaSaving.value = false
  }
}

async function restoreMediaAuto() {
  if (mediaSaving.value) return
  mediaFfmpegDir.value = ''
  await saveMediaSettings()
}

async function pickFfmpegDir() {
  if (!desktopBridge) return
  const res = await desktopBridge.pickDirectory()
  if (res.canceled) return
  if (!res.ok || !res.path) {
    toastError(res.error, { fallback: 'settings.general.mediaPickFailed' })
    return
  }
  mediaFfmpegDir.value = res.path
}

// 关于更新面板已组件化（components/settings/StorageAboutSection.vue）：
// 深链就绪后由下方就绪 watch 委托触发刷新；常规进入页签由组件挂载自加载
function refreshUpdateState() { void aboutSectionRef.value?.refreshUpdateState() }
const aboutSectionRef = ref(null)

watch(tab, (t) => {
  if (t === 'about' && remoteRole.ready && !isGuest.value) refreshUpdateState()
  if (t === 'rules') loadPipelineRules()
  // 进入 Agent 页总是按当前内容语言重载（幂等）：兜住「先切语言、后进 Agent」的时序
  if (t === 'agents' && remoteRole.ready && !isGuest.value) {
    loadAgentPrompt(selectedAgent.value)
    loadAllSkills()
    loadKnowledge()
  }
})

// ===== 平板：本地弹窗返回层/焦点陷阱（roving 键盘导航已随页签基建迁至 useSettingsTabs） =====
const settingsDialogOpen = computed(() => Boolean(
  cfgDialog.value || addSkillDialog.value || knowledgeDialog.value || styleDialog.value || styleRefDialog.value || migrateDialog.value,
))

function closeSettingsDialogs() {
  cfgDialog.value = false
  addSkillDialog.value = false
  knowledgeDialog.value = false
  styleDialog.value = false
  styleRefDialog.value = false
  // 迁移进行中不允许被返回键/关闭打断
  if (!migrating.value) migrateDialog.value = false
}

const { onSettingsDialogKeydown } = useDialogA11y({ settingsDialogOpen, closeSettingsDialogs })

// 弹窗键盘导航下发给迁出面板（AgentsPanel/StylePresetsSection/AiServiceSettings）：
// Tab 陷阱实现基于 event.currentTarget，跨组件传递安全
provide('settingsDialogKeydown', onSettingsDialogKeydown)

onBeforeUnmount(stopUsagePoll)
</script>

<style scoped>
/* ===== 流程规则 ===== */
.rule-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid var(--border);
}
.rule-item:first-of-type { border-top: none; }
.rule-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rule-name { font-size: 13px; font-weight: 600; color: var(--text-0); }
.rule-ph { font-size: 10.5px; color: var(--text-2); background: var(--overlay-track); padding: 1px 6px; border-radius: 5px; }
.rule-input { font-size: 12px; line-height: 1.6; }

/* ===== 风格参考图 ===== */
.style-ref-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.style-ref-item { position: relative; width: 84px; height: 84px; border-radius: var(--radius); overflow: hidden; border: 1px solid var(--border); }
.style-ref-item img { width: 100%; height: 100%; object-fit: cover; display: block; }
.style-ref-remove {
  position: absolute; top: 3px; right: 3px;
  display: flex; align-items: center; justify-content: center;
  width: 18px; height: 18px; border-radius: 50%;
  border: none; cursor: pointer;
  background: rgba(0, 0, 0, 0.55); color: #fff;
}
.style-ref-add {
  width: 84px; height: 84px;
  display: flex; align-items: center; justify-content: center;
  border: 1px dashed var(--border-strong); border-radius: var(--radius);
  background: var(--bg-input); color: var(--text-2); cursor: pointer;
}
.style-ref-add:hover { border-color: var(--accent); color: var(--accent); }

/* ===== MCP ===== */
.mcp-port-input {
  width: 96px;
  flex-shrink: 0;
  text-align: center;
}
.mcp-snippet {
  margin: 10px 0 0;
  padding: 12px 14px;
  border-radius: var(--border-radius-md, 8px);
  background: var(--surface-muted, rgba(127, 127, 127, 0.08));
  border: 1px solid var(--border-color, rgba(127, 127, 127, 0.18));
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--text-secondary);
}
.mcp-error { color: var(--danger, #e5484d); }

.settings-page { display: flex; flex-direction: column; height: 100%; background: var(--bg-base); }

.settings-layout { display: flex; flex: 1; min-height: 0; }

.settings-nav {
  width: 220px; flex-shrink: 0; padding: 16px 12px 16px; border-right: 1px solid var(--border);
  display: flex; flex-direction: column; gap: 14px;
}
.nav-group { display: flex; flex-direction: column; gap: 2px; }
.nav-group-label {
  font-size: 11px; font-weight: 650; color: var(--text-3);
  letter-spacing: 0.06em; padding: 8px 12px 4px;
}
.nav-item {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 12px; font-size: 13px; font-weight: 550;
  border: none; border-radius: var(--radius); background: transparent; color: var(--text-1);
  cursor: pointer; transition: all 0.16s var(--ease-out); text-align: left; width: 100%;
}
.nav-item:hover { background: var(--bg-hover); color: var(--text-0); }
.nav-item.active { background: var(--accent-bg); color: var(--accent-text); font-weight: 650; }
.nav-item:focus-visible { outline: none; box-shadow: 0 0 0 3.5px var(--button-focus); }

.settings-content { flex: 1; min-width: 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
/* 14 个常驻 tabpanel 只靠 hidden 切换可见性，不设 display 覆盖 */
.settings-tabpanel { height: 100%; min-height: 0; }
.settings-content > .settings-tabpanel { flex: 1 1 auto; height: auto; }
.settings-readonly-banner {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 8px;
  width: calc(100% - 56px); max-width: 1080px;
  margin: 12px auto 0; padding: 10px 12px;
  border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--warning-bg); color: var(--warning);
  font-size: 12.5px; line-height: 1.4;
}

.settings-scroll { height: 100%; overflow-y: auto; padding: 20px 28px 48px; animation: fadeUp 0.3s var(--ease-out); }
/* 各分组卡片之间的间距（通用页内容语言/外观等） */
.settings-scroll > .card + .card { margin-top: 14px; }
/* 宽屏下内容列限宽居中，两侧留出呼吸空间 */
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; }


/* ===== 内容语言选择器（通用 tab） ===== */
.lang-picker { display: flex; gap: 2px; padding: 3px; border-radius: var(--radius-pill); background: var(--overlay-track); }
.lang-option {
  min-height: 30px;
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-2);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
  white-space: nowrap;
}
.lang-option:hover { color: var(--text-0); }
.lang-option.on { background: var(--seg-active-bg); color: var(--text-0); box-shadow: 0 1px 4px rgba(0,0,0,0.1); }
.lang-option:focus-visible { outline: none; box-shadow: 0 0 0 3.5px var(--button-focus); }

/* ===== FFmpeg 目录（通用 tab） ===== */
.media-dir-actions { display: flex; align-items: center; gap: 8px; flex: 1 1 360px; min-width: 0; }
.media-dir-input { flex: 1; min-width: 0; }

.svc-group { overflow: hidden; }
.svc-group-head {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border);
}
.svc-group-heading { min-width: 0; }
.svc-group-title { font-size: 14px; font-weight: 700; color: var(--text-0); }
.svc-group-sub { font-size: 11.5px; color: var(--text-3); margin-top: 2px; }
.config-row { display: flex; align-items: center; gap: 12px; padding: 12px 20px; }
.config-row + .config-row { border-top: 1px solid var(--border); }
.provider-badge {
  width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: 14px; color: var(--on-accent);
  background: var(--accent);
  box-shadow: 0 1px 4px rgba(0,0,0,0.12);
}
.config-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.config-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.config-name { font-size: 13.5px; font-weight: 650; color: var(--text-0); }
.config-sub { font-size: 11.5px; color: var(--text-3); }
.config-empty { font-size: 12px; color: var(--text-3); padding: 14px 20px; }
.config-switch { display: inline-flex; flex-shrink: 0; cursor: pointer; }
.config-switch input:focus-visible + .switch { box-shadow: 0 0 0 3.5px var(--button-focus); }
.btn-icon.btn-sm { width: 30px; min-width: 30px; height: 30px; min-height: 30px; }

/* Agent */
.agent-card { overflow: hidden; }
.agent-type-badge {
  width: 36px; height: 36px; border-radius: 10px;
  background: var(--accent-bg); color: var(--accent-text);
  display: flex; align-items: center; justify-content: center;
  font-size: 16px; flex-shrink: 0;
}
.agent-card-body { padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 12px; }
/* tab 头在上，body 不再需要顶边框（头自带 border-bottom） */
.agent-card-foot { display: flex; align-items: center; gap: 8px; padding-top: 4px; }

/* Agent 右侧子 tab（System Prompt / Skills）：作为卡片头，与卡片同宽，不再单独悬浮 */
.agent-pane-tabs {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
}
.agent-pane-tabs-wrap .agent-pane-tabs { border-bottom: 1px solid var(--border); }
.agent-pane-tabs-wrap { padding: 0; margin-bottom: 14px; overflow: hidden; }
.agent-pane-tabs-nav {
  display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 3px;
  background: var(--bg-1); border: 1px solid var(--border); border-radius: 10px;
}
.agent-pane-tab {
  padding: 5px 18px; border: none; border-radius: 7px;
  background: transparent; color: var(--text-2);
  font: 600 12px var(--font-body); cursor: pointer;
  white-space: nowrap; text-align: center;
  transition: background 0.15s, color 0.15s;
}
.agent-pane-tab:hover { color: var(--text-0); }
.agent-pane-tab.active { background: var(--accent-bg); color: var(--accent-text); }

/* Agent 编辑语言跟随提示（卡片头右侧只读说明，切换请到「通用」页） */
.agent-lang-follow { font-size: 11px; }

/* 「跟随中文」回退提示 */
.agent-fallback-tag {
  margin-left: 6px;
  background: var(--bg-2); color: var(--text-3);
  font-size: 10px; font-weight: 500;
}

/* 编辑器尽量占满剩余视口高度，仍可手动拖拽 */
.agent-prompt-input { min-height: max(320px, calc(100vh - 340px)); resize: vertical; }
.skill-content-input { min-height: max(300px, calc(100vh - 420px)); resize: vertical; }

/* Skills 布局 */
.skills-layout { display: flex; height: 100%; overflow: hidden; }
.skills-agent-list {
  width: 210px; flex-shrink: 0; border-right: 1px solid var(--border);
  display: flex; flex-direction: column; gap: 4px;
  overflow-y: auto; padding: 20px 10px 16px;  /* 顶 padding 与右侧标题行起点对齐 */
}
.skills-agent-title {
  font-size: 11px; font-weight: 650; letter-spacing: 0.06em;
  color: var(--text-3); padding: 8px 10px 4px;
}
.skills-agent-item {
  display: flex; align-items: center; gap: 8px;
  padding: 7px 10px; font-size: 13px; font-weight: 550; cursor: pointer;
  border: none; border-radius: var(--radius); background: transparent; color: var(--text-1);
  transition: all 0.16s var(--ease-out); width: 100%; text-align: left;
}
.skills-agent-item:hover { background: var(--bg-hover); color: var(--text-0); }
.skills-agent-item.active { background: var(--accent-bg); color: var(--accent-text); font-weight: 650; }
.skills-agent-item:focus-visible { outline: none; box-shadow: 0 0 0 3.5px var(--button-focus); }
.skills-agent-item .agent-type-badge { width: 26px; height: 26px; border-radius: 8px; font-size: 13px; }
.skills-agent-label { flex: 1; min-width: 0; }
.skill-count-badge {
  font-size: 10px; font-weight: 700; font-family: var(--font-mono);
  background: var(--bg-active); color: var(--text-2);
  padding: 1px 6px; border-radius: 99px;
}
.skills-agent-item.active .skill-count-badge { background: var(--accent-bg); color: var(--accent-text); }
.skills-main { flex: 1; min-width: 0; }
.skills-head {
  display: flex;
  align-items: flex-start;   /* 以标题块顶部为基线，徽章/按钮对齐标题第一行 */
  gap: 12px;
}
.skills-head .settings-title { line-height: 26px; }
.skills-head .btn { margin-top: -2px; }  /* 视觉上与标题第一行居中（按钮比标题行高） */
.skills-head-badge { width: 32px; height: 32px; font-size: 16px; }
.skills-head-copy { min-width: 0; }
.skills-empty { padding: 48px 24px; text-align: center; }
.skills-empty-icon {
  width: 56px; height: 56px; border-radius: 16px; margin: 0 auto 12px;
  background: var(--accent-bg); color: var(--accent-text);
  display: flex; align-items: center; justify-content: center;
}
.skills-empty-title { font-size: 14px; font-weight: 650; color: var(--text-0); }
.skills-empty-desc { font-size: 12px; color: var(--text-3); margin-top: 4px; }

/* Skill */
.skill-list { display: flex; flex-direction: column; gap: 10px; }
.skill-card { overflow: hidden; }
.skill-card-head { display: flex; align-items: center; gap: 10px; padding: 12px 16px; cursor: pointer; transition: background 0.15s; }
.skill-card-head:hover { background: var(--bg-hover); }
.skill-card-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 10px; border-top: 1px solid var(--border); }
.skill-card-foot { display: flex; align-items: center; gap: 8px; }
.knowledge-toolbar { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; }
.knowledge-list { display: flex; flex-direction: column; gap: 10px; }
.knowledge-meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.knowledge-unassigned { margin-top: 18px; padding-top: 12px; border-top: 1px dashed var(--border); }
.knowledge-assign-row { display: flex; align-items: center; gap: 9px; padding: 8px 0; border-top: 1px solid var(--border); }
.knowledge-assign-row:first-of-type { border-top: 0; }
@media (max-width: 640px) {
  .knowledge-meta-grid { grid-template-columns: 1fr; }
}

/* Shared */
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 550; color: var(--text-1); }
.field-hint { font-size: 11px; color: var(--text-3); margin-top: 2px; }
.required { color: var(--error); }
.field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

/* Dialogs */
.skill-dialog { width: 440px; }
.skill-dialog-body { display: flex; flex-direction: column; gap: 12px; }

/* 存储位置 */
.storage-breakdown {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.v3-settings-flow {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.v3-settings-flow li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
}

.v3-settings-flow strong {
  color: var(--text-3);
  font: 700 11px/1 ui-monospace, monospace;
}

.v3-settings-flow span {
  font-size: 12.5px;
}
.migrate-warn {
  color: var(--error);
}
/* 配音默认 */
.dub-range { width: 150px; accent-color: var(--accent); }
.dub-select { width: 180px; flex: none; }
.novel-number { width: 110px; }
.novel-select { width: 210px; flex: none; }
.writing-style-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 0;
  border-top: 1px solid var(--border);
}
.writing-style-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.writing-style-name { width: 220px; flex: none; }
.writing-style-prompt { width: 100%; resize: vertical; font-size: 12px; line-height: 1.6; }
.novel-stage-row .config-name { white-space: nowrap; }
.dub-number { width: 90px; text-align: right; }
.dub-value { min-width: 48px; text-align: right; font-size: 12px; color: var(--text-2); }
.dub-unit { font-size: 11px; color: var(--text-3); }

@media (max-width: 1180px) {
  .settings-nav { width: 180px; }
  .settings-page.is-dialog-open .settings-scroll { overflow: hidden; }
}
@media (max-width: 900px) {
  .settings-layout { flex-direction: column; }
  .settings-nav {
    width: auto; flex-direction: row; align-items: center; gap: 6px;
    overflow-x: auto; -webkit-overflow-scrolling: touch;
    padding: 8px 10px calc(8px + var(--safe-bottom, 0px));
    border-right: none; border-bottom: 1px solid var(--border);
  }
  .nav-group { flex-direction: row; align-items: center; gap: 4px; }
  .nav-group-label { display: none; }
  .nav-item { width: auto; flex: 0 0 auto; min-height: var(--tap-min, 44px); white-space: nowrap; }
  .settings-content, .settings-tabpanel { min-height: 0; }
  .settings-scroll { padding: 16px; }
  .settings-readonly-banner { width: calc(100% - 32px); }
  .field-row, .cfg-setting-grid, .huobao-quick-row, .breakdown-layout { grid-template-columns: 1fr; }
  .config-row { flex-wrap: wrap; }
  .media-dir-actions { flex: 1 1 100%; }
  .skills-layout { flex-direction: column; overflow: hidden; height: 100%; }
  .skills-agent-list {
    flex: 0 0 auto;
    width: auto; flex-direction: row; overflow-x: auto;
    border-right: none; border-bottom: 1px solid var(--border); padding: 8px 10px;
  }
  .skills-main { flex: 1; min-height: 0; height: auto; }
  .settings-table-scroll { overflow-x: auto; overscroll-behavior-x: contain; -webkit-overflow-scrolling: touch; }
  .config-dialog, .skill-dialog {
    width: calc(100vw - 32px);
    max-height: calc(var(--app-vvh, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 24px);
  }
}

/* 粗指针：复合选择器的 scoped 特异性高于全局兜底，需在本页补足命中区 */
@media (hover: none) and (pointer: coarse) {
  .btn-icon.btn-sm { min-width: var(--tap-min); min-height: var(--tap-min); }
}
</style>
