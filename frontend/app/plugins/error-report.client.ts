import { reportClientError } from '~/composables/useToast'

/**
 * 未捕获异常回传：界面点按后“没反应/没提示”大多来自这里。
 * 只写后台日志，不打断用户操作。
 */
export default defineNuxtPlugin(() => {
  if (typeof window === 'undefined') return
  window.addEventListener('error', (event) => {
    reportClientError('window-error', event.error || event.message, {
      source: event.filename,
      line: event.lineno,
      column: event.colno,
    })
  })
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('unhandled-rejection', event.reason)
  })
})
