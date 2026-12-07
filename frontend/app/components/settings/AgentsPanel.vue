<template>
  <div class="skills-layout">
    <!-- Agent 左侧 tab 列表 -->
    <aside class="skills-agent-list">
      <div class="skills-agent-title">{{ t('settings.skills.agentList') }}</div>
      <button
        v-for="a in agentDefs"
        :key="a.type"
        :class="['skills-agent-item', { active: agent === a.type }]"
        :disabled="agentSaving"
        @click="selectAgent(a.type)"
      >
        <span class="agent-type-badge">{{ a.icon }}</span>
        <span class="skills-agent-label">{{ a.label }}</span>
        <span v-if="agentSkillCount(a.type) > 0" class="skill-count-badge">{{ agentSkillCount(a.type) }}</span>
      </button>
    </aside>

    <!-- 右侧主区域 -->
    <div class="settings-scroll skills-main">
      <div class="settings-head skills-head">
        <span class="agent-type-badge skills-head-badge">{{ selectedAgentIcon }}</span>
        <div class="skills-head-copy">
          <h2 class="settings-title">{{ selectedAgentLabel }}</h2>
          <div class="dim" style="font-size:12px;margin-top:2px;display:flex;align-items:center;gap:6px">
            {{ selectedAgentType }}
            <span v-if="getAgentCfg(agent) && !getAgentCfg(agent).is_default" class="tag tag-success">{{ t('settings.common.custom') }}</span>
            <span v-else class="tag">{{ t('common.default') }}</span>
          </div>
        </div>
        <button v-if="agentPane === 'skills'" class="btn btn-primary btn-sm ml-auto" @click="startAddSkill">
          <Plus :size="13" /> {{ t('settings.skills.add') }}
        </button>
        <button v-else-if="agentPane === 'knowledge'" class="btn btn-primary btn-sm ml-auto" @click="startAddKnowledge">
          <Plus :size="13" /> {{ t('settings.knowledge.add') }}
        </button>
      </div>

      <CrewProfileVersions :agent="agent" :load-gate="loadGate" />
      <!-- Prompt 面板（子 tab 作为卡片头，与卡片同宽对齐） -->
      <div v-if="agentPane === 'prompt'" class="card agent-card">
        <div class="agent-pane-tabs">
          <div class="agent-pane-tabs-nav">
            <button :class="['agent-pane-tab', { active: agentPane === 'prompt' }]" @click="agentPane = 'prompt'">System Prompt</button>
            <button :class="['agent-pane-tab', { active: agentPane === 'skills' }]" @click="agentPane = 'skills'">
              Skills<template v-if="agentSkillCount(agent) > 0"> ({{ agentSkillCount(agent) }})</template>
            </button>
            <button :class="['agent-pane-tab', { active: agentPane === 'knowledge' }]" @click="agentPane = 'knowledge'">
              {{ t('settings.knowledge.tab') }}<template v-if="agentKnowledgeCount(agent) > 0"> ({{ agentKnowledgeCount(agent) }})</template>
            </button>
          </div>
          <span class="agent-lang-follow dim">
            {{ t('settings.agents.followContentLang', { lang: contentLangLabel }) }}
          </span>
        </div>
        <div class="agent-card-body">
          <label class="field">
            <span class="field-label">System Prompt <span class="dim">({{ t('settings.agents.promptHint', { file: promptFileName }) }})</span>
              <span v-if="agentPromptFallback" class="tag agent-fallback-tag">{{ t('settings.agents.langFallback') }}</span>
            </span>
            <textarea v-model="agentForm.system_prompt" :disabled="!agentPromptReady || agentSaving" class="textarea agent-prompt-input" rows="16" :placeholder="t('settings.agents.promptPlaceholder')" />
          </label>
          <div class="agent-card-foot">
            <button class="btn btn-ghost btn-sm" :disabled="!agentPromptReady || agentSaving" @click="resetAgentPrompt(agent)">{{ t('settings.agents.reset') }}</button>
            <span v-if="agentSaved === agent" class="tag tag-success" style="margin-left:8px">
              <Check :size="10" /> {{ t('common.saved') }}
            </span>
            <button class="btn btn-primary btn-sm ml-auto" :disabled="agentSaving || !agentPromptReady" @click="saveAgentCfg(agent)">
              <Loader2 v-if="agentSaving" :size="12" class="animate-spin" />
              {{ t('common.save') }}
            </button>
          </div>
        </div>
      </div>

      <!-- Skills 面板（子 tab 同为卡片头） -->
      <template v-else-if="agentPane === 'skills'">
        <div class="agent-pane-tabs-wrap card">
          <div class="agent-pane-tabs">
            <div class="agent-pane-tabs-nav">
              <button :class="['agent-pane-tab', { active: agentPane === 'prompt' }]" @click="agentPane = 'prompt'">System Prompt</button>
              <button :class="['agent-pane-tab', { active: agentPane === 'skills' }]" @click="agentPane = 'skills'">
                Skills<template v-if="agentSkillCount(agent) > 0"> ({{ agentSkillCount(agent) }})</template>
              </button>
              <button :class="['agent-pane-tab', { active: agentPane === 'knowledge' }]" @click="agentPane = 'knowledge'">
                {{ t('settings.knowledge.tab') }}<template v-if="agentKnowledgeCount(agent) > 0"> ({{ agentKnowledgeCount(agent) }})</template>
              </button>
            </div>
            <span class="agent-lang-follow dim">
              {{ t('settings.agents.followContentLang', { lang: contentLangLabel }) }}
            </span>
          </div>
        </div>
        <p class="settings-desc" style="margin-top:0">{{ t('settings.skills.desc') }}</p>

        <!-- 无 skill 提示 -->
        <div v-if="!currentSkills.length" class="card skills-empty">
          <div class="skills-empty-icon">
            <FileText :size="24" />
          </div>
          <div class="skills-empty-title">{{ t('settings.skills.emptyTitle') }}</div>
          <div class="skills-empty-desc">{{ t('settings.skills.emptyDesc') }}</div>
        </div>

        <!-- Skill 列表 -->
        <div class="settings-table-scroll" v-else>
        <div class="skill-list">
          <div v-for="s in currentSkills" :key="s.id" class="card skill-card">
            <div class="skill-card-head" @click="toggleSkillEdit(s.id)">
              <FileText :size="14" style="color:var(--accent);flex-shrink:0" />
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;font-size:13px">{{ s.name }}</div>
                <div class="dim" style="font-size:11px">{{ s.description }}</div>
              </div>
              <button class="btn btn-danger btn-icon btn-sm" style="margin-right:4px" @click.stop="skillToDelete = s.id">
                <Trash2 :size="13" />
              </button>
              <ChevronDown :size="14" :style="{ transform: editingSkill === s.id ? 'rotate(180deg)' : '', transition: '0.2s' }" />
            </div>
            <div v-if="editingSkill === s.id" class="skill-card-body">
              <textarea
                v-model="skillContent"
                class="textarea mono skill-content-input"
                rows="20"
                style="font-size:12px;line-height:1.6"
                :placeholder="t('settings.skills.contentPlaceholder')"
              />
              <div class="skill-card-foot">
                <span class="dim" style="font-size:11px">skills/{{ s.id }}/{{ skillFileName }}</span>
                <span v-if="skillContentFallback" class="tag agent-fallback-tag">{{ t('settings.agents.langFallback') }}</span>
                <span v-if="skillSaved === s.id" class="tag tag-success" style="margin-left:8px">
                  <Check :size="10" /> {{ t('common.saved') }}
                </span>
                <button class="btn btn-primary btn-sm ml-auto" :disabled="skillSaving" @click="saveSkill(s.id)">
                  <Loader2 v-if="skillSaving" :size="12" class="animate-spin" />
                  {{ t('common.save') }}
                </button>
              </div>
            </div>
          </div>
        </div>
        </div>
      </template>

      <!-- 知识库面板：只显示分配给当前 Agent 的知识，不做全员共读 -->
      <template v-else>
        <div class="agent-pane-tabs-wrap card">
          <div class="agent-pane-tabs">
            <div class="agent-pane-tabs-nav">
              <button :class="['agent-pane-tab', { active: agentPane === 'prompt' }]" @click="agentPane = 'prompt'">System Prompt</button>
              <button :class="['agent-pane-tab', { active: agentPane === 'skills' }]" @click="agentPane = 'skills'">
                Skills<template v-if="agentSkillCount(agent) > 0"> ({{ agentSkillCount(agent) }})</template>
              </button>
              <button :class="['agent-pane-tab', { active: agentPane === 'knowledge' }]" @click="agentPane = 'knowledge'">
                {{ t('settings.knowledge.tab') }}<template v-if="agentKnowledgeCount(agent) > 0"> ({{ agentKnowledgeCount(agent) }})</template>
              </button>
            </div>
            <span class="agent-lang-follow dim">
              {{ t('settings.agents.followContentLang', { lang: contentLangLabel }) }}
            </span>
          </div>
        </div>
        <p class="settings-desc" style="margin-top:0">{{ t('settings.knowledge.desc') }}</p>

        <div class="knowledge-toolbar">
          <span class="tag">{{ t('settings.knowledge.assignedCount', { n: currentKnowledge.length }) }}</span>
        </div>

        <div v-if="!currentKnowledge.length" class="card skills-empty">
          <div class="skills-empty-icon"><BookOpen :size="24" /></div>
          <div class="skills-empty-title">{{ t('settings.knowledge.emptyTitle') }}</div>
          <div class="skills-empty-desc">{{ t('settings.knowledge.emptyDesc') }}</div>
        </div>

        <div v-else class="knowledge-list">
          <div v-for="k in currentKnowledge" :key="k.id" class="card skill-card">
            <div class="skill-card-head" @click="toggleKnowledgeEdit(k.id)">
              <BookOpen :size="14" style="color:var(--accent);flex-shrink:0" />
              <div style="flex:1;min-width:0">
                <div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  {{ k.name }}
                  <span class="tag mono">{{ k.id }}</span>
                  <span v-if="k.required" class="tag">{{ t('settings.knowledge.required') }}</span>
                  <span v-if="!k.fileExists" class="tag" style="color:var(--danger)">{{ t('settings.knowledge.fileMissing') }}</span>
                </div>
                <div class="dim" style="font-size:11px">{{ k.description }}</div>
              </div>
              <button class="btn btn-ghost btn-sm" @click.stop="unassignKnowledge(k)">{{ t('settings.knowledge.unassign') }}</button>
              <ChevronDown :size="14" :style="{ transform: editingKnowledge === k.id ? 'rotate(180deg)' : '', transition: '0.2s' }" />
            </div>
            <div v-if="editingKnowledge === k.id" class="skill-card-body">
              <div class="knowledge-meta-grid">
                <label class="field">
                  <span class="field-label">{{ t('settings.knowledge.name') }}</span>
                  <input v-model="knowledgeForm.name" class="input" />
                </label>
                <label class="field">
                  <span class="field-label">{{ t('settings.knowledge.description') }}</span>
                  <input v-model="knowledgeForm.description" class="input" />
                </label>
              </div>
              <label class="field">
                <span class="field-label">{{ t('settings.knowledge.content') }} <span class="dim">knowledge/{{ k.id }}.md</span></span>
                <textarea v-model="knowledgeContent" class="textarea mono skill-content-input" rows="20" style="font-size:12px;line-height:1.6" />
              </label>
              <div class="skill-card-foot">
                <label class="dim" style="display:flex;align-items:center;gap:6px;font-size:11px">
                  <input v-model="knowledgeForm.required" type="checkbox" />
                  {{ t('settings.knowledge.required') }}
                </label>
                <span class="dim" style="font-size:11px">{{ (k.agents || []).join('、') }}</span>
                <span v-if="knowledgeSaved === k.id" class="tag tag-success" style="margin-left:8px">
                  <Check :size="10" /> {{ t('common.saved') }}
                </span>
                <button class="btn btn-primary btn-sm ml-auto" :disabled="knowledgeSaving" @click="saveKnowledgeItem(k.id)">
                  <Loader2 v-if="knowledgeSaving" :size="12" class="animate-spin" />
                  {{ t('common.save') }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div v-if="unassignedKnowledge.length" class="knowledge-unassigned">
          <div class="settings-desc" style="margin:0 0 6px;font-weight:600">{{ t('settings.knowledge.unassignedTitle') }}</div>
          <div v-for="k in unassignedKnowledge" :key="k.id" class="knowledge-assign-row">
            <BookOpen :size="13" style="color:var(--muted);flex-shrink:0" />
            <div style="flex:1;min-width:0">
              <div style="font-weight:600;font-size:12.5px">{{ k.name }} <span class="tag mono">{{ k.id }}</span></div>
              <div class="dim" style="font-size:11px">{{ k.description }}</div>
            </div>
            <button class="btn btn-sm" @click="assignKnowledge(k)">{{ t('settings.knowledge.assign') }}</button>
            <button class="btn btn-danger btn-icon btn-sm" :title="t('settings.knowledge.delete')" @click="deleteKnowledgeItem(k)"><Trash2 :size="13" /></button>
          </div>
        </div>
      </template>
    </div>
    </div>

    <!-- Add Skill Dialog -->
    <div v-if="addSkillDialog" class="overlay" @click.self="addSkillDialog = false">
      <form class="dialog skill-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-skill-title" @submit.prevent="confirmAddSkill" @keydown="onSettingsDialogKeydown">
        <div class="dialog-head">
          <div class="dialog-title" id="settings-skill-title">{{ t('settings.skills.addTitle', { agent: selectedAgentLabel }) }}</div>
        </div>
        <div class="dialog-body skill-dialog-body">
          <label class="field">
            <span class="field-label">{{ t('settings.skills.dirName') }} <span class="dim">({{ t('settings.skills.dirNameHint') }})</span></span>
            <input v-model="newSkillForm.id" class="input" :placeholder="t('settings.skills.dirNamePlaceholder')" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('settings.skills.name') }}</span>
            <input v-model="newSkillForm.name" class="input" :placeholder="t('settings.skills.namePlaceholder')" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('settings.skills.description') }}</span>
            <input v-model="newSkillForm.description" class="input" :placeholder="t('settings.skills.descPlaceholder')" />
          </label>
        </div>
        <div class="dialog-foot">
          <button type="button" class="btn" @click="addSkillDialog = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary" :disabled="!newSkillForm.id">{{ t('settings.skills.create') }}</button>
        </div>
      </form>
    </div>

    <!-- Add Knowledge Dialog -->
    <div v-if="knowledgeDialog" class="overlay" @click.self="knowledgeDialog = false">
      <form class="dialog skill-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-knowledge-title" @submit.prevent="confirmAddKnowledge" @keydown="onSettingsDialogKeydown">
        <div class="dialog-head">
          <div class="dialog-title" id="settings-knowledge-title">{{ t('settings.knowledge.addTitle', { agent: selectedAgentLabel }) }}</div>
        </div>
        <div class="dialog-body skill-dialog-body">
          <label class="field">
            <span class="field-label">{{ t('settings.knowledge.id') }} <span class="dim">{{ t('settings.knowledge.idHint') }}</span></span>
            <input v-model="knowledgeDraft.id" class="input mono" placeholder="my-short-drama-rules" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('settings.knowledge.name') }}</span>
            <input v-model="knowledgeDraft.name" class="input" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('settings.knowledge.description') }}</span>
            <input v-model="knowledgeDraft.description" class="input" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('settings.knowledge.content') }}</span>
            <textarea v-model="knowledgeDraft.content" class="textarea" rows="8" />
          </label>
        </div>
        <div class="dialog-foot">
          <button type="button" class="btn" @click="knowledgeDialog = false">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn btn-primary" :disabled="!knowledgeDraft.id || knowledgeCreating">{{ t('settings.knowledge.create') }}</button>
        </div>
      </form>
    </div>

    <ConfirmDialog
      :open="!!skillToDelete"
      :title="t('settings.skillDelete.title')"
      :message="t('settings.skillDelete.message', { id: skillToDelete })"
      :loading="deletingSkill"
      @confirm="confirmDelSkill"
      @cancel="skillToDelete = null"
    />
