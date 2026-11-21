import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { aiConfigAPI } from '~/composables/useApi'
import { toastError } from '~/composables/useToast'

/**
 * AI 服务配置（cfgs）settings 页域的单一数据源（计划点 6 / 冻结决策四）。
 *
 * 只承载 cfgs 列表状态、加载动作与纯派生选择器；带 toast 与表单态的写操作
 * （新增/编辑/删除/默认模型切换/火宝快捷）随域收口在 settings 页面板组件
 * （AiServiceSettings/DubbingPanel 等），写完后经 load() 刷新本 store，
 * 不出现面板与 store 双份数据。工作台等页外消费点仍走各自原有口径。
 */
export const useAiConfigsStore = defineStore('aiConfigs', () => {
  /** 全量 AI 服务配置（service_type: text/image/video/audio/audio-gen/video-swap） */
  const cfgs = ref<any[]>([])

  /** 拉取全量配置；失败经 toastError 提示（与抽离前 settings 页 loadCfgs 语义一致） */
  async function load() {
    try {
      cfgs.value = await aiConfigAPI.list()
    } catch (e) {
      toastError(e)
    }
  }

  function byType(type: string) {
    return cfgs.value.filter(c => c.service_type === type)
  }
  function countActive(type: string) {
    return byType(type).filter(c => c.is_active).length
  }

  // ===== 默认模型选择 =====
  // 默认解析规则与工作台/后端一致：启用配置中优先级最高者的模型列表首位。
  // defaultModelOf 仅作 isDefaultModel 的内部推导，不对外导出
  function defaultModelOf(type: string) {
    const active = cfgs.value.filter(c => c.service_type === type && c.is_active)
    if (!active.length) return null
    const top = [...active].sort((a, b) => (b.priority || 0) - (a.priority || 0))[0]
    const first = Array.isArray(top.model) ? top.model[0] : null
    return first ? { configId: top.id, model: first } : null
  }
  function isDefaultModel(type: string, c: any, m: string) {
    const d = defaultModelOf(type)
    return !!d && d.configId === c.id && d.model === m
  }

  /** 文本配置选项（video-swap 解析配置下拉等） */
  const textConfigOptions = computed(() => cfgs.value
    .filter(c => c.service_type === 'text')
    .map(c => ({ label: `${c.name || c.provider} (#${c.id})`, value: c.id })))
  /** 配音域：启用语音配置 → 默认配置与默认模型 */
  const activeAudioCfgs = computed(() => cfgs.value.filter(c => c.service_type === 'audio' && c.is_active))
  const defaultAudioCfg = computed(() =>
    [...activeAudioCfgs.value].sort((a, b) => (b.priority || 0) - (a.priority || 0))[0] || null)
  const defaultAudioModel = computed(() => {
    const model = defaultAudioCfg.value?.model
    return Array.isArray(model) ? model[0] : (model || '')
  })
  /** 风格域：参考图提炼的文本配置选项（带首个模型标签） */
  const styleRefTextOptions = computed(() => cfgs.value
    .filter(c => c.service_type === 'text' && c.is_active)
    .map(c => ({ label: `${c.name}${c.model?.[0] ? ` · ${c.model[0]}` : ''}`, value: c.id })))

  return {
    cfgs,
    load,
    byType,
    countActive,
    isDefaultModel,
    textConfigOptions,
    activeAudioCfgs,
    defaultAudioCfg,
    defaultAudioModel,
    styleRefTextOptions,
  }
})
