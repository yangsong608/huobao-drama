/**
 * 设置页页签基建：tab 状态、URL 双向同步、访客过滤回退与 roving 键盘导航。
 *
 * - 从 settings.vue 抽出（计划点 5）：页签顺序、深链同步与键盘导航语义不变。
 * - baseTabs 仍按 i18n + 图标构建，访客隐藏主机级页签（GUEST_HIDDEN_TABS）。
 * - onTabChange 是页签懒加载 watch 的注册接口：各面板监听 tab 变化做按需加载，
 *   组件化面板也可以在自己的挂载周期内自加载，两者语义一致。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from '#imports'
import { useI18n } from 'vue-i18n'
import { Cpu, Mic, BookOpen, Languages, MonitorSmartphone, Palette, FileText, Layers, ShieldCheck, Bot, ListOrdered, HardDrive, Plug, RefreshCw } from 'lucide-vue-next'
import { useRemoteRole } from './useRemoteGuest'
import { useViewport } from './useViewport'

const GUEST_HIDDEN_TABS = new Set(['ai', 'storage', 'mcp', 'agents', 'remote'])

const SETTINGS_TABS = ['ai', 'dubbing', 'novel', 'general', 'remote', 'styles', 'rules', 'breakdown', 'pipeline', 'agents', 'queue', 'storage', 'mcp', 'about']

export function useSettingsTabs() {
  const route = useRoute()
  const router = useRouter()
  const { t } = useI18n()
  const remoteRole = useRemoteRole()
  const isGuest = computed(() => remoteRole.role === 'guest')

  const requestedTab = typeof route.query.tab === 'string' ? route.query.tab : ''
  function initialTab() {
    if (SETTINGS_TABS.includes(requestedTab) && !(isGuest.value && GUEST_HIDDEN_TABS.has(requestedTab))) return requestedTab
    return isGuest.value ? 'dubbing' : 'ai'
  }
  const tab = ref(initialTab())
  watch(tab, (value) => {
    if (route.query.tab !== value) router.replace({ query: { ...route.query, tab: value } })
  })
  watch(() => route.query.tab, (value) => {
    const next = typeof value === 'string' ? value : ''
    if (SETTINGS_TABS.includes(next) && !(isGuest.value && GUEST_HIDDEN_TABS.has(next)) && next !== tab.value) tab.value = next
  })
  const baseTabs = computed(() => {
    const tabs = [
      { id: 'ai', label: t('settings.tabs.ai'), icon: Cpu },
      { id: 'dubbing', label: t('settings.tabs.dubbing'), icon: Mic },
      { id: 'novel', label: t('settings.tabs.novel'), icon: BookOpen },
      { id: 'general', label: t('settings.tabs.general'), icon: Languages },
      { id: 'remote', label: t('settings.tabs.remote'), icon: MonitorSmartphone },
      { id: 'styles', label: t('settings.tabs.styles'), icon: Palette },
      { id: 'rules', label: t('settings.tabs.rules'), icon: FileText },
      { id: 'breakdown', label: t('settings.tabs.breakdown'), icon: Layers },
      { id: 'pipeline', label: t('settings.tabs.pipeline'), icon: ShieldCheck },
      { id: 'agents', label: t('settings.tabs.agents'), icon: Bot },
      { id: 'queue', label: t('settings.tabs.queue'), icon: ListOrdered },
      { id: 'storage', label: t('settings.tabs.storage'), icon: HardDrive },
      { id: 'mcp', label: t('settings.tabs.mcp'), icon: Plug },
      { id: 'about', label: t('settings.tabs.about'), icon: RefreshCw },
    ]
    if (!isGuest.value) return tabs
    return tabs.filter(item => !GUEST_HIDDEN_TABS.has(item.id))
  })
  // 深链或角色变化后回到第一个可见页签，URL 不保留隐藏页签
  watch([() => remoteRole.ready, isGuest], () => {
    if (!remoteRole.ready) return
    if (baseTabs.value.some(item => item.id === tab.value)) return
    tab.value = baseTabs.value[0]?.id || 'general'
  }, { immediate: true })

  // ===== 平板：页签 roving tabindex（横向紧凑布局下滚动到当前项） =====
  const { isCompact } = useViewport()
  const navRef = ref(null)

  function onSettingsTabKeydown(event, id) {
    const handled = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']
    if (!handled.includes(event.key)) return
    const items = baseTabs.value
    const index = items.findIndex(item => item.id === id)
    if (index < 0) return
    let next = index
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % items.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length
    else if (event.key === 'Home') next = 0
    else next = items.length - 1
    event.preventDefault()
    const nextId = items[next].id
    tab.value = nextId
    nextTick(() => document.getElementById(`settings-tab-${nextId}`)?.focus())
  }

  function scrollActiveTabIntoView() {
    if (!isCompact.value) return
    void nextTick(() => {
      const active = navRef.value?.querySelector('.nav-item.active')
      active?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
    })
  }

  watch(tab, scrollActiveTabIntoView, { immediate: true })

  // 页签懒加载 watch 注册接口：调用方传入 (activeTabId) => void，返回可停止的 watcher
  function onTabChange(handler) {
    return watch(tab, (value) => handler(value))
  }

  return { tab, baseTabs, isCompact, navRef, onSettingsTabKeydown, onTabChange }
}