</template>

<script setup>
// ===== Agent 配置面板（Prompt / Skills / 专用知识库）=====
// 自 settings.vue 组件化迁出（计划点 6b）：选中 Agent 由页内 selectedAgent 以 prop 传入，
// 页签入口挂载即自加载；弹窗开关由页内持有（closeSettingsDialogs 访客返回层需要），
// 经 v-model 双向同步；编辑语言经 settingsEditLang provide 注入（跟随内容语言，只读）
import { Plus, FileText, ChevronDown, Check, Loader2, Trash2, BookOpen } from 'lucide-vue-next'
import { promptAPI, skillsAPI, knowledgeAPI } from '~/composables/useApi'
import { toast } from 'vue-sonner'
import { toastError } from '~/composables/useToast'
import { useI18n } from 'vue-i18n'
import CrewProfileVersions from './CrewProfileVersions.vue'

const props = defineProps({
  /** 当前选中的 Agent type（页内 selectedAgent 的只读投影） */
  agent: { type: String, required: true },
  /** 角色/访客门禁（remoteRole.ready && !isGuest）：未就绪不发起请求 */
  loadGate: { type: Boolean, default: false },
  /** Add Skill 弹窗开关（页内持有，双向同步） */
  addSkillOpen: { type: Boolean, default: false },
  /** Add Knowledge 弹窗开关（页内持有，双向同步） */
  knowledgeOpen: { type: Boolean, default: false },
})
const emit = defineEmits(['select', 'update:addSkillOpen', 'update:knowledgeOpen'])
// 弹窗开关的页内持有态：可写 computed 转发为 update 事件，模板与处理函数沿用原名
const addSkillDialog = computed({
  get: () => props.addSkillOpen,
  set: v => emit('update:addSkillOpen', v),
})
const knowledgeDialog = computed({
  get: () => props.knowledgeOpen,
  set: v => emit('update:knowledgeOpen', v),
})

