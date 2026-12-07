<template>
  <Teleport to="body">
    <div class="ctp-root">
      <button v-if="!open" class="ctp-toggle" type="button" @click="open = true">
        诊断日志
        <span v-if="entries.length" class="ctp-badge">{{ entries.length }}</span>
      </button>
      <section v-else class="ctp-panel">
        <header class="ctp-head">
          <strong>生成诊断日志</strong>
          <span class="ctp-hint">{{ entries.length }} 条</span>
          <button class="ctp-btn" type="button" @click="copyAll">{{ copied ? '已复制' : '复制全部' }}</button>
          <button class="ctp-btn" type="button" @click="clearTrace()">清空</button>
          <button class="ctp-btn" type="button" @click="open = false">收起</button>
        </header>
        <div ref="listEl" class="ctp-body">
          <p v-if="!entries.length" class="ctp-empty">还没有记录。点一次「生成」，这里会显示每一步。</p>
          <div v-for="item in entries" :key="item.id" class="ctp-line" :class="{ 'is-bad': /失败|拦截|被挡|错误/.test(item.message) }">
            <span class="ctp-time">{{ item.at }}</span>
            <span class="ctp-scope">{{ item.scope }}</span>
            <span class="ctp-msg">{{ item.message }}</span>
            <span v-if="item.extra" class="ctp-extra">{{ item.extra }}</span>
          </div>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useClientTrace } from '~/composables/useClientTrace'

const { traceLog: entries, clearTrace, traceText } = useClientTrace()
const open = ref(false)
const copied = ref(false)
const listEl = ref(null)

const lastMessage = computed(() => entries.value[entries.value.length - 1]?.message || '')

// 出现失败类记录时自动展开，避免用户不知道日志在哪里
watch(lastMessage, value => {
  if (/失败|拦截|被挡/.test(value)) open.value = true
})

watch(entries, () => {
  nextTick(() => {
    if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight
  })
})

async function copyAll() {
  const text = traceText()
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  copied.value = true
  setTimeout(() => { copied.value = false }, 1500)
}
</script>

<style scoped>
.ctp-root {
  position: fixed;
  left: 12px;
  bottom: 12px;
  z-index: 9999;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.ctp-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(24, 24, 28, 0.9);
  color: #e8e8ea;
  font-size: 12px;
  cursor: pointer;
}
.ctp-badge {
  min-width: 18px;
  padding: 0 4px;
  border-radius: 9px;
  background: #4a90e2;
  color: #fff;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
}
.ctp-panel {
  width: 520px;
  max-width: 92vw;
  height: 320px;
  display: flex;
  flex-direction: column;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(20, 20, 24, 0.96);
  color: #e8e8ea;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.4);
  overflow: hidden;
}
.ctp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 12px;
}
.ctp-hint {
  color: #9aa0a6;
  margin-right: auto;
}
.ctp-btn {
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: #e8e8ea;
  font-size: 11px;
  cursor: pointer;
}
.ctp-body {
  flex: 1;
  overflow-y: auto;
  padding: 6px 10px;
  font-size: 11px;
  line-height: 1.55;
}
.ctp-empty {
  color: #8b9096;
  margin: 8px 0;
}
.ctp-line {
  display: flex;
  gap: 6px;
  padding: 2px 0;
  border-bottom: 1px dashed rgba(255, 255, 255, 0.06);
  word-break: break-all;
}
.ctp-line.is-bad {
  color: #ff9a9a;
}
.ctp-time {
  color: #7f858c;
  flex: none;
}
.ctp-scope {
  color: #6fb3ff;
  flex: none;
}
.ctp-msg {
  flex: 1;
}
.ctp-extra {
  color: #9aa0a6;
  flex: none;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
