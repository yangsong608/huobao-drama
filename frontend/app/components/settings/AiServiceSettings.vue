<template>
  <div class="settings-scroll">
    <div class="settings-head">
      <h2 class="settings-title">{{ t('settings.ai.title') }}</h2>
      <p class="settings-desc">{{ t('settings.ai.desc') }}</p>
    </div>
    <section class="card quick-card">
      <div class="quick-card-head">
        <div class="setup-title">{{ t('settings.ai.quickTitle') }}</div>
        <span class="tag tag-accent">{{ t('settings.ai.recommended') }}</span>
      </div>
      <p class="setup-desc">
        {{ t('settings.ai.quickDesc') }}
        <a class="huobao-site-link" :href="huobaoSiteUrl" target="_blank" rel="noopener noreferrer">
          {{ t('settings.ai.getKey') }}
          <ExternalLink :size="12" :stroke-width="1.8" />
        </a>
      </p>
      <div class="huobao-quick-row">
        <input v-model="huobaoApiKey" class="input" type="password" placeholder="Huobao API Key" />
        <div class="lang-picker">
          <button
            type="button"
            :class="['lang-option', { on: huobaoRegion === 'cn' }]"
            @click="huobaoRegion = 'cn'"
          >{{ t('settings.ai.regionCn') }}</button>
          <button
            type="button"
            :class="['lang-option', { on: huobaoRegion === 'com' }]"
            @click="huobaoRegion = 'com'"
          >{{ t('settings.ai.regionCom') }}</button>
        </div>
        <button class="btn btn-primary" :disabled="huobaoSaving" @click="applyHuobaoQuickConfig">
          <Loader2 v-if="huobaoSaving" :size="13" class="animate-spin" />
          <Sparkles v-else :size="13" />
          {{ t('settings.ai.applyQuick') }}
        </button>
      </div>
      <div class="huobao-quick-models">
        <div v-for="q in huobaoQuickConfigs" :key="q.name" class="hqm-row">
          <span class="hqm-label">{{ serviceMeta[q.service_type].label }}</span>
          <span class="hqm-provider">
            <img v-if="providerIconUrl(q.provider)" :src="providerIconUrl(q.provider)" class="hqm-provider-icon" alt="" />
            {{ q.provider }}
          </span>
          <span class="hqm-models mono">
            <span v-for="(m, i) in q.model" :key="m" :class="['hqm-model', { 'is-default': i === 0 }]">
              {{ m }}<em v-if="i === 0">{{ t('common.default') }}</em>
            </span>
          </span>
        </div>
      </div>
    </section>
    <section class="card setup-panel">
      <div class="setup-panel-head compact">
        <div>
          <div class="setup-title">{{ t('settings.ai.manualTitle') }}</div>
          <div class="setup-desc">{{ t('settings.ai.manualDesc') }}</div>
        </div>
      </div>
      <div class="template-row">
        <button
          v-for="st in serviceTypes"
          :key="st.type"
          class="template-type-chip"
          @click="startAddCfg(st.type)"
        >
          {{ st.label }}
        </button>
      </div>
    </section>
    <div class="settings-table-scroll">
    <div class="sections">
      <section v-for="st in serviceTypes" :key="st.type" class="card svc-group">
        <div class="svc-group-head">
          <div class="svc-group-heading">
            <span class="svc-group-title">{{ st.label }}</span>
            <div class="svc-group-sub">{{ serviceMeta[st.type].desc }}</div>
          </div>
          <span v-if="countActive(st.type)" class="tag tag-accent">{{ t('settings.ai.activeCount', { n: countActive(st.type) }) }}</span>
          <button class="btn btn-ghost btn-sm ml-auto" @click="startAddCfg(st.type)"><Plus :size="13" /> {{ t('common.add') }}</button>
        </div>
        <div v-for="c in byType(st.type)" :key="c.id" class="config-row">
          <div class="provider-badge" :class="{ 'has-icon': !!providerIconUrl(c.provider) }" :data-provider="c.provider">
            <img v-if="providerIconUrl(c.provider)" class="provider-badge-icon" :src="providerIconUrl(c.provider)" alt="" />
            <template v-else>{{ c.provider.slice(0, 1).toUpperCase() }}</template>
          </div>
          <div class="config-main">
            <div class="config-line">
              <span class="config-name">{{ c.name || `${c.provider}-${c.service_type}` }}</span>
              <span :class="['tag', c.api_key ? 'tag-success' : 'tag-error']">{{ c.api_key ? t('settings.ai.hasKey') : t('settings.ai.noKey') }}</span>
              <span v-if="!c.is_active" class="tag">{{ t('settings.common.disabled') }}</span>
            </div>
            <div class="config-models">
              <button
                v-for="m in c.model" :key="m" type="button"
                :class="['cfg-model-chip mono', { 'is-default': isDefaultModel(st.type, c, m) }]"
                :title="isDefaultModel(st.type, c, m) ? t('settings.ai.currentDefault') : t('settings.ai.setDefault')"
                @click="setDefaultModel(st.type, c, m)"
              >
                <Star v-if="isDefaultModel(st.type, c, m)" :size="9" class="cfg-model-star" />
                {{ m }}
              </button>
            </div>
            <div class="config-sub mono truncate">{{ c.base_url || t('settings.ai.noBaseUrl') }}</div>
          </div>
          <button class="btn btn-ghost btn-sm" @click="testExistingCfg(c)">{{ t('settings.ai.test') }}</button>
          <label class="config-switch">
            <input type="checkbox" class="sr-only" :checked="c.is_active" @change="toggleCfg(c)">
            <span class="switch" :class="{ on: c.is_active }"></span>
          </label>
          <button class="btn btn-ghost btn-icon btn-sm" @click="startEditCfg(c)"><Pencil :size="13" /></button>
          <button class="btn btn-danger btn-icon btn-sm" @click="delCfg(c.id)"><Trash2 :size="13" /></button>
        </div>
        <p v-if="!byType(st.type).length" class="config-empty">{{ t('settings.common.empty') }}</p>
      </section>
    </div>
    </div>
  </div>

  <!-- AI Config Dialog -->
  <div v-if="cfgDialog" class="overlay" @click.self="cfgDialog = false">
    <form class="dialog config-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-cfg-title" @submit.prevent="saveCfg" @keydown="onSettingsDialogKeydown">
      <div class="dialog-head">
        <div>
          <div class="dialog-title" id="settings-cfg-title">{{ cfgEditId ? t('settings.cfg.editTitle') : t('settings.cfg.addTitle', { type: serviceMeta[cfgForm.service_type].label }) }}</div>
          <div class="dialog-sub">{{ t('settings.cfg.sub') }}</div>
        </div>
        <span class="tag tag-accent ml-auto">{{ serviceMeta[cfgForm.service_type].label }}</span>
      </div>
      <div class="dialog-body config-dialog-body">
        <div class="preset-picker">
          <button
            v-for="preset in presetsByType(cfgForm.service_type)"
            :key="`${cfgForm.service_type}-${preset.provider}`"
            type="button"
            class="preset-pill"
            @click="applyProviderPreset(cfgForm.service_type, preset.provider)"
          >
            {{ preset.label }}
          </button>
        </div>
        <label class="field">
          <span class="field-label">{{ t('settings.cfg.name') }}</span>
          <input v-model="cfgForm.name" class="input" :placeholder="t('settings.cfg.namePlaceholder')" />
        </label>
        <label class="field"><span class="field-label">{{ t('settings.cfg.provider') }}</span>
          <BaseSelect v-model="cfgForm.provider" :options="providerSelectOptions" :placeholder="t('settings.cfg.providerPlaceholder')" searchable />
        </label>
        <label class="field">
          <span class="field-label">{{ t('settings.cfg.priority') }}</span>
          <input v-model.number="cfgForm.priority" class="input" type="number" min="0" max="999" />
          <span class="field-hint">{{ t('settings.cfg.priorityHint') }}</span>
        </label>
        <label class="field"><span class="field-label">API Key</span><input v-model="cfgForm.api_key" class="input" type="password" placeholder="sk-..." /></label>
        <label class="field"><span class="field-label">Base URL</span><input v-model="cfgForm.base_url" class="input" placeholder="https://..." /></label>
        <div class="field">
          <span class="field-label">{{ t('settings.cfg.models') }}</span>
          <div v-if="cfgForm.models.length" class="model-chips">
            <span
              v-for="(m, i) in cfgForm.models" :key="`${m}-${i}`"
              :class="['model-chip', { 'is-default': i === 0 }]"
              :title="t('settings.cfg.modelChipHint')"
              @click="pinModelTop(i)"
            >
              {{ m }}<em v-if="i === 0">{{ t('common.default') }}</em>
              <button type="button" class="model-chip-x" :title="t('common.delete')" @click.stop="removeModel(i)"><X :size="11" /></button>
            </span>
          </div>
          <div class="model-add-row">
            <input
              v-model="modelInput" class="input" :placeholder="t('settings.cfg.modelPlaceholder')"
              @keydown.enter.prevent="addModel"
              @paste="onModelPaste"
            />
            <button type="button" class="btn btn-sm" :disabled="!modelInput.trim()" @click="addModel">{{ t('common.add') }}</button>
          </div>
          <span class="field-hint">{{ t('settings.cfg.modelsHint') }}</span>
        </div>
        <template v-if="cfgForm.service_type === 'audio-gen' && cfgForm.provider === 'comfyui'">
          <section class="cfg-settings">
            <div class="cfg-settings-head">{{ t('settings.cfg.providerSettings') }}</div>
            <div class="field">
              <span class="field-label">{{ t('settings.cfg.comfyMode') }}</span>
              <div class="comfy-mode-switch">
                <button type="button" :class="['comfy-mode-pill', { 'is-active': cfgComfyMode === 'gateway' }]" @click="cfgComfyMode = 'gateway'">{{ t('settings.cfg.comfyModeGateway') }}</button>
                <button type="button" :class="['comfy-mode-pill', { 'is-active': cfgComfyMode === 'direct' }]" @click="cfgComfyMode = 'direct'">{{ t('settings.cfg.comfyModeDirect') }}</button>
              </div>
              <span class="field-hint">{{ t('settings.cfg.comfyModeHint') }}</span>
            </div>
            <template v-if="cfgComfyMode === 'gateway'">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.gatewayWorkflow') }} <span class="required">*</span></span>
                <div class="gateway-workflow-row">
                  <BaseSelect v-model="cfgForm.provider_settings.workflow_slug" :options="gatewayWorkflowOptions" :placeholder="t('settings.cfg.gatewayWorkflowPlaceholder')" searchable />
                  <button type="button" class="btn btn-sm" :disabled="gwLoading" @click="loadGatewayWorkflows">
                    <Loader2 v-if="gwLoading" :size="12" class="animate-spin" />
                    {{ t('settings.cfg.gatewayLoadWorkflows') }}
                  </button>
                </div>
                <span v-if="gwError" class="field-hint gw-error">{{ gwError }}</span>
                <span class="field-hint">{{ t('settings.cfg.gatewayWorkflowHint') }}</span>
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.gatewayAdminUrl') }}</span>
                <div class="gateway-workflow-row">
                  <input v-model="gatewayAdminUrl" class="input mono" :placeholder="t('settings.cfg.gatewayAdminUrlPlaceholder')" />
                  <button type="button" class="btn btn-sm" @click="openGatewayAdmin">{{ t('settings.cfg.gatewayAdminOpen') }}</button>
                  <button type="button" class="btn btn-sm" @click="copyGatewayAdminUrl">{{ t('settings.cfg.gatewayAdminCopy') }}</button>
                </div>
                <span class="field-hint">{{ t('settings.cfg.gatewayAdminHint') }}</span>
              </label>
            </template>
            <template v-else>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.comfyWorkflow') }} <span class="required">*</span></span>
                <textarea
                  v-model="cfgForm.provider_settings.workflow"
                  class="textarea mono cfg-workflow"
                  rows="8"
                  :placeholder="t('settings.cfg.comfyWorkflowPlaceholder')"
                ></textarea>
                <span class="field-hint">{{ t('settings.cfg.audioWorkflowHint') }}</span>
              </label>
              <div class="cfg-setting-grid">
                <label class="field">
                  <span class="field-label">{{ t('settings.cfg.outputNode') }}</span>
                  <input v-model="cfgForm.provider_settings.output_node" class="input mono" placeholder="9" />
                </label>
                <label class="field">
                  <span class="field-label">{{ t('settings.cfg.outputKey') }}</span>
                  <input v-model="cfgForm.provider_settings.output_key" class="input mono" placeholder="audio" />
                </label>
              </div>
              <span class="field-hint">{{ t('settings.cfg.audioOutputNodeHint') }}</span>
            </template>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.negativePrompt') }}</span>
              <input v-model="cfgForm.provider_settings.negative_prompt" class="input" :placeholder="t('settings.cfg.negativePromptPlaceholder')" />
            </label>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.seed') }}</span>
                <input v-model="cfgForm.provider_settings.seed" class="input" type="number" step="1" :placeholder="t('settings.cfg.seedPlaceholder')" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.audioTimeout') }}</span>
                <input v-model="cfgForm.provider_settings.timeout_ms" class="input" type="number" min="1000" step="1000" placeholder="600000" />
              </label>
            </div>
            <label class="field cfg-check">
              <input v-model="cfgForm.provider_settings.normalize_loudness" type="checkbox" />
              <span>{{ t('settings.cfg.audioNormalize') }}</span>
            </label>
            <span class="field-hint">{{ t('settings.cfg.audioNormalizeHint') }}</span>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.modelLicense') }}</span>
              <input v-model="cfgForm.provider_settings.model_license" class="input mono" placeholder="stability-ai-community" />
              <span class="field-hint">{{ t('settings.cfg.modelLicenseHint') }}</span>
            </label>
            <span class="field-hint">{{ t('settings.cfg.audioTimeoutHint') }}</span>
          </section>
        </template>
        <!-- video-swap 参数表单独立子组件（VideoSwapSettingsForm）：字段绑定/校验文案不变 -->
        <VideoSwapSettingsForm
          v-else-if="cfgForm.provider === 'comfyui' && cfgForm.service_type === 'video-swap'"
          :provider-settings="cfgForm.provider_settings"
        />
        <template v-else-if="cfgForm.provider === 'comfyui' && (cfgForm.service_type === 'image' || cfgForm.service_type === 'video')">
          <section class="cfg-settings">
            <div class="cfg-settings-head">{{ t('settings.cfg.providerSettings') }}</div>
            <div class="field">
              <span class="field-label">{{ t('settings.cfg.comfyMode') }}</span>
              <div class="comfy-mode-switch">
                <button type="button" :class="['comfy-mode-pill', { 'is-active': cfgComfyMode === 'gateway' }]" @click="cfgComfyMode = 'gateway'">{{ t('settings.cfg.comfyModeGateway') }}</button>
                <button type="button" :class="['comfy-mode-pill', { 'is-active': cfgComfyMode === 'direct' }]" @click="cfgComfyMode = 'direct'">{{ t('settings.cfg.comfyModeDirect') }}</button>
              </div>
              <span class="field-hint">{{ t('settings.cfg.comfyModeHint') }}</span>
            </div>
            <template v-if="cfgComfyMode === 'gateway'">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.gatewayWorkflow') }} <span class="required">*</span></span>
                <div class="gateway-workflow-row">
                  <BaseSelect v-model="cfgForm.provider_settings.workflow_slug" :options="gatewayWorkflowOptions" :placeholder="t('settings.cfg.gatewayWorkflowPlaceholder')" searchable />
                  <button type="button" class="btn btn-sm" :disabled="gwLoading" @click="loadGatewayWorkflows">
                    <Loader2 v-if="gwLoading" :size="12" class="animate-spin" />
                    {{ t('settings.cfg.gatewayLoadWorkflows') }}
                  </button>
                </div>
                <span v-if="gwError" class="field-hint gw-error">{{ gwError }}</span>
                <span class="field-hint">{{ t('settings.cfg.gatewayWorkflowHint') }}</span>
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.gatewayAdminUrl') }}</span>
                <div class="gateway-workflow-row">
                  <input v-model="gatewayAdminUrl" class="input mono" :placeholder="t('settings.cfg.gatewayAdminUrlPlaceholder')" />
                  <button type="button" class="btn btn-sm" @click="openGatewayAdmin">{{ t('settings.cfg.gatewayAdminOpen') }}</button>
                  <button type="button" class="btn btn-sm" @click="copyGatewayAdminUrl">{{ t('settings.cfg.gatewayAdminCopy') }}</button>
                </div>
                <span class="field-hint">{{ t('settings.cfg.gatewayAdminHint') }}</span>
              </label>
            </template>
            <template v-else>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.comfyWorkflow') }} <span class="required">*</span></span>
                <textarea
                  v-model="cfgForm.provider_settings.workflow"
                  class="textarea mono cfg-workflow"
                  rows="8"
                  :placeholder="t('settings.cfg.comfyWorkflowPlaceholder')"
                ></textarea>
                <span class="field-hint">{{ t('settings.cfg.comfyWorkflowHint') }}</span>
              </label>
              <div class="cfg-setting-grid">
                <label class="field">
                  <span class="field-label">{{ t('settings.cfg.outputNode') }}</span>
                  <input v-model="cfgForm.provider_settings.output_node" class="input mono" placeholder="9" />
                </label>
                <label class="field">
                  <span class="field-label">{{ t('settings.cfg.outputKey') }}</span>
                  <input v-model="cfgForm.provider_settings.output_key" class="input mono" placeholder="images" />
                </label>
              </div>
              <span class="field-hint">{{ t('settings.cfg.outputNodeHint') }}</span>
            </template>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.negativePrompt') }}</span>
              <input v-model="cfgForm.provider_settings.negative_prompt" class="input" :placeholder="t('settings.cfg.negativePromptPlaceholder')" />
            </label>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.seed') }}</span>
                <input v-model="cfgForm.provider_settings.seed" class="input" type="number" step="1" :placeholder="t('settings.cfg.seedPlaceholder')" />
              </label>
              <label v-if="cfgForm.service_type === 'video'" class="field">
                <span class="field-label">{{ t('settings.cfg.fps') }}</span>
                <input v-model="cfgForm.provider_settings.fps" class="input" type="number" min="1" max="120" step="1" placeholder="16" />
              </label>
            </div>
          </section>
        </template>
        <template v-else-if="cfgForm.service_type === 'video' && cfgForm.provider === 'minimax'">
          <section class="cfg-settings">
            <div class="cfg-settings-head">{{ t('settings.cfg.providerSettings') }}</div>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.h3Quality') }}</span>
              <BaseSelect v-model="cfgForm.provider_settings.quality" :options="h3QualityOptions" />
              <span class="field-hint">{{ t('settings.cfg.h3QualityHint') }}</span>
            </label>
            <label class="field cfg-check">
              <input v-model="cfgForm.provider_settings.h3_gateway" type="checkbox" />
              <span>{{ t('settings.cfg.h3Gateway') }}</span>
            </label>
            <span class="field-hint">{{ t('settings.cfg.h3GatewayHint') }}</span>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.negativePrompt') }}</span>
                <input v-model="cfgForm.provider_settings.negative_prompt" class="input" :placeholder="t('settings.cfg.negativePromptPlaceholder')" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.seed') }}</span>
                <input v-model="cfgForm.provider_settings.seed" class="input" type="number" step="1" :placeholder="t('settings.cfg.seedPlaceholder')" />
              </label>
            </div>
            <span class="field-hint">{{ t('settings.cfg.h3LocalOnlyHint') }}</span>
          </section>
        </template>
        <template v-else-if="cfgForm.service_type === 'image' && (cfgForm.provider === 'volcengine' || cfgForm.provider === 'aliyun')">
          <section class="cfg-settings">
            <div class="cfg-settings-head">{{ t('settings.cfg.providerSettings') }}</div>
            <div v-if="cfgForm.provider === 'volcengine'" class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.outputFormat') }}</span>
                <BaseSelect v-model="cfgForm.provider_settings.output_format" :options="imageFormatOptions" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.responseFormat') }}</span>
                <BaseSelect v-model="cfgForm.provider_settings.response_format" :options="responseFormatOptions" />
              </label>
            </div>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.negativePrompt') }}</span>
              <input v-model="cfgForm.provider_settings.negative_prompt" class="input" :placeholder="t('settings.cfg.negativePromptPlaceholder')" />
            </label>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.seed') }}</span>
                <input v-model="cfgForm.provider_settings.seed" class="input" type="number" step="1" :placeholder="t('settings.cfg.seedPlaceholder')" />
              </label>
              <label class="field cfg-check">
                <input v-model="cfgForm.provider_settings.watermark" type="checkbox" />
                <span>{{ t('settings.cfg.watermark') }}</span>
              </label>
            </div>
            <label v-if="cfgForm.provider === 'aliyun'" class="field cfg-check">
              <input v-model="cfgForm.provider_settings.prompt_extend" type="checkbox" />
              <span>{{ t('settings.cfg.promptExtend') }}</span>
            </label>
          </section>
        </template>
        <template v-else-if="cfgForm.service_type === 'audio' && cfgForm.provider !== 'qwen3-tts'">
          <section class="cfg-settings">
            <div class="cfg-settings-head">{{ t('settings.cfg.voiceSettings') }}</div>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.defaultVoice') }}</span>
              <input v-model="cfgForm.provider_settings.defaultVoiceId" class="input mono" placeholder="longxiaochun_v2" />
              <span class="field-hint">{{ t('settings.cfg.defaultVoiceHint') }}</span>
            </label>
            <div v-if="cfgForm.provider === 'volcengine'" class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.resourceId') }}</span>
                <input v-model="cfgForm.provider_settings.resourceId" class="input mono" placeholder="seed-tts-2.0" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.uid') }}</span>
                <input v-model="cfgForm.provider_settings.uid" class="input mono" placeholder="huobao-drama" />
              </label>
            </div>
            <div v-if="cfgForm.provider === 'volcengine'" class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.appId') }}</span>
                <input v-model="cfgForm.provider_settings.appId" class="input mono" placeholder="1234567890" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.accessKey') }}</span>
                <input v-model="cfgForm.provider_settings.accessKey" class="input mono" type="password" placeholder="Access Token" />
              </label>
            </div>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.audioFormat') }}</span>
                <BaseSelect v-model="cfgForm.provider_settings.format" :options="audioFormatOptions" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.sampleRate') }}</span>
                <input v-model="cfgForm.provider_settings.sampleRate" class="input" type="number" min="8000" step="1000" placeholder="24000" />
              </label>
            </div>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.emotion') }}</span>
              <input v-model="cfgForm.provider_settings.emotion" class="input" :placeholder="t('settings.cfg.emotionPlaceholder')" />
            </label>
            <span class="field-hint">{{ t('settings.cfg.resourceIdHint') }}</span>
            <span v-if="cfgForm.provider === 'volcengine'" class="field-hint">{{ t('settings.cfg.legacyAuthHint') }}</span>
          </section>
        </template>
        <template v-else-if="cfgForm.service_type === 'audio' && cfgForm.provider === 'qwen3-tts'">
          <section class="cfg-settings">
            <div class="cfg-settings-head">{{ t('settings.cfg.voiceSettings') }}</div>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.ttsTimeout') }}</span>
                <input v-model="cfgForm.provider_settings.timeoutMs" class="input" type="number" min="1000" step="1000" placeholder="650000" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.ttsConcurrency') }}</span>
                <input v-model="cfgForm.provider_settings.concurrency" class="input" type="number" min="1" max="8" step="1" placeholder="1" />
              </label>
            </div>
            <div class="cfg-setting-grid">
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.ttsMaxInputChars') }}</span>
                <input v-model="cfgForm.provider_settings.maxInputChars" class="input" type="number" min="1" step="1" placeholder="500" />
              </label>
              <label class="field">
                <span class="field-label">{{ t('settings.cfg.ttsMaxNewTokens') }}</span>
                <input v-model="cfgForm.provider_settings.maxNewTokens" class="input" type="number" min="64" max="2048" step="1" placeholder="2048" />
              </label>
            </div>
            <label class="field">
              <span class="field-label">{{ t('settings.cfg.seed') }}</span>
              <input v-model="cfgForm.provider_settings.seed" class="input" type="number" step="1" placeholder="42" />
              <span class="field-hint">{{ t('settings.cfg.ttsSeedHint') }}</span>
            </label>
            <span class="field-hint">{{ t('settings.cfg.ttsTimeoutHint') }}</span>
            <span class="field-hint">{{ t('settings.cfg.ttsConcurrencyHint') }}</span>
            <span class="field-hint">{{ t('settings.cfg.ttsMaxInputCharsHint') }}</span>
            <span class="field-hint">{{ t('settings.cfg.ttsMaxNewTokensHint') }}</span>
            <span class="field-hint">{{ t('settings.cfg.qwen191Hint') }}</span>
          </section>
        </template>
        <label v-if="cfgForm.service_type === 'text'" class="field">
          <span class="field-label">Temperature <span class="dim">({{ t('settings.cfg.tempHint') }})</span></span>
          <input v-model="cfgForm.temperature" class="input" type="number" step="0.1" min="0" max="2" :placeholder="t('settings.cfg.tempPlaceholder')" />
          <span class="field-hint">{{ t('settings.cfg.tempNote') }}</span>
        </label>
        <div v-if="cfgTestResult" class="test-result" :class="{ ok: cfgTestResult.reachable, bad: !cfgTestResult.reachable }">
          <div class="test-result-head">
            <span class="tag" :class="cfgTestResult.reachable ? 'tag-success' : 'tag-error'">{{ cfgTestResult.status || 'ERROR' }}</span>
            <span>{{ cfgTestResult.message }}</span>
          </div>
          <div class="mono test-result-url">{{ cfgTestResult.method }} {{ cfgTestResult.url }}</div>
          <div v-if="cfgTestResult.response_preview" class="mono test-result-preview">{{ cfgTestResult.response_preview }}</div>
        </div>
      </div>
      <div class="dialog-foot">
        <button type="button" class="btn btn-ghost test-draft-btn" :disabled="cfgTesting" @click="testDraftCfg">
          <Loader2 v-if="cfgTesting" :size="12" class="animate-spin" />
          <span v-else>{{ t('settings.cfg.test') }}</span>
        </button>
        <button type="button" class="btn" @click="cfgDialog = false">{{ t('common.cancel') }}</button>
        <button type="submit" class="btn btn-primary">{{ t('common.save') }}</button>
      </div>
    </form>
  </div>