const { t } = useI18n()
// Agent/Skill 编辑语言 = 全局内容语言的只读镜像（改语言请到「通用」页，切换后整页刷新）
const { editLang, contentLangLabel } = inject('settingsEditLang')
// 弹窗键盘导航（Tab 陷阱等）由页内 useDialogA11y 持有，经 provide 注入到各迁出面板
const onSettingsDialogKeydown = inject('settingsDialogKeydown')

// ===== Agent Configs =====
const agentCfgs = ref([])
const agentPane = ref('prompt')   // 右侧子 tab：prompt | skills
const agentSaving = ref(false)
const agentSaved = ref(null)
const agentForm = reactive({ system_prompt: '' })
const agentPromptReady = ref(false)
let promptSequence = 0

const directory = ref([])
const agentDefs = computed(() => directory.value.map(item => ({ type: item.type, label: item.name, icon: item.name.slice(0, 1) })))

function getAgentCfg(type) {
  return agentCfgs.value.find(a => a.agent_type === type)
}

const selectedAgentType = computed(() => props.agent)
const selectedAgentLabel = computed(() => agentDefs.value.find(a => a.type === props.agent)?.label || '')
const selectedAgentIcon = computed(() => agentDefs.value.find(a => a.type === props.agent)?.icon || '')

async function loadAgents() {
  try {
    const [configs, catalog] = await Promise.all([promptAPI.list(), promptAPI.directory()])
    agentCfgs.value = configs
    directory.value = catalog.executors
  }
  catch (e) { toastError(e) }
}

