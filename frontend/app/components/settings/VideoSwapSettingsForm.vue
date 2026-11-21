<template>
  <section class="cfg-settings">
    <div class="cfg-settings-head">{{ t('settings.cfg.videoSwap.title') }}</div>
    <p class="field-hint">{{ t('settings.cfg.videoSwap.hint') }}</p>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.faceEngine') }}</span>
        <BaseSelect
          v-model="providerSettings.face_engine"
          :options="faceEngineOptions"
        />
        <span v-if="providerSettings.face_engine === 'facefusion'" class="field-hint">
          {{ t('settings.cfg.videoSwap.facefusionHint') }}
        </span>
        <span v-else class="field-hint">
          {{ t('settings.cfg.videoSwap.faceEngineH3Hint') }}
        </span>
      </label>
      <label v-if="providerSettings.face_engine !== 'facefusion'" class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.faceWorkflow') }}</span>
        <input v-model="providerSettings.face_workflow_slug" class="input mono" placeholder="h3-face-swap" />
      </label>
      <label v-else class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.facefusionDir') }}</span>
        <input v-model="providerSettings.facefusion_dir" class="input mono" placeholder="data/tools/facefusion" />
      </label>
    </div>
    <div v-if="providerSettings.face_engine === 'facefusion'" class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.facefusionPython') }}</span>
        <input v-model="providerSettings.facefusion_python" class="input mono" placeholder="data/tools/facefusion/.venv/bin/python" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.facefusionModel') }}</span>
        <input v-model="providerSettings.facefusion_model" class="input mono" placeholder="hyperswap_1a_256" />
      </label>
    </div>
    <div v-if="providerSettings.face_engine === 'facefusion'" class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.facefusionProvider') }}</span>
        <input v-model="providerSettings.facefusion_execution_providers" class="input mono" placeholder="cpu" />
        <span class="field-hint">{{ t('settings.cfg.videoSwap.facefusionHint') }}</span>
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.facefusionTimeout') }}</span>
        <input v-model="providerSettings.facefusion_timeout_seconds" class="input" type="number" min="60" max="7200" step="60" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.characterWorkflow') }}</span>
        <input v-model="providerSettings.character_workflow_slug" class="input mono" placeholder="h3-recast-relay" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.shortWorkflow') }}</span>
        <input v-model="providerSettings.character_short_workflow_slug" class="input mono" placeholder="h3-recast" />
        <span class="field-hint">{{ t('settings.cfg.videoSwap.shortWorkflowHint') }}</span>
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.shortMax') }}</span>
        <input v-model="providerSettings.character_short_max_seconds" class="input" type="number" min="2" max="10" step="1" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.relayWarmup') }}</span>
        <input v-model="providerSettings.character_relay_warmup_seconds" class="input" type="number" min="0" max="10" step="0.01" />
        <span class="field-hint">{{ t('settings.cfg.videoSwap.relayWarmupHint') }}</span>
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.analysisConfig') }}</span>
        <BaseSelect
          v-model="providerSettings.analysis_config_id"
          :options="textConfigOptions"
          :placeholder="t('settings.cfg.videoSwap.analysisConfigPlaceholder')"
        />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.sceneBaseUrl') }}</span>
        <input v-model="providerSettings.scene_ref_base_url" class="input mono" placeholder="http://127.0.0.1:8192" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.sceneApiKey') }}</span>
        <input v-model="providerSettings.scene_ref_api_key" class="input mono" type="password" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.scenePrefix') }}</span>
        <input v-model="providerSettings.scene_ref_workflow_prefix" class="input mono" placeholder="qwen-image-edit" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.candidates') }}</span>
        <input v-model="providerSettings.scene_ref_candidates" class="input" type="number" min="1" max="4" step="1" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.timeout') }}</span>
        <input v-model="providerSettings.timeout_seconds" class="input" type="number" min="60" step="60" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.faceMax') }}</span>
        <input v-model="providerSettings.face_max_generation_seconds" class="input" type="number" min="2" max="60" step="1" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.characterMax') }}</span>
        <input v-model="providerSettings.character_max_generation_seconds" class="input" type="number" min="2" max="60" step="1" />
        <span class="field-hint">{{ t('settings.cfg.videoSwap.relayHint') }}</span>
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.overlap') }}</span>
        <input v-model="providerSettings.chunk_overlap_seconds" class="input" type="number" min="0" max="5" step="0.5" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.minChunk') }}</span>
        <input v-model="providerSettings.min_chunk_seconds" class="input" type="number" min="1" max="60" step="1" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.maxChunks') }}</span>
        <input v-model="providerSettings.max_chunks" class="input" type="number" min="1" max="200" step="1" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.defaultSteps') }}</span>
        <input v-model="providerSettings.default_steps" class="input" type="number" min="1" max="80" step="1" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.pollInterval') }}</span>
        <input v-model="providerSettings.poll_interval_ms" class="input" type="number" min="250" step="250" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.maxRetries') }}</span>
        <input v-model="providerSettings.max_auto_retries" class="input" type="number" min="0" max="2" step="1" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.crossfade') }}</span>
        <input v-model="providerSettings.crossfade_frames" class="input" type="number" min="0" max="4" step="1" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.ssim') }}</span>
        <input v-model="providerSettings.seam_ssim_threshold" class="input" type="number" min="0" max="1" step="0.01" />
      </label>
    </div>
    <div class="cfg-setting-grid">
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.colorDelta') }}</span>
        <input v-model="providerSettings.seam_color_delta_threshold" class="input" type="number" min="0" max="255" step="1" />
      </label>
      <label class="field">
        <span class="field-label">{{ t('settings.cfg.videoSwap.faceSimilarity') }}</span>
        <input v-model="providerSettings.seam_face_similarity_threshold" class="input" type="number" min="0" max="1" step="0.01" />
      </label>
    </div>
  </section>
