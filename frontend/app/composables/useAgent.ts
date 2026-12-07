import { toast } from 'vue-sonner'
import { api } from './useApi'
import { toastError } from './useToast'
import { i18n } from './i18n'
import { hasAgentToolCall } from '~/utils/agent-save'

export interface AgentRunOptions {
  /** 成功响应里必须出现的保存结果；缺失说明模型只回复了文字、没有落库，按失败处理 */
  requireTool?: string
  /** 附加到 chat 请求体（如单段重写的 segment_key） */
  extraBody?: Record<string, any>
}

/** 后端按剧本字数与方案单段上限计算覆盖下限；返回未达标的覆盖对象 */
export function coverageShortfall(data: any) {
  const coverage = data?.coverage
  if (!coverage || coverage.ok !== false || !coverage.floor) return null
  return coverage
}

export function useAgent() {
  const running = ref(false)
  const runningType = ref<string | null>(null)

  async function run(type: string, msg: string, dramaId: number, episodeId: number, onDone?: () => void | Promise<void>, model?: string, configId?: number, onSettled?: (ok: boolean) => void | Promise<void>, options: AgentRunOptions = {}) {
    if (running.value) { toast.warning(i18n.global.t('composables.agent.busy')); return }
    running.value = true
    runningType.value = type
    let ok = false
    try {
      const data = await api.post<any>(`/agent/${type}/chat`, {
        message: msg,
        drama_id: dramaId,
        episode_id: episodeId,
        model: model || undefined,
        config_id: configId || undefined,
        ...(options.extraBody || {}),
      })
      if (!hasAgentToolCall(data, options.requireTool)) {
        toast.error(i18n.global.t('composables.agent.noSave'))
        return
      }
      const shortfall = coverageShortfall(data)
      if (shortfall) {
        toast.warning(i18n.global.t('composables.agent.coverageShort', {
          actual: shortfall.actual,
          floor: shortfall.floor,
        }))
      } else {
        toast.success(i18n.global.t('composables.agent.done'))
      }
      await onDone?.()
      ok = true
    } catch (err: any) {
      if (err?.errorCode === 'CREW_PROFILE_CHANGED') {
        toastError(err)
      } else if (type === 'script_rewriter' && (err?.errorCode === 'SCRIPT_VERSION_CONFLICT' || err?.status === 409)) {
        window.dispatchEvent(new CustomEvent('huobao:script-version-conflict', {
          detail: {
            episodeId,
            base_version: Number(options.extraBody?.base_version || 0),
            current_version: Number(err.data?.current_version || 0),
            current_script: String(err.data?.current_script || ''),
          },
        }))
      } else {
        toastError(err)
      }
    } finally {
      running.value = false
      runningType.value = null
      // 失败/超时也要收尾：调用方借此刷新，避免页面停在旧空态
      await onSettled?.(ok)
    }
  }

  return { running, runningType, run }
}