async function loadAgentPrompt(type) {
  if (agentSaving.value) return
  const sequence = ++promptSequence
  const language = editLang.value
  agentPromptReady.value = false
  agentForm.system_prompt = ''
  agentPromptFallback.value = false
  agentSaved.value = null
  if (!props.loadGate) return
  try {
    const cfg = await promptAPI.get(type, language)
    if (sequence === promptSequence && props.agent === type && editLang.value === language) {
      agentForm.system_prompt = cfg.system_prompt || ''
      agentPromptFallback.value = language !== 'zh' && !!cfg.is_default
      agentPromptReady.value = true
    }
  } catch (e) { if (sequence === promptSequence) toastError(e) }
}

async function resetAgentPrompt(type) {
  if (agentSaving.value || !agentPromptReady.value || type !== props.agent) return
  const language = editLang.value
  agentSaving.value = true
  try {
    await promptAPI.reset(type, language)
    await loadAgents()
    agentSaving.value = false
    await loadAgentPrompt(props.agent)
    toast.success(t('settings.agents.promptReset'))
  } catch (e) { toastError(e) }
  finally { agentSaving.value = false }
}

async function saveAgentCfg(type) {
  if (agentSaving.value || !agentPromptReady.value || type !== props.agent) return
  const language = editLang.value
  const systemPrompt = agentForm.system_prompt
  ++promptSequence
  agentSaving.value = true
  agentSaved.value = null
  try {
    await promptAPI.update(type, {
      system_prompt: systemPrompt,
    }, language)
    await loadAgents()
    if (props.agent === type && editLang.value === language) {
      agentPromptFallback.value = false
      agentSaved.value = type
    }
    toast.success(t('settings.agents.saved', { agent: agentDefs.value.find(a => a.type === type)?.label }))
    setTimeout(() => { if (agentSaved.value === type) agentSaved.value = null }, 3000)
  } catch (e) {
    toastError(e)
  } finally {
    agentSaving.value = false
    if (props.agent !== type || editLang.value !== language) await loadAgentPrompt(props.agent)
  }
}