</template>

<script setup>
// ===== AI 服务配置面板（火宝快捷 / 手动模板 / 供应商列表 / AI Config Dialog）=====
// 自 settings.vue 组件化迁出（计划点 6b）：cfgs 状态与派生选择器统一读 aiConfigs store
// （单一数据源，计划点 6a 冻结决策四）；面板不自行拉取 cfgs——load-once / guest gate /
// onMounted 语义留在 settings 页（remote-settings-tab 守卫）。写操作（新增/编辑/删除/
// 默认模型切换/火宝快捷）随域收口进本面板，写完经 store.load() 刷新；弹窗打开状态属
// 面板域不进 store，开关由页内持有（closeSettingsDialogs 访客返回层需要），v-model 双向同步。
// video-swap 参数表单独立为 VideoSwapSettingsForm 子组件（表单校验文案与错误展示不变）。
import { Plus, Loader2, Sparkles, ExternalLink, Star, Pencil, Trash2, X } from 'lucide-vue-next'
import BaseSelect from '~/components/BaseSelect.vue'
import VideoSwapSettingsForm from '~/components/settings/VideoSwapSettingsForm.vue'
import { useAiConfigsStore } from '~/stores/aiConfigs'
import { aiConfigAPI } from '~/composables/useApi'
import { toast } from 'vue-sonner'
import { toastError } from '~/composables/useToast'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { providerIconUrl } from '~/composables/useProviderIcon'