</template>

<script setup>
// ===== 视频换人（video-swap）参数表单 =====
// AI Config Dialog 按「供应商列表 + video-swap 参数」两块拆分（计划点 6b）：
// 本组件只承载参数表单，渲染与字段绑定自 settings.vue 原块逐行迁出（仅把
// cfgForm.provider_settings.X 改写为 providerSettings.X）；字段校验仍由父级
// collectProviderSettings 统一收集，不在此重复。
// providerSettings 传引用（VoiceAssetFields 的 draft 同款模式）：父级 cfgForm.provider_settings
// 为响应式对象，表单编辑直接写入同一对象，保存时父级读取原引用，行为与拆分前一致。
import BaseSelect from '~/components/BaseSelect.vue'
import { useAiConfigsStore } from '~/stores/aiConfigs'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'

defineProps({
  /** AI Config Dialog 的 cfgForm.provider_settings（响应式引用传入） */
  providerSettings: { type: Object, required: true },
})

const { t } = useI18n()
// 文本配置下拉（video-swap 解析配置）读 aiConfigs store，单一数据源
const { textConfigOptions } = storeToRefs(useAiConfigsStore())

const faceEngineOptions = computed(() => [
  { label: t('settings.cfg.videoSwap.faceEngineH3'), value: 'h3' },
  { label: t('settings.cfg.videoSwap.faceEngineFacefusion'), value: 'facefusion' },
])
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：弹窗内共享类在本组件内复制一份（子组件不继承父组件 scope）；
   .btn/.card/.dialog/.overlay/.input/.tag 等全局类来自 assets/studio.css，无需复制 */

/* Shared */
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 550; color: var(--text-1); }
.field-hint { font-size: 11px; color: var(--text-3); margin-top: 2px; }
.required { color: var(--error); }

/* AI Config Dialog 的厂商参数区块 */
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
.cfg-setting-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

@media (max-width: 900px) {
  .cfg-setting-grid { grid-template-columns: 1fr; }
}
</style>