// ===== Skills =====
const allSkills = ref([])   // { id, name, description }[]
const editingSkill = ref(null)
const skillContent = ref('')
const skillSaving = ref(false)
const skillSaved = ref(null)
const newSkillForm = reactive({ id: '', name: '', description: '' })

// ===== Agent 配置：prompt/skill 编辑的语言版本（只读跟随内容语言） =====
const agentPromptFallback = ref(false)   // 当前语言无独立 prompt 文件，展示的是回退内容
const skillContentFallback = ref(false)  // 同上，skill 编辑器
const promptFileName = computed(() => `workspace/prompts/${props.agent}${editLang.value !== 'zh' ? `.${editLang.value}` : ''}.md`)
const skillFileName = computed(() => `SKILL${editLang.value !== 'zh' ? `.${editLang.value}` : ''}.md`)

// agent type 用下划线（script_rewriter），skill 目录按 Mastra 规范用连字符（script-rewriter）
const skillDirOf = (type) => type.replace(/_/g, '-')
const skillBelongsTo = (skillId, type) => {
  const dir = skillDirOf(type)
  return skillId === dir || skillId.startsWith(dir + '/')
}

function agentSkillCount(type) {
  return allSkills.value.filter(s => skillBelongsTo(s.id, type)).length
}

const currentSkills = computed(() =>
  allSkills.value.filter(s => skillBelongsTo(s.id, props.agent))
)