const props = defineProps({
  /** AI Config Dialog 开关（页内持有，双向同步） */
  dialogOpen: { type: Boolean, default: false },
})
const emit = defineEmits(['update:dialogOpen'])
// 弹窗开关的页内持有态：可写 computed 转发为 update 事件，模板与处理函数沿用原名
const cfgDialog = computed({
  get: () => props.dialogOpen,
  set: v => emit('update:dialogOpen', v),
})

const { t, locale } = useI18n()
// 弹窗键盘导航（Tab 陷阱等）由页内 useDialogA11y 持有，经 provide 注入到各迁出面板
const onSettingsDialogKeydown = inject('settingsDialogKeydown')

// cfgs 已提升为 Pinia store（stores/aiConfigs.ts）：本面板读 store、写完 load() 刷新，
// 不出现面板与 store 双份数据（沿用原 loadCfgs 命名以最小化迁出 diff）
const aiConfigsStore = useAiConfigsStore()
const { cfgs } = storeToRefs(aiConfigsStore)
const { byType, countActive, isDefaultModel } = aiConfigsStore
const { load: loadCfgs } = aiConfigsStore

const cfgEditId = ref(null)
const cfgTesting = ref(false)
const cfgTestResult = ref(null)
const huobaoApiKey = ref('')
const huobaoSaving = ref(false)
// 火宝节点选择：默认跟随界面语言（中文→国内 .cn，其他→国外 .com），一键配置与取 Key 链接共用
const huobaoRegion = ref(locale.value?.startsWith('zh') ? 'cn' : 'com')
const huobaoSiteUrl = computed(() => `https://api.firemux.${huobaoRegion.value}`)
const cfgForm = reactive({
  name: '', provider: '', api_key: '', base_url: '', models: [], service_type: 'text', priority: 0, temperature: '',
  provider_settings: emptyProviderSettings(),
})
const cfgOriginalSettings = ref({})
// ComfyUI 连接方式：网关（推荐，工作流保存在网关管理端）或直连（旧版工作流 JSON）
const cfgComfyMode = ref('gateway')
const gwWorkflows = ref([])
const gwLoading = ref(false)
const gwError = ref('')
// 管理端网页地址只存本机 localStorage（不入库）：管理端仅服务器 127.0.0.1:8193 可达，需 SSH 隧道
const gatewayAdminUrl = ref(localStorage.getItem('huobao.gatewayAdminUrl') || '')
watch(gatewayAdminUrl, (value) => {
  localStorage.setItem('huobao.gatewayAdminUrl', value)
})
function openGatewayAdmin() {
  const url = gatewayAdminUrl.value.trim()
  if (!url) {
    toast.warning(t('settings.cfg.gatewayAdminUrlRequired'))
    return
  }
  window.open(url, '_blank', 'noopener')
}
// 剪贴板辅助（MCP 域 copyText 的面板内副本，点5 共享类随组件复制的同款处理）
async function copyText(text, messageKey) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t(messageKey))
  } catch {
    toast.error(t('settings.mcp.copyFailed'))
  }
}
function copyGatewayAdminUrl() {
  if (!gatewayAdminUrl.value.trim()) {
    toast.warning(t('settings.cfg.gatewayAdminUrlRequired'))
    return
  }
  copyText(gatewayAdminUrl.value.trim(), 'settings.cfg.gatewayAdminCopied')
}
const gatewayWorkflowOptions = computed(() => gwWorkflows.value.map(item => ({
  label: item.name ? `${item.name} · ${item.slug}` : item.slug,
  value: item.slug,
})))
async function loadGatewayWorkflows(options = {}) {
  const baseUrl = String(cfgForm.base_url || '').trim()
  if (!baseUrl) {
    if (!options?.quiet) toast.warning(t('settings.cfg.gatewayUrlRequired'))
    return
  }
  gwLoading.value = true
  gwError.value = ''
  try {
    const kind = cfgForm.service_type === 'audio-gen'
      ? 'audio'
      : cfgForm.service_type === 'video-swap'
        ? 'video'
        : cfgForm.service_type
    const result = await aiConfigAPI.comfyWorkflows({ base_url: baseUrl, api_key: cfgForm.api_key, kind })
    const workflows = Array.isArray(result) ? result : (Array.isArray(result?.workflows) ? result.workflows : [])
    gwWorkflows.value = workflows
    if (!gwWorkflows.value.length) {
      gwError.value = t('settings.cfg.gatewayWorkflowsEmpty')
      return
    }
    const current = cfgForm.provider_settings.workflow_slug
    if (!current || !gwWorkflows.value.some(item => item.slug === current)) {
      cfgForm.provider_settings.workflow_slug = gwWorkflows.value[0].slug
    }
  } catch (error) {
    gwError.value = error?.message || t('settings.cfg.gatewayWorkflowsFailed')
    if (!options?.quiet) toastError(error)
  } finally {
    gwLoading.value = false
  }
}
/** 表单可编辑的 provider 专属字段；保存时只覆盖这些键，保留后端写入的其它字段 */
const CFG_VIDEO_SWAP_NUMBERS = new Set([
  'analysis_config_id', 'scene_ref_candidates', 'timeout_seconds', 'poll_interval_ms', 'max_auto_retries',
  'crossfade_frames', 'face_max_generation_seconds', 'character_max_generation_seconds', 'character_short_max_seconds', 'character_relay_warmup_seconds',
  'chunk_overlap_seconds', 'min_chunk_seconds', 'max_chunks', 'default_steps',
  'seam_ssim_threshold', 'seam_color_delta_threshold', 'seam_face_similarity_threshold',
  'facefusion_timeout_seconds',
])
const CFG_SETTING_KEYS = computed(() => {
  const type = cfgForm.service_type
  const provider = cfgForm.provider
  if (type === 'audio') {
    if (provider === 'qwen3-tts') return ['timeoutMs', 'concurrency', 'maxInputChars', 'seed', 'maxNewTokens']
    if (provider === 'volcengine') return ['defaultVoiceId', 'resourceId', 'uid', 'appId', 'accessKey', 'format', 'sampleRate', 'emotion']
    return ['defaultVoiceId', 'format', 'sampleRate', 'emotion']
  }
  if (type === 'audio-gen') {
    if (provider === 'comfyui' && cfgComfyMode.value === 'gateway') {
      return ['workflow_slug', 'negative_prompt', 'seed', 'timeout_ms', 'normalize_loudness', 'model_license']
    }
    return ['workflow', 'output_node', 'output_key', 'negative_prompt', 'seed', 'timeout_ms', 'normalize_loudness', 'model_license']
  }
  if (type === 'video-swap') {
    return [
      'face_engine', 'face_workflow_slug', 'facefusion_dir', 'facefusion_python', 'facefusion_model',
      'facefusion_execution_providers', 'facefusion_pixel_boost', 'facefusion_timeout_seconds',
      'character_workflow_slug', 'character_short_workflow_slug', 'character_relay_warmup_seconds', 'analysis_config_id',
      'scene_ref_base_url', 'scene_ref_api_key', 'scene_ref_workflow_prefix', 'scene_ref_candidates',
      'timeout_seconds', 'poll_interval_ms', 'max_auto_retries', 'crossfade_frames',
      'face_max_generation_seconds', 'character_max_generation_seconds', 'character_short_max_seconds', 'character_relay_warmup_seconds',
      'chunk_overlap_seconds', 'min_chunk_seconds', 'max_chunks', 'default_steps',
      'seam_ssim_threshold', 'seam_color_delta_threshold', 'seam_face_similarity_threshold',
    ]
  }
  if (provider === 'comfyui') {
    if (cfgComfyMode.value === 'gateway') {
      return type === 'video'
        ? ['workflow_slug', 'negative_prompt', 'seed', 'fps', 'client_id']
        : ['workflow_slug', 'negative_prompt', 'seed']
    }
    return type === 'video'
      ? ['workflow', 'output_node', 'output_key', 'negative_prompt', 'seed', 'fps', 'client_id']
      : ['workflow', 'output_node', 'output_key', 'negative_prompt', 'seed']
  }
  if (type === 'image' && provider === 'aliyun') return ['prompt_extend', 'watermark', 'negative_prompt', 'seed']
  if (type === 'image' && provider === 'volcengine') return ['output_format', 'response_format', 'watermark', 'seed']
  if (type === 'video' && provider === 'minimax') return ['quality', 'negative_prompt', 'seed', 'h3_gateway']
  return []
})
// 模型标签编辑器：首位即默认模型；输入框支持回车添加、逗号/换行批量粘贴
const modelInput = ref('')
function addModel() {
  const names = modelInput.value.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)
  for (const n of names) if (!cfgForm.models.includes(n)) cfgForm.models.push(n)
  modelInput.value = ''
}
function onModelPaste(e) {
  const text = e.clipboardData?.getData('text') || ''
  if (!/[,，\n]/.test(text)) return // 单模型走默认粘贴
  e.preventDefault()
  for (const n of text.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)) {
    if (!cfgForm.models.includes(n)) cfgForm.models.push(n)
  }
}
function removeModel(i) { cfgForm.models.splice(i, 1) }
function pinModelTop(i) {
  if (i <= 0) return
  const [m] = cfgForm.models.splice(i, 1)
  cfgForm.models.unshift(m)
}
// 服务类型 label/desc 渲染时求值（语言切换即时生效），type 为逻辑值
const serviceTypes = computed(() => [
  { type: 'text', label: t('common.serviceType.text') },
  { type: 'image', label: t('common.serviceType.image') },
  { type: 'video', label: t('common.serviceType.video') },
  { type: 'audio', label: t('common.serviceType.audio') },
  { type: 'audio-gen', label: t('common.serviceType.audioGen') },
  { type: 'video-swap', label: t('common.serviceType.videoSwap') },
])
const providers = ['gemini', 'openai', 'volcengine', 'minimax', 'aliyun', 'qwen3-tts', 'openai-compatible', 'comfyui']
const providerSelectOptions = computed(() => providers.map(p => ({ label: p, value: p })))
const imageFormatOptions = [
  { label: 'JPEG', value: 'jpeg' },
  { label: 'PNG', value: 'png' },
]
const responseFormatOptions = [
  { label: 'URL', value: 'url' },
  { label: 'Base64', value: 'b64_json' },
]
const h3QualityOptions = computed(() => [
  { label: t('settings.cfg.h3QualityPreview'), value: 'preview' },
  { label: t('settings.cfg.h3QualityFinal'), value: 'final' },
])
const audioFormatOptions = [
  { label: 'WAV', value: 'wav' },
  { label: 'MP3', value: 'mp3' },
]
const serviceMeta = computed(() => ({
  text: { label: t('common.serviceType.text'), desc: t('settings.ai.meta.text') },
  image: { label: t('common.serviceType.image'), desc: t('settings.ai.meta.image') },
  video: { label: t('common.serviceType.video'), desc: t('settings.ai.meta.video') },
  audio: { label: t('common.serviceType.audio'), desc: t('settings.ai.meta.audio') },
  'audio-gen': { label: t('common.serviceType.audioGen'), desc: t('settings.ai.meta.audioGen') },
  'video-swap': { label: t('common.serviceType.videoSwap'), desc: t('settings.ai.meta.videoSwap') },
}))
function emptyProviderSettings() {
  return {
    // 云语音 / OpenAI 兼容语音
    defaultVoiceId: '',
    resourceId: 'seed-tts-2.0',
    uid: 'huobao-drama',
    appId: '',
    accessKey: '',
    format: 'wav',
    sampleRate: 24000,
    emotion: '',
    // Qwen3-TTS 本地服务（含 191 节点）
    timeoutMs: '',
    concurrency: '',
    maxInputChars: '',
    maxNewTokens: '',
    // ComfyUI 本地工作流
    workflow: '',
    workflow_slug: '',
    output_node: '',
    output_key: '',
    negative_prompt: '',
    seed: '',
    fps: '',
    client_id: 'huobao-drama',
    // ComfyUI 音频生成
    timeout_ms: '',
    normalize_loudness: true,
    model_license: '',
    // 图片厂商参数
    prompt_extend: true,
    watermark: false,
    output_format: 'jpeg',
    response_format: 'url',
    // 本地 H3 质量档 / 自建网关标识
    quality: 'preview',
    h3_gateway: false,
    // 视频换人网关
    face_engine: 'h3',
    face_workflow_slug: 'h3-face-swap',
    facefusion_dir: '',
    facefusion_python: '',
    facefusion_model: 'hyperswap_1a_256',
    facefusion_execution_providers: 'cpu',
    facefusion_pixel_boost: '512x512',
    facefusion_timeout_seconds: 1800,
    character_workflow_slug: 'h3-recast-relay',
    character_short_workflow_slug: 'h3-recast',
    character_short_max_seconds: 6,
    character_relay_warmup_seconds: 5.17,
    analysis_config_id: '',
    scene_ref_base_url: 'http://127.0.0.1:8192',
    scene_ref_api_key: '',
    scene_ref_workflow_prefix: 'qwen-image-edit',
    scene_ref_candidates: 2,
    timeout_seconds: 3600,
    poll_interval_ms: 2000,
    max_auto_retries: 1,
    crossfade_frames: 0,
    face_max_generation_seconds: 8,
    character_max_generation_seconds: 10,
    chunk_overlap_seconds: 1,
    min_chunk_seconds: 5,
    max_chunks: 50,
    default_steps: 8,
    seam_ssim_threshold: 0.92,
    seam_color_delta_threshold: 12,
    seam_face_similarity_threshold: 0.75,
  }
}

