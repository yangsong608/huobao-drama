/**
 * 设置页本地弹窗的返回层与焦点陷阱（6 个自建 dialog 共用一份契约）。
 *
 * - 从 settings.vue 抽出（计划点 5）：打开任一弹窗时压入 useOverlayHistory 返回层，
 *   关闭时弹出；开启后把焦点落到第一个可用控件，Tab 循环限制在弹窗内。
 * - 调用方保留 settingsDialogOpen（哪些弹窗算打开）与 closeSettingsDialogs
 *   （如何全部关闭，含迁移中不可打断的守卫），本组合只管层管理与焦点行为。
 */
import { nextTick, watch } from 'vue'
import { useOverlayHistory } from './useOverlayHistory'

export function useDialogA11y({ settingsDialogOpen, closeSettingsDialogs }) {
  const settingsOverlay = useOverlayHistory(closeSettingsDialogs)

  watch(settingsDialogOpen, (open) => {
    if (open) {
      settingsOverlay.open()
      nextTick(focusFirstDialogControl)
    } else {
      settingsOverlay.close()
    }
  })

  function dialogFocusables(root) {
    if (!root) return []
    // 纯 JS composable：TS 泛型会被当作比较运算，用 JSDoc 显式标注为 HTMLElement
    /** @type {NodeListOf<HTMLElement>} */
    const nodes = root.querySelectorAll('button, a[href], input, select, textarea, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])')
    return Array.from(nodes)
      .filter(el => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true' && el.offsetParent !== null)
  }

  function focusFirstDialogControl() {
    const dialog = document.querySelector('.settings-page .overlay .dialog')
    dialogFocusables(dialog)[0]?.focus()
  }

  function onSettingsDialogKeydown(event) {
    if (event.key !== 'Tab') return
    const focusables = dialogFocusables(event.currentTarget)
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

  return { settingsOverlay, dialogFocusables, focusFirstDialogControl, onSettingsDialogKeydown }
}