async function loadAllSkills() {
  try { allSkills.value = await skillsAPI.list(editLang.value) }
  catch (e) { toastError(e) }
}

async function selectAgent(type) {
  if (props.agent !== type) {
    // 页内 selectedAgent 更新 → prop 回流 → 下方 watch 清空展开项并重载提示词
    emit('select', type)
    return
  }
  // 重复点击当前 Agent：按既有语义重载提示词
  await loadAgentPrompt(type)
}

function startAddSkill() {
  newSkillForm.id = ''
  newSkillForm.name = ''
  newSkillForm.description = ''
  addSkillDialog.value = true
}

async function confirmAddSkill() {
  if (!newSkillForm.id) return
  const skillId = `${skillDirOf(props.agent)}/${newSkillForm.id}`
  try {
    await skillsAPI.create({ id: skillId, name: newSkillForm.name, description: newSkillForm.description })
    addSkillDialog.value = false
    await loadAllSkills()
    toast.success(t('settings.skills.created'))
  } catch (e) {
    toastError(e)
  }
}

const skillToDelete = ref(null)
const deletingSkill = ref(false)

async function confirmDelSkill() {
  const id = skillToDelete.value
  if (!id) return
  try {
    deletingSkill.value = true
    await skillsAPI.del(id)
    if (editingSkill.value === id) editingSkill.value = null
    await loadAllSkills()
    skillToDelete.value = null
    toast.success(t('index.deleted'))
  } catch (e) {
    toastError(e)
  } finally {
    deletingSkill.value = false
  }
}