/** 保存时收集 provider 专属设置：先保留未知键，再覆盖当前表单管理的键 */
function collectProviderSettings() {
  const outgoing = { ...cfgOriginalSettings.value }
  const form = cfgForm.provider_settings || {}
  for (const key of CFG_SETTING_KEYS.value) delete outgoing[key]
  // 切换连接方式时清掉另一模式的遗留键，避免网关配置残留旧 JSON / 直连配置残留 slug
  if (cfgForm.provider === 'comfyui' && ['image', 'video', 'audio-gen'].includes(cfgForm.service_type)) {
    const staleKeys = cfgComfyMode.value === 'gateway'
      ? ['workflow', 'output_node', 'output_key']
      : ['workflow_slug']
    for (const key of staleKeys) delete outgoing[key]
    if (cfgComfyMode.value === 'gateway' && !String(form.workflow_slug || '').trim()) {
      throw new Error(t('settings.cfg.gatewayWorkflowRequired'))
    }
  }
  for (const key of CFG_SETTING_KEYS.value) {
    const value = form[key]
    if (typeof value === 'boolean') {
      outgoing[key] = value
      continue
    }
    if (['seed', 'fps', 'sampleRate', 'timeoutMs', 'concurrency', 'maxInputChars', 'maxNewTokens', 'timeout_ms'].includes(key)) {
      if (value === '' || value === null || value === undefined) continue
      const n = Number(value)
      if (!Number.isFinite(n)) throw new Error(t('settings.cfg.numberInvalid'))
      if (key === 'seed' && !Number.isInteger(n)) throw new Error(t('settings.cfg.seedInvalid'))
      if (key === 'fps' && n <= 0) throw new Error(t('settings.cfg.fpsInvalid'))
      if (key === 'sampleRate' && (!Number.isInteger(n) || n <= 0)) throw new Error(t('settings.cfg.sampleRateInvalid'))
      if (key === 'timeoutMs' && (!Number.isInteger(n) || n <= 0)) throw new Error(t('settings.cfg.numberInvalid'))
      if (key === 'concurrency' && (!Number.isInteger(n) || n < 1 || n > 8)) throw new Error(t('settings.cfg.numberInvalid'))
      if (key === 'maxInputChars' && (!Number.isInteger(n) || n <= 0)) throw new Error(t('settings.cfg.numberInvalid'))
      if (key === 'maxNewTokens' && (!Number.isInteger(n) || n < 64 || n > 2048)) throw new Error(t('settings.cfg.numberInvalid'))
      if (key === 'timeout_ms' && (!Number.isInteger(n) || n <= 0)) throw new Error(t('settings.cfg.numberInvalid'))
      outgoing[key] = n
      continue
    }
    if (CFG_VIDEO_SWAP_NUMBERS.has(key)) {
      if (value === '' || value === null || value === undefined) continue
      const n = Number(value)
      if (!Number.isFinite(n)) throw new Error(t('settings.cfg.numberInvalid'))
      if (['analysis_config_id', 'scene_ref_candidates', 'poll_interval_ms', 'max_auto_retries', 'crossfade_frames', 'max_chunks', 'default_steps'].includes(key) && !Number.isInteger(n)) {
        throw new Error(t('settings.cfg.numberInvalid'))
      }
      outgoing[key] = n
      continue
    }
    if (key === 'workflow') {
      const text = String(value ?? '').trim()
      if (!text) throw new Error(t('settings.cfg.workflowRequired'))
      let parsed
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new Error(t('settings.cfg.workflowInvalid'))
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(t('settings.cfg.workflowInvalid'))
      }
      outgoing[key] = text
      continue
    }
    if (typeof value === 'string' && value.trim()) outgoing[key] = value.trim()
  }
  return outgoing
}

const providerPresets = {
  text: {
    gemini: { label: 'Gemini 官方', baseUrl: 'https://generativelanguage.googleapis.com', models: ['gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-3-flash-preview'] },
    openai: { label: 'OpenAI 官方', baseUrl: 'https://api.openai.com', models: ['deepseek-v4-pro', 'gpt-5.6-terra'] },
  },
  image: {
    gemini: { label: 'Gemini 官方', baseUrl: 'https://generativelanguage.googleapis.com', models: ['gemini-3-pro-image', 'gemini-3.1-flash-image'] },
    openai: { label: 'OpenAI 官方', baseUrl: 'https://api.openai.com', models: ['gpt-image-2'] },
    volcengine: { label: '火山方舟 Seedream', baseUrl: 'https://ark.cn-beijing.volces.com', models: ['doubao-seedream-4-0-250828', 'doubao-seedream-3-0-t2i-250415'] },
    aliyun: { label: '阿里云百炼 Qwen-Image', baseUrl: 'https://dashscope.aliyuncs.com', models: ['qwen-image', 'qwen-image-edit', 'wan2.5-t2i-preview'] },
    comfyui: { label: 'ComfyUI 本地工作流', baseUrl: 'http://127.0.0.1:8188', models: ['comfyui-image'] },
  },
  video: {
    aliyun: { label: '阿里云百炼 Wan', baseUrl: 'https://dashscope.aliyuncs.com', models: ['wan3.0-video', 'wan3.0-video-prime', 'wan2.5-t2v-preview', 'wan2.2-t2v-plus', 'wan2.2-i2v-plus'] },
    volcengine: { label: '火山方舟 Seedance', baseUrl: 'https://ark.cn-beijing.volces.com', models: ['doubao-seedance-2-0-mini-260615', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-260128', 'doubao-seedance-1-0-pro-250528', 'doubao-seedance-1-0-lite-t2v-250428', 'doubao-seedance-1-0-lite-i2v-250428'] },
    minimax: { label: 'MiniMax H3 官方', baseUrl: 'https://api.minimaxi.com', models: ['MiniMax-H3'] },
    comfyui: { label: 'ComfyUI 本地工作流', baseUrl: 'http://127.0.0.1:8188', models: ['comfyui-video'] },
  },
  // 云语音与本地 OpenAI 兼容语音；音色 ID 在音色档案或配置默认音色里填写
  audio: {
    'qwen3-tts': { label: 'Qwen3-TTS 本地服务', baseUrl: 'http://127.0.0.1:18190', models: ['qwen3-tts-customvoice', 'qwen3-tts-voicedesign', 'qwen3-tts-base', 'Qwen3-TTS-12Hz-1.7B-VoiceDesign', 'Qwen3-TTS-12Hz-1.7B-Base', 'Qwen3-TTS-12Hz-0.6B-Base'] },
    aliyun: { label: '阿里云百炼语音', baseUrl: 'https://dashscope.aliyuncs.com', models: ['cosyvoice-v2', 'qwen-tts'] },
    volcengine: { label: '豆包语音合成 v3', baseUrl: 'https://openspeech.bytedance.com', models: ['seed-tts-2.0'] },
    'openai-compatible': { label: '本地 OpenAI 兼容语音', baseUrl: 'http://127.0.0.1:8000', models: ['tts-1'] },
  },
  'audio-gen': {
    comfyui: { label: 'ComfyUI 本地音频工作流', baseUrl: 'http://127.0.0.1:8188', models: ['stable-audio-open-1.0'] },
  },
  'video-swap': {
    comfyui: { label: 'ComfyUI 换人网关', baseUrl: 'http://127.0.0.1:8194', models: ['h3-face-swap', 'h3-recast'] },
  },
}
const huobaoQuickConfigs = computed(() => {
  const base = huobaoSiteUrl.value
  return [
    { service_type: 'text', provider: 'gemini', name: '火宝文本服务 · Gemini', base_url: base, model: ['gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-3-flash-preview'], priority: 101 },
    { service_type: 'text', provider: 'openai', name: '火宝文本服务 · OpenAI', base_url: base, model: ['deepseek-v4-pro', 'deepseek-v4-flash', 'gpt-5.6-terra'], priority: 100 },
    { service_type: 'image', provider: 'openai', name: '火宝图片服务 · OpenAI', base_url: base, model: ['gpt-image-2'], priority: 99 },
    { service_type: 'image', provider: 'gemini', name: '火宝图片服务 · Gemini', base_url: base, model: ['gemini-3-pro-image', 'gemini-3.1-flash-image'], priority: 97 },
    { service_type: 'video', provider: 'aliyun', name: '火宝视频服务 · Wan 3.0', base_url: `${base}/qwen`, model: ['wan3.0-video', 'wan3.0-video-prime'], priority: 97 },
    { service_type: 'video', provider: 'volcengine', name: '火宝视频服务 · Seedance', base_url: `${base}/volcengine`, model: ['doubao-seedance-2-0-mini-260615', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-260128'], priority: 96 },
    { service_type: 'video', provider: 'minimax', name: '火宝视频服务 · MiniMax', base_url: `${base}/minimax`, model: ['MiniMax-H3'], priority: 98 },
  ]
})

function presetsByType(type) {
  const group = providerPresets[type] || {}
  return Object.entries(group).map(([provider, preset]) => ({ provider, ...preset }))
}
function applyProviderPreset(type, provider) {
  const preset = providerPresets[type]?.[provider]
  if (!preset) return
  const providerChanged = cfgForm.provider !== provider
  cfgForm.provider = provider
  cfgForm.base_url = preset.baseUrl
  cfgForm.models = [...preset.models]
  if (providerChanged) cfgForm.provider_settings = emptyProviderSettings()
  if (provider === 'comfyui') {
    cfgComfyMode.value = 'gateway'
    gwWorkflows.value = []
    gwError.value = ''
  }
  // 配置名持久化进 DB：用 provider 英文 + 服务类型英文标识拼，不随界面语言漂移
  cfgForm.name = `${preset.label}-${type}`
}

const defaultSaving = ref(false)
async function setDefaultModel(type, c, m) {
  if (defaultSaving.value || isDefaultModel(type, c, m)) return
  defaultSaving.value = true
  try {
    const models = [m, ...(Array.isArray(c.model) ? c.model : []).filter(x => x !== m)]
    const maxPriority = Math.max(0, ...cfgs.value.filter(x => x.service_type === type).map(x => x.priority || 0))
    const payload = { model: models }
    if ((c.priority || 0) < maxPriority) payload.priority = maxPriority + 1
    if (!c.is_active) payload.is_active = true // 停用配置无法成为默认,选择即启用
    await aiConfigAPI.update(c.id, payload)
    toast.success(t('settings.ai.defaultModelSwitched', { type: serviceMeta.value[type].label, model: m }))
    await loadCfgs()
  } catch (e) {
    toastError(e)
  } finally {
    defaultSaving.value = false
  }
}
async function toggleCfg(c) { await aiConfigAPI.update(c.id, { is_active: !c.is_active }); loadCfgs() }
async function delCfg(id) { await aiConfigAPI.del(id); toast.success(t('index.deleted')); loadCfgs() }
async function applyHuobaoQuickConfig() {
  const apiKey = huobaoApiKey.value.trim()
  if (!apiKey) { toast.warning(t('settings.ai.apiKeyRequired')); return }
  huobaoSaving.value = true
  try {
    for (const preset of huobaoQuickConfigs.value) {
      const payload = { ...preset, api_key: apiKey }
      const existing = cfgs.value.find(c => c.name === preset.name || (c.service_type === preset.service_type && c.provider === preset.provider && c.base_url === preset.base_url))
      if (existing) await aiConfigAPI.update(existing.id, payload)
      else await aiConfigAPI.create(payload)
    }
    toast.success(t('settings.ai.quickApplied'))
    huobaoApiKey.value = ''
    await loadCfgs()
  } catch (e) {
    toastError(e)
  } finally {
    huobaoSaving.value = false
  }
}
function startAddCfg(t) {
  cfgEditId.value = null
  cfgTestResult.value = null
  cfgOriginalSettings.value = {}
  cfgComfyMode.value = 'gateway'
  gwWorkflows.value = []
  gwError.value = ''
  Object.assign(cfgForm, {
    name: '', provider: '', api_key: '', base_url: '', models: [], service_type: t, priority: 0, temperature: '',
    provider_settings: emptyProviderSettings(),
  })
  const firstPreset = presetsByType(t)[0]
  if (firstPreset) applyProviderPreset(t, firstPreset.provider)
  cfgDialog.value = true
}
function startEditCfg(c) {
  cfgEditId.value = c.id
  cfgTestResult.value = null
  const raw = c.provider_settings && typeof c.provider_settings === 'object' ? c.provider_settings : {}
  cfgOriginalSettings.value = { ...raw }
  cfgComfyMode.value = raw.workflow_slug ? 'gateway' : 'direct'
  gwWorkflows.value = []
  gwError.value = ''
  const merged = { ...emptyProviderSettings(), ...raw }
  if (merged.workflow && typeof merged.workflow === 'object') {
    merged.workflow = JSON.stringify(merged.workflow, null, 2)
  }
  Object.assign(cfgForm, {
    name: c.name || '',
    provider: c.provider,
    api_key: c.api_key || '',
    base_url: c.base_url || '',
    models: Array.isArray(c.model) ? [...c.model] : String(c.model || '').split(',').map(s => s.trim()).filter(Boolean),
    service_type: c.service_type,
    priority: c.priority ?? 0,
    temperature: c.temperature ?? '',
    provider_settings: merged,
  })
  cfgDialog.value = true
  // 编辑网关配置时自动拉取工作流名称，避免用户不知道可选项
  if (c.provider === 'comfyui' && cfgComfyMode.value === 'gateway' && cfgForm.base_url) {
    void loadGatewayWorkflows({ quiet: true })
  }
}
async function testCfgPayload(payload) {
  cfgTesting.value = true
  try {
    cfgTestResult.value = await aiConfigAPI.test(payload)
    if (cfgTestResult.value.reachable) toast.success(t('settings.cfg.reachable'))
    else toast.warning(t('settings.cfg.unreachable'))
  } catch (e) {
    toastError(e)
  } finally {
    cfgTesting.value = false
  }
}
function draftProviderSettings() {
  try {
    return collectProviderSettings()
  } catch {
    // 测试探针不校验工作流等必填项：仅验证端点与鉴权
    return { ...cfgOriginalSettings.value, ...(cfgForm.provider_settings || {}) }
  }
}
async function testDraftCfg() {
  await testCfgPayload({
    service_type: cfgForm.service_type,
    provider: cfgForm.provider,
    api_key: cfgForm.api_key,
    base_url: cfgForm.base_url,
    model: [...cfgForm.models],
    provider_settings: draftProviderSettings(),
  })
}
async function testExistingCfg(c) {
  startEditCfg(c)
  await testCfgPayload({
    service_type: c.service_type,
    provider: c.provider,
    api_key: c.api_key || '',
    base_url: c.base_url || '',
    model: Array.isArray(c.model) ? c.model : [],
    provider_settings: draftProviderSettings(),
  })
}
async function saveCfg() {
  if (!cfgForm.provider) { toast.warning(t('settings.cfg.providerRequired')); return }
  const models = [...cfgForm.models]
  const temperature = cfgForm.temperature === '' || cfgForm.temperature === null ? null : Number(cfgForm.temperature)
  if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
    toast.warning(t('settings.cfg.tempInvalid')); return
  }
  let providerSettings
  try {
    providerSettings = collectProviderSettings()
  } catch (error) {
    toast.warning(error.message || t('settings.cfg.providerSettingsInvalid')); return
  }
  try {
    if (cfgEditId.value) await aiConfigAPI.update(cfgEditId.value, { name: cfgForm.name, provider: cfgForm.provider, api_key: cfgForm.api_key, base_url: cfgForm.base_url, model: models, priority: cfgForm.priority, temperature, provider_settings: providerSettings })
    else await aiConfigAPI.create({ service_type: cfgForm.service_type, provider: cfgForm.provider, name: cfgForm.name || `${cfgForm.provider}-${cfgForm.service_type}`, api_key: cfgForm.api_key, base_url: cfgForm.base_url, model: models, priority: cfgForm.priority, temperature, provider_settings: providerSettings })
    cfgDialog.value = false; toast.success(t('common.saved')); loadCfgs()
  } catch (e) { toastError(e) }
}
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：页内通用类在本组件内复制一份（子组件不继承父页 scope）；
   .btn/.card/.dialog/.overlay/.tag/.input/.textarea/.mono/.truncate/.dim/.switch/.sr-only/
   .animate-spin 等全局类来自 assets/studio.css，无需复制。
   AI 专属样式（火宝快捷/手动模板/模型标签/厂商参数区/测试结果）自 settings.vue 迁入。 */

/* ===== 页内共享（复制自 settings.vue，点5 先例） ===== */
.settings-scroll { height: 100%; overflow-y: auto; padding: 20px 28px 48px; animation: fadeUp 0.3s var(--ease-out); }
.settings-scroll > .card + .card { margin-top: 14px; }
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; }

/* ===== 火宝快捷配置（AI 专属，迁入） ===== */
.quick-card {
  padding: 20px;
  margin-bottom: 16px;
  border: 1.5px solid var(--accent);
}
.quick-card:hover { border-color: var(--accent); }
.quick-card-head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.setup-title { font-size: 15px; font-weight: 700; color: var(--text-0); }
.setup-desc { font-size: 12.5px; color: var(--text-2); margin-bottom: 14px; }
.huobao-site-link {
  display: inline-flex; align-items: center; gap: 3px;
  margin-left: 6px;
  color: var(--accent); text-decoration: none;
  font-weight: 600; white-space: nowrap;
}
.huobao-site-link:hover { text-decoration: underline; }
.huobao-quick-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 10px;
  align-items: center;
}
.huobao-quick-models {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.hqm-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 11px;
  line-height: 1.6;
}
.hqm-label {
  flex-shrink: 0;
  width: 28px;
  font-weight: 600;
  color: var(--text-2);
}
.hqm-provider {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--accent-bg);
  color: var(--accent);
  font-size: 9px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.02em;
}
.hqm-provider-icon { width: 11px; height: 11px; object-fit: contain; border-radius: 2px; }
.hqm-models {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  color: var(--text-3);
}
.hqm-model.is-default { color: var(--text-1); font-weight: 600; }
.hqm-model em {
  font-style: normal;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  color: var(--accent-text);
  background: var(--accent-bg);
}