async function toggleSkillEdit(id) {
  if (editingSkill.value === id) { editingSkill.value = null; return }
  try {
    const res = await skillsAPI.get(id, editLang.value)
    skillContent.value = res.content
    skillContentFallback.value = editLang.value !== 'zh' && !!res.is_default
    skillSaved.value = null
    editingSkill.value = id
  } catch (e) { toastError(e) }
}

async function saveSkill(id) {
  skillSaving.value = true
  skillSaved.value = null
  try {
    await skillsAPI.update(id, skillContent.value, editLang.value)
    await loadAllSkills()
    skillContentFallback.value = false
    skillSaved.value = id
    toast.success(t('common.saved'))
    setTimeout(() => { if (skillSaved.value === id) skillSaved.value = null }, 3000)
  } catch (e) {
    toastError(e)
  } finally {
    skillSaving.value = false
  }
}

// ===== Agent 专用知识库 =====
const knowledgeItems = ref([])
const editingKnowledge = ref(null)
const knowledgeContent = ref('')
const knowledgeSaving = ref(false)
const knowledgeSaved = ref(null)
const knowledgeForm = reactive({ name: '', description: '', required: true })

const currentKnowledge = computed(() =>
  knowledgeItems.value.filter(item => (item.agents || []).includes(props.agent))
)
const unassignedKnowledge = computed(() =>
  knowledgeItems.value.filter(item => !(item.agents || []).includes(props.agent))
)

function agentKnowledgeCount(type) {
  return knowledgeItems.value.filter(item => (item.agents || []).includes(type)).length
}

async function loadKnowledge() {
  try { knowledgeItems.value = await knowledgeAPI.list(editLang.value) }
  catch (e) { toastError(e) }
}

async function toggleKnowledgeEdit(id) {
  if (editingKnowledge.value === id) { editingKnowledge.value = null; return }
  try {
    const item = await knowledgeAPI.get(id, editLang.value)
    knowledgeContent.value = item.content || ''
    knowledgeForm.name = item.name || ''
    knowledgeForm.description = item.description || ''
    knowledgeForm.required = item.required !== false
    knowledgeSaved.value = null
    editingKnowledge.value = id
  } catch (e) { toastError(e) }
}

async function saveKnowledgeItem(id) {
  if (knowledgeSaving.value) return
  knowledgeSaving.value = true
  knowledgeSaved.value = null
  try {
    await knowledgeAPI.update(id, {
      name: knowledgeForm.name,
      description: knowledgeForm.description,
      required: knowledgeForm.required,
      content: knowledgeContent.value,
    }, editLang.value)
    await loadKnowledge()
    knowledgeSaved.value = id
    toast.success(t('common.saved'))
    setTimeout(() => { if (knowledgeSaved.value === id) knowledgeSaved.value = null }, 3000)
  } catch (e) {
    toastError(e)
  } finally {
    knowledgeSaving.value = false
  }
}

async function assignKnowledge(item) {
  try {
    await knowledgeAPI.setAgents(item.id, [...new Set([...(item.agents || []), props.agent])])
    await loadKnowledge()
    toast.success(t('settings.knowledge.assign'))
  } catch (e) { toastError(e) }
}

const CRITICAL_KNOWLEDGE_AGENTS = new Set(['storyboard_director', 'storyboard_auditor', 'prompt_generator'])

async function unassignKnowledge(item) {
  const remainingRequired = currentKnowledge.value.filter(entry => entry.required && entry.id !== item.id).length
  if (CRITICAL_KNOWLEDGE_AGENTS.has(props.agent) && item.required && remainingRequired === 0) {
    if (!window.confirm('取消后该 Agent 将没有必读知识库，拆分/校验/提示词会被阻断。继续？')) return
  }
  try {
    await knowledgeAPI.setAgents(item.id, (item.agents || []).filter(agent => agent !== props.agent))
    if (editingKnowledge.value === item.id) editingKnowledge.value = null
    await loadKnowledge()
    toast.success(t('settings.knowledge.unassign'))
  } catch (e) { toastError(e) }
}

const knowledgeCreating = ref(false)
const knowledgeDraft = reactive({ id: '', name: '', description: '', content: '' })
let directorySequence = 0