/* 模型标签编辑器（配置弹窗，AI 专属迁入） */
.model-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}
.model-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  font-size: 12px;
  color: var(--text-2);
  background: var(--bg-2);
  cursor: pointer;
  user-select: none;
  transition: border-color .15s, color .15s;
}
.model-chip:hover { border-color: var(--accent); color: var(--text-1); }
.model-chip.is-default { color: var(--text-1); font-weight: 600; border-color: var(--accent); }
.model-chip em {
  font-style: normal;
  padding: 0 5px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  color: var(--accent-text);
  background: var(--accent-bg);
}
.model-chip-x {
  display: inline-flex;
  align-items: center;
  padding: 1px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
}
.model-chip-x:hover { color: var(--error); background: var(--bg-3); }
.model-add-row { display: flex; gap: 8px; }
.model-add-row .input { flex: 1; }

/* 手动模板（AI 专属迁入） */
.setup-panel { padding: 18px 20px; margin-bottom: 16px; }
.setup-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}
.setup-panel-head.compact { margin-bottom: 12px; }
.template-row { display: flex; flex-wrap: wrap; gap: 8px; }
.template-type-chip {
  min-height: var(--button-height-sm);
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-pill);
  background: var(--button-bg);
  color: var(--text-1);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
}
.template-type-chip:hover { background: var(--button-bg-hover); color: var(--text-0); }
.template-type-chip:focus-visible { outline: none; box-shadow: 0 0 0 3.5px var(--button-focus); }

/* ===== 内容语言选择器样式（复制自 settings.vue：火宝节点切换用） ===== */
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

/* 按服务类型分组的配置卡（AI 专属 .sections 迁入；其余复制自 settings.vue） */
.sections { display: flex; flex-direction: column; gap: 16px; }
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
.provider-badge[data-provider="openai"] { background: #10a37f; }
.provider-badge[data-provider="gemini"] { background: #4285f4; }
.provider-badge[data-provider="volcengine"] { background: #ff5c39; }
/* 有厂商图标时用中性底，彩色图标直接展示 */
.provider-badge.has-icon { background: var(--bg-2); }
.provider-badge-icon { width: 20px; height: 20px; object-fit: contain; }
.config-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.config-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.config-name { font-size: 13.5px; font-weight: 650; color: var(--text-0); }
.config-sub { font-size: 11.5px; color: var(--text-3); }
.config-models { display: flex; flex-wrap: wrap; gap: 4px; margin: 3px 0; }
.cfg-model-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-2);
  font-size: 10.5px;
  cursor: pointer;
  transition: border-color 0.12s, color 0.12s, background 0.12s;
}
.cfg-model-chip:hover { border-color: var(--accent); color: var(--accent); }
.cfg-model-chip.is-default {
  border-color: var(--accent);
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
  cursor: default;
}
.cfg-model-star { fill: currentColor; }
.config-empty { font-size: 12px; color: var(--text-3); padding: 14px 20px; }
.config-switch { display: inline-flex; flex-shrink: 0; cursor: pointer; }
.config-switch input:focus-visible + .switch { box-shadow: 0 0 0 3.5px var(--button-focus); }
.btn-icon.btn-sm { width: 30px; min-width: 30px; height: 30px; min-height: 30px; }

/* Shared */
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 550; color: var(--text-1); }
.field-hint { font-size: 11px; color: var(--text-3); margin-top: 2px; }
.required { color: var(--error); }