async function loadDirectoryContent(language) {
  const sequence = ++directorySequence
  const [skills, knowledge] = await Promise.all([
    skillsAPI.list(language),
    knowledgeAPI.list(language),
  ])
  if (sequence !== directorySequence || language !== editLang.value || !props.loadGate) return
  allSkills.value = skills
  knowledgeItems.value = knowledge
}

function startAddKnowledge() {
  knowledgeDraft.id = ''
  knowledgeDraft.name = ''
  knowledgeDraft.description = ''
  knowledgeDraft.content = ''
  knowledgeDialog.value = true
}

async function confirmAddKnowledge() {
  if (!knowledgeDraft.id || knowledgeCreating.value) return
  knowledgeCreating.value = true
  try {
    await knowledgeAPI.create({
      id: knowledgeDraft.id,
      name: knowledgeDraft.name,
      description: knowledgeDraft.description,
      content: knowledgeDraft.content,
      agents: [props.agent],
      required: true,
      enabled: true,
    })
    knowledgeDialog.value = false
    await loadKnowledge()
    toast.success(t('settings.knowledge.created'))
  } catch (e) {
    toastError(e)
  } finally {
    knowledgeCreating.value = false
  }
}

async function deleteKnowledgeItem(item) {
  if (!window.confirm(t('settings.knowledge.deleteConfirm', { name: item.name }))) return
  try {
    await knowledgeAPI.del(item.id)
    if (editingKnowledge.value === item.id) editingKnowledge.value = null
    await loadKnowledge()
    toast.success(t('index.deleted'))
  } catch (e) { toastError(e) }
}

watch(() => [props.agent, editLang.value, props.loadGate], ([type]) => {
  if (!type) return
  editingSkill.value = null
  editingKnowledge.value = null
  void loadAgentPrompt(type)
  ++directorySequence
  allSkills.value = []
  knowledgeItems.value = []
  addSkillDialog.value = false
  knowledgeDialog.value = false
  if (props.loadGate) {
    void loadAgents()
    void loadDirectoryContent(editLang.value).catch(toastError)
  }
}, { immediate: true, flush: 'sync' })

// 页签入口挂载即自加载（访客/角色未就绪不发起请求，门禁由 loadGate 传入）

defineExpose({ loadAgents, loadAllSkills, loadKnowledge, loadAgentPrompt })
</script>

<style scoped>
/* 随组件迁出的设置页 scoped 样式：页内通用类在本组件内复制一份（子组件不继承父页 scope）；
   .btn/.card/.dialog/.overlay/.tag/.input/.textarea 等全局类来自 assets/studio.css，无需复制 */

.settings-scroll { height: 100%; overflow-y: auto; padding: 20px 28px 48px; animation: fadeUp 0.3s var(--ease-out); }
.settings-scroll > .card + .card { margin-top: 14px; }
.settings-scroll > * { max-width: 1080px; margin-left: auto; margin-right: auto; }
.settings-head { margin-bottom: 20px; }
.settings-title { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
.settings-desc { font-size: 13px; color: var(--text-2); margin-top: 6px; }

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

/* Dialogs */
.skill-dialog { width: 440px; }
.skill-dialog-body { display: flex; flex-direction: column; gap: 12px; }

@media (max-width: 900px) {
  .settings-scroll { padding: 16px; }
  .skills-layout { flex-direction: column; overflow: hidden; height: 100%; }
  .skills-agent-list {
    flex: 0 0 auto;
    width: auto; flex-direction: row; overflow-x: auto;
    border-right: none; border-bottom: 1px solid var(--border); padding: 8px 10px;
  }
  .skills-agent-title { flex: 0 0 auto; align-self: center; white-space: nowrap; }
  .skills-agent-item { width: auto; flex: 0 0 auto; white-space: nowrap; }
  .skills-agent-label { flex: none; }
  .agent-pane-tabs { flex-wrap: wrap; }
  .agent-pane-tabs-nav { max-width: 100%; }
  .agent-pane-tab { padding-inline: 10px; }
  .skills-main { flex: 1; min-height: 0; height: auto; }
  .settings-table-scroll { overflow-x: auto; overscroll-behavior-x: contain; -webkit-overflow-scrolling: touch; }
  .skill-dialog {
    width: calc(100vw - 32px);
    max-height: calc(var(--app-vvh, 100dvh) - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 24px);
  }
}
</style>