/* Dialogs（AI Config Dialog 专属迁入；.overlay/.dialog/.dialog-head 等全局类不复制） */
.config-dialog { width: min(720px, calc(100vw - 40px)); }
.config-dialog-body { display: flex; flex-direction: column; gap: 14px; }
.dialog-sub { margin-top: 4px; font-size: 12px; color: var(--text-2); }
.cfg-settings {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg-0);
}
.cfg-settings-head { font-size: 12px; font-weight: 600; color: var(--text-1); }
.comfy-mode-switch { display: inline-flex; gap: 4px; padding: 3px; border-radius: var(--radius-pill); background: var(--bg-1); width: fit-content; }
.comfy-mode-pill {
  min-height: var(--button-height-sm);
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
}
.comfy-mode-pill:hover { color: var(--text-0); }
.comfy-mode-pill.is-active { background: var(--accent); color: #fff; }
.gateway-workflow-row { display: flex; gap: 8px; align-items: center; }
.gateway-workflow-row > :first-child { flex: 1; min-width: 0; }
.gw-error { color: var(--error); }
.cfg-setting-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.cfg-workflow { min-height: 160px; resize: vertical; font-size: 11px; line-height: 1.5; }
.cfg-check { flex-direction: row; align-items: center; gap: 8px; font-size: 12px; color: var(--text-1); }
.cfg-check input { width: 15px; height: 15px; accent-color: var(--accent); }
.test-draft-btn { margin-right: auto; }
.preset-picker { display: flex; flex-wrap: wrap; gap: 8px; }
.preset-pill {
  min-height: var(--button-height-sm);
  padding: 0 14px;
  border: none;
  border-radius: var(--radius-pill);
  background: var(--button-bg);
  color: var(--text-1);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: all 0.16s var(--ease-out);
}
.preset-pill:hover { background: var(--button-bg-hover); color: var(--text-0); }
.preset-pill:focus-visible { outline: none; box-shadow: 0 0 0 3.5px var(--button-focus); }
.test-result {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-radius: var(--radius-lg);
  padding: 12px 14px;
  border: 1px solid var(--border);
  background: var(--bg-0);
}
.test-result.ok { border-color: var(--success); background: var(--success-bg); }
.test-result.bad { border-color: var(--error); background: var(--error-bg); }
.test-result-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-1);
}
.test-result-url,
.test-result-preview {
  font-size: 11px;
  color: var(--text-2);
  word-break: break-all;
}

@media (max-width: 900px) {
  .settings-scroll { padding: 16px; }
  .config-row { flex-wrap: wrap; }
  .field-row, .cfg-setting-grid, .huobao-quick-row { grid-template-columns: 1fr; }
  .settings-table-scroll { overflow-x: auto; overscroll-behavior-x: contain; -webkit-overflow-scrolling: touch; }
  .config-dialog {
    width: calc(100vw - 32px);
    max-height: calc(var(--app-vvh, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 24px);
  }
}

/* 粗指针：复合选择器的 scoped 特异性高于全局兜底，需在本组件补足命中区 */
@media (hover: none) and (pointer: coarse) {
  .btn-icon.btn-sm { min-width: var(--tap-min); min-height: var(--tap-min); }
}
</style>
