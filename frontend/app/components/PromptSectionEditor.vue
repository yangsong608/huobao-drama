<template>
  <div class="prompt-editor">
    <div class="prompt-editor-head">
      <span class="prompt-editor-title">{{ copy.title }}</span>
      <span class="prompt-editor-hint">{{ copy.hint }}</span>
    </div>

    <section v-if="bracketFormat" class="prompt-section">
      <div class="prompt-section-head"><b>1</b><span>信息头（机位 · 时长 · 轴线 · 画面内 · 道具）</span></div>
      <textarea
        class="textarea prompt-section-input"
        rows="2"
        :value="bracketHeader"
        placeholder="【信息头】S01-01｜固定机位…"
        @input="onHeaderInput($event.target.value)"
        @blur="onBlurCommit"
      />
    </section>

    <template v-else-if="!freeformFormat">
      <section class="prompt-section">
        <div class="prompt-section-head"><b>1</b><span>{{ copy.cast }}</span><em>@</em></div>
        <MentionTextarea
          :model-value="castText"
          :options="options"
          :rows="1"
          input-class="textarea prompt-section-input"
          :placeholder="copy.castPlaceholder"
          @update:model-value="onCastInput"
          @commit="onBlurCommit"
        />
      </section>

      <section class="prompt-section">
        <div class="prompt-section-head"><b>2</b><span>{{ copy.scene }}</span><em>@</em></div>
        <MentionTextarea
          :model-value="sceneText"
          :options="options"
          :rows="1"
          input-class="textarea prompt-section-input"
          :placeholder="copy.scenePlaceholder"
          @update:model-value="onSceneInput"
          @commit="onBlurCommit"
        />
      </section>
    </template>

    <section class="prompt-section">
      <div class="prompt-section-head"><b>{{ bracketFormat ? 2 : (freeformFormat ? 1 : 3) }}</b><span>{{ copy.blocking }}</span><em>@</em></div>
      <MentionTextarea
        :model-value="blocking"
        :options="options"
        :rows="3"
        input-class="textarea prompt-section-input"
        :placeholder="copy.blockingPlaceholder"
        @update:model-value="onBlockingInput"
        @commit="onBlurCommit"
      />
    </section>

    <section class="prompt-section">
      <div class="prompt-section-head">
        <b>{{ bracketFormat ? 3 : (freeformFormat ? 2 : 4) }}</b><span>{{ copy.segments }}</span>
        <button type="button" class="btn btn-sm prompt-add-segment" @click="addSegment">{{ copy.addSegment }}</button>
      </div>
      <div class="prompt-segment-list">
        <div v-for="(segment, index) in segments" :key="segment.id" class="prompt-segment">
          <div class="prompt-segment-time">
            <span class="prompt-segment-range">{{ fmt(segment.start) }}–{{ fmt(segment.end) }}s</span>
            <span class="prompt-segment-duration">{{ fmt(segmentDuration(segment)) }}s</span>
            <button type="button" class="btn btn-sm prompt-segment-step" :title="copy.shorten" @click="adjustSegment(index, -0.5)">−</button>
            <button type="button" class="btn btn-sm prompt-segment-step" :title="copy.lengthen" @click="adjustSegment(index, 0.5)">＋</button>
          </div>
          <MentionTextarea
            :model-value="segment.text"
            :options="options"
            :rows="2"
            input-class="textarea prompt-section-input prompt-segment-input"
            :placeholder="copy.segmentPlaceholder"
            @update:model-value="value => onSegmentInput(index, value)"
            @commit="onBlurCommit"
          />
          <button
            v-if="segments.length > 1"
            type="button"
            class="btn btn-sm prompt-segment-remove"
            :title="copy.removeSegment"
            @click="removeSegment(index)"
          >×</button>
        </div>
      </div>
      <div class="prompt-segment-foot">
        <span class="prompt-total">{{ copy.total }} <b>{{ fmt(totalDuration) }}s</b></span>
        <label class="prompt-lock">
          <input v-model="lockTotal" type="checkbox" />
          {{ copy.lockTotal }}
        </label>
        <button type="button" class="btn btn-sm" @click="evenSegments">{{ copy.even }}</button>
        <button type="button" class="btn btn-sm" @click="fitDialogue">{{ copy.fitDialogue }}</button>
        <span v-if="segmentWarning" class="prompt-segment-warning">{{ segmentWarning }}</span>
      </div>
    </section>

    <section v-if="negative.trim() || !freeformFormat" class="prompt-section">
      <div class="prompt-section-head"><b>{{ bracketFormat ? 4 : (freeformFormat ? 3 : 5) }}</b><span>{{ copy.negative }}</span><em>{{ copy.negativeHint }}</em></div>
      <MentionTextarea
        :model-value="negative"
        :options="options"
        :rows="2"
        input-class="textarea prompt-section-input"
        :placeholder="copy.negativePlaceholder"
        @update:model-value="onNegativeInput"
        @commit="onBlurCommit"
      />
    </section>
    <div v-if="sound.trim()" class="prompt-sound-note">{{ copy.soundLocked }}</div>

    <details class="prompt-raw">
      <summary>{{ copy.raw }}</summary>
      <pre>{{ rendered }}</pre>
    </details>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MentionTextarea from '~/components/MentionTextarea.vue'
import { isCueLine } from '~/utils/prompt-cue-lines.js'

const props = defineProps({
  modelValue: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  duration: { type: Number, default: 10 },
})
const emit = defineEmits(['update:modelValue', 'commit', 'duration'])
const { locale } = useI18n()

const COPY = {
  zh: {
    title: '视频提示词',
    hint: '固定分区；停止输入约 0.7 秒或失焦自动保存，Ctrl/Cmd+Enter 立即保存；@/# 可插入资产。',
    cast: '出场人物', castPlaceholder: '只写画内人物，如 @唐大奕',
    scene: '场景', scenePlaceholder: '如 @邓州小饭馆',
    blocking: '画面调度', blockingPlaceholder: '画面左是谁、右边是谁、过谁的肩、背景窗/门/桌在哪；动作起点：…；动作终点：…',
    segments: '时间帧分段', addSegment: '添加分段', removeSegment: '删除本段',
    segmentPlaceholder: '这一段的画面与台词/旁白',
    shorten: '缩短 0.5 秒', lengthen: '延长 0.5 秒',
    total: '总时长', lockTotal: '锁定总时长', even: '均分', fitDialogue: '按台词分配',
    sound: '声音', soundHint: 'BGM / 环境声 / 群众声', soundPlaceholder: 'BGM：轻快市井弦乐；环境声：清晨街市底噪；群众声：人群嘈杂与叫卖，无清晰台词',
    soundLocked: '声音由第四步按场景/剧情统一设计，这里只读保留；编辑其他分区不会丢失。',
    negative: '负面约束', negativeHint: '默认约束可删改',
    negativePlaceholder: '只出现画内人物；不换脸/换装/加人；不生成字幕；不出现与项目时代、地域和设定冲突的物品、服装、文字和标识',
    raw: '查看渲染原文',
    minMax: '每段 1–6 秒；总时长受当前模式和模型上限约束。',
  },
  en: {
    title: 'Video prompt',
    hint: 'Fixed sections; auto-saves about 0.7s after typing stops or on blur, Ctrl/Cmd+Enter saves now; @/# inserts assets.',
    cast: 'On-screen cast', castPlaceholder: 'On-screen characters only, e.g. @Tang Yi',
    scene: 'Scene', scenePlaceholder: 'e.g. @Dengzhou tavern',
    blocking: 'Blocking', blockingPlaceholder: 'Who is screen-left/right, over whose shoulder, window/door/table; action start/end',
    segments: 'Time segments', addSegment: 'Add segment', removeSegment: 'Remove segment',
    segmentPlaceholder: 'Action and dialogue/narration for this segment',
    shorten: 'Shorten 0.5s', lengthen: 'Lengthen 0.5s',
    total: 'Total', lockTotal: 'Lock total', even: 'Even', fitDialogue: 'Fit dialogue',
    sound: 'Sound', soundHint: 'BGM / ambience / crowd', soundPlaceholder: 'BGM: light marketplace strings; ambience: morning street bed; crowd: indistinct chatter and calls',
    soundLocked: 'Sound is designed in step 4 by scene/plot; it is preserved read-only here and not lost when editing other sections.',
    negative: 'Negative constraints', negativeHint: 'Defaults can be edited',
    negativePlaceholder: 'Only listed cast; no face/costume/extra people; no subtitles; no modern items',
    raw: 'Show rendered prompt',
    minMax: 'Each segment 1–6s; total is bounded by mode and model limit.',
  },
  ja: {
    title: '動画プロンプト',
    hint: '固定セクション。入力停止から約0.7秒またはフォーカスを外すと自動保存、Ctrl/Cmd+Enter ですぐ保存、@/# で素材を挿入。',
    cast: '登場人物', castPlaceholder: '画面内の人物のみ、例 @唐奕',
    scene: 'シーン', scenePlaceholder: '例 @鄧州の小さな食堂',
    blocking: '画面演出', blockingPlaceholder: '画面左/右、誰の肩越し、窓/扉/机の位置；動作開始：…；動作終了：…',
    segments: '時間セグメント', addSegment: 'セグメント追加', removeSegment: 'このセグメントを削除',
    segmentPlaceholder: 'この区間の画面と台詞/ナレーション',
    shorten: '0.5秒短く', lengthen: '0.5秒長く',
    total: '合計', lockTotal: '合計を固定', even: '均等', fitDialogue: '台詞に合わせる',
    sound: '音響', soundHint: 'BGM / 環境音 / 群衆音', soundPlaceholder: 'BGM：軽快な市場の弦楽；環境音：朝の街の底音；群衆音：不明瞭な話し声と呼び声',
    soundLocked: '音響は第4ステップでシーン/物語単位に設計されます。ここでは読み取り専用で保持され、他のセクションを編集しても失われません。',
    negative: 'ネガティブ制約', negativeHint: '既定値は編集可',
    negativePlaceholder: '画面内の人物のみ、顔/衣装/人数を変えない、字幕なし、現代物品なし',
    raw: 'レンダリング原文を表示',
    minMax: '各セグメント 1–6 秒。合計はモードとモデル上限に従います。',
  },
  ko: {
    title: '비디오 프롬프트',
    hint: '고정 섹션; 입력을 멈추고 약 0.7초 후 또는 포커스를 벗어나면 자동 저장, Ctrl/Cmd+Enter는 즉시 저장, @/#로 자산 삽입.',
    cast: '화면 인물', castPlaceholder: '화면에 나오는 인물만, 예 @탕이',
    scene: '장면', scenePlaceholder: '예 @덩저우 작은 식당',
    blocking: '화면 연출', blockingPlaceholder: '화면 왼쪽/오른쪽, 누구 어깨 너머, 창/문/책상 위치; 동작 시작: …; 동작 끝: …',
    segments: '시간 구간', addSegment: '구간 추가', removeSegment: '이 구간 삭제',
    segmentPlaceholder: '이 구간의 화면과 대사/내레이션',
    shorten: '0.5초 줄이기', lengthen: '0.5초 늘리기',
    total: '총 길이', lockTotal: '총 길이 고정', even: '균등', fitDialogue: '대사에 맞춤',
    sound: '사운드', soundHint: 'BGM / 환경음 / 군중 소리', soundPlaceholder: 'BGM: 경쾌한 시장 현악; 환경음: 아침 거리 배경음; 군중 소리: 불분명한 대화와 외침',
    soundLocked: '사운드는 4단계에서 장면/서사 단위로 설계됩니다. 여기서는 읽기 전용으로 유지되며 다른 섹션을 편집해도 사라지지 않습니다.',
    negative: '네거티브 제약', negativeHint: '기본값 편집 가능',
    negativePlaceholder: '화면 인물만, 얼굴/의상/인원 변경 금지, 자막 금지, 현대 물품 금지',
    raw: '렌더링 원문 보기',
    minMax: '구간당 1–6초; 총 길이는 모드와 모델 한도에 따릅니다.',
  },
}

const copy = computed(() => COPY[locale.value] || COPY.zh)

const castText = ref('')
const sceneText = ref('')
const blocking = ref('')
const sound = ref('')
const negative = ref('')
const segments = ref([])
const unrecognized = ref([])
// 【口播｜口播约 X 秒｜贯穿全镜 0.0–D 秒】… 是系统确定性写进审定稿的合同行，
// 行内的 "0.0–D 秒" 是说明文字、不是时间帧标记。必须整行原样保留，
// 否则会被 INLINE_TIME_RE 切成「截断的调度文字 + 一条 0–D 的重复时间帧」，
// 造成同句台词出现两遍、两个 0 起时间帧、时长被重复累加。
const cueLines = ref([])
// AI 定稿用【信息头】/【画面调度】/【时间帧】/【负面约束】分区，和人工稿的
// 「出场人物：…｜场景：…」不同。记住来源格式与原文，保证读入即写出；否则
// 仅仅查看/失焦就会把干净的 AI 稿重排一遍，写成一条新的人工修订。
const sourceText = ref('')
const bracketFormat = ref(false)
const freeformFormat = ref(false)
const bracketHeader = ref('')
const origCast = ref('')
const origScene = ref('')
const lockTotal = ref(true)
const segmentWarning = ref('')
const dirty = ref(false)
let nextSegmentId = 1
let autoSaveTimer = null
function cancelAutoSave() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer)
  autoSaveTimer = null
}
function scheduleAutoSave() {
  cancelAutoSave()
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    commitAll()
  }, 700)
}

const timeUnit = computed(() => {
  if (locale.value === 'en') return 's'
  if (locale.value === 'ko') return '초'
  return '秒'
})
const headerLabels = computed(() => {
  if (locale.value === 'en') return { cast: 'Characters', scene: 'Scene', blocking: 'Blocking', sound: 'Sound', negative: 'Negative constraints', none: 'None', unspecified: 'Unspecified' }
  if (locale.value === 'ja') return { cast: '登場人物', scene: 'シーン', blocking: '画面演出', sound: '音響', negative: 'ネガティブ制約', none: 'なし', unspecified: '未指定' }
  if (locale.value === 'ko') return { cast: '등장인물', scene: '장면', blocking: '화면 연출', sound: '사운드', negative: '네거티브 제약', none: '없음', unspecified: '미지정' }
  return { cast: '出场人物', scene: '场景', blocking: '画面调度', sound: '声音', negative: '负面约束', none: '无', unspecified: '未指定' }
})

const defaultNegative = computed(() => copy.value.negativePlaceholder)

const totalDuration = computed(() => segments.value.reduce((sum, segment) => sum + segmentDuration(segment), 0))

const rendered = computed(() => buildPrompt())

function segmentDuration(segment) {
  return Math.max(0, round1(segment.end - segment.start))
}
function round1(value) {
  return Math.round(value * 10) / 10
}
function fmt(value) {
  return round1(Number(value) || 0).toFixed(1).replace(/\.0$/, '')
}

function segmentId() {
  return `seg-${nextSegmentId++}`
}

// AI 定稿的方括号分区标签（摄影岗/分镜导演生成稿）
const AI_SECTION_RE = /^【(信息头|画面调度|时间帧|负面约束|声音)】\s*(.*)$/
const INLINE_TIME_RE = /(\d+(?:\.\d+)?)\s*[-–—~至到]\s*(\d+(?:\.\d+)?)\s*(?:秒|s|초)\s*[：:]?\s*/g
function parsePrompt(value) {
  const raw = String(value || '')
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const first = lines.find(line => line.trim())
  const normalized = first ? first.trim() : ''
  const labels = headerLabels.value
  const aiFormat = lines.some(line => AI_SECTION_RE.test(line.trim()))
  bracketFormat.value = aiFormat
  sourceText.value = raw

  let cast = ''
  let scene = ''
  let freeform = false
  if (aiFormat) {
    // 【信息头】整行原样保留；里面用｜分隔机位/时长/轴线/画面内/道具，
    // 不再把整行误当成"出场人物"。画面内人物单独抽出供分区展示。
    const headerLine = lines.find(line => /^【信息头】/.test(line.trim()))
    bracketHeader.value = headerLine ? headerLine.trim().replace(/^【信息头】\s*/, '') : ''
    const inFrame = bracketHeader.value.split(/[｜|]/).map(p => p.trim())
      .find(p => /^(?:画面内|出场人物|Characters)\s*[：:]/.test(p))
    if (inFrame) cast = inFrame.replace(/^[^：:]+[：:]\s*/, '')
  } else if (normalized) {
    const parts = normalized.split(/[｜|]/).map(part => part.trim())
    for (const part of parts) {
      if (new RegExp(`^(?:${labels.cast}|Characters|登場人物|등장인물)\\s*[：:]`, 'i').test(part)) {
        cast = part.replace(new RegExp(`^(?:${labels.cast}|Characters|登場人物|등장인물)\\s*[：:]\\s*`, 'i'), '')
      } else if (new RegExp(`^(?:${labels.scene}|Scene|シーン|장면)\\s*[：:]`, 'i').test(part)) {
        scene = part.replace(new RegExp(`^(?:${labels.scene}|Scene|シーン|장면)\\s*[：:]\\s*`, 'i'), '')
      }
    }
    // 既没有分区标签、也没有「出场人物/场景」标签：是自由段落（整段画面描述）。
    // 旧实现把整段当成"出场人物"，界面就成了「出场人物=全文、场景=未指定」。
    if (!cast && !scene) freeform = true
  }
  freeformFormat.value = freeform
  if (freeform) bracketHeader.value = ''
  origCast.value = cast
  origScene.value = scene

  const nextSegments = []
  const nextUnrecognized = []
  const nextCueLines = []
  const blockingParts = []
  let nextSound = ''
  let nextNegative = ''
  let inTimeFrame = false
  for (const line of lines) {
    if (!line.trim()) continue
    if (!freeform && line === first) continue
    const trimmed = line.trim()
    // 【口播】整行先拦截：行内 "0.0–D 秒" 是口播区间说明，不是时间帧分隔符。
    // 必须早于 INLINE_TIME_RE 与 AI_SECTION_RE，避免被切成两半或塞进调度段。
    if (isCueLine(trimmed)) { nextCueLines.push(trimmed); continue }
    const section = AI_SECTION_RE.exec(trimmed)
    if (section) {
      const name = section[1]
      const body = section[2] || ''
      if (name === '信息头') continue
      if (name === '画面调度') { if (body) blockingParts.push(body); continue }
      if (name === '时间帧') { inTimeFrame = true; continue }
      if (name === '负面约束') { nextNegative = body; continue }
      if (name === '声音') { nextSound = body; continue }
    }
    // 时间帧可能逐行写（AI 定稿）、也可能嵌在整段正文里（摄影自由稿），
    // 两种都按秒点切开，避免整段被当成一句没有时间结构的描述。
    const marks = [...line.matchAll(INLINE_TIME_RE)]
    if (marks.length) {
      if (aiFormat && !inTimeFrame) { nextUnrecognized.push(line); continue }
      const lead = line.slice(0, marks[0].index).trim()
      if (lead) blockingParts.push(lead)
      for (let i = 0; i < marks.length; i += 1) {
        const textStart = marks[i].index + marks[i][0].length
        const textEnd = i + 1 < marks.length ? marks[i + 1].index : line.length
        nextSegments.push({
          id: segmentId(),
          start: Number(marks[i][1]),
          end: Number(marks[i][2]),
          text: line.slice(textStart, textEnd).trim(),
        })
      }
      continue
    }
    const blockingMatch = new RegExp(`^(?:${labels.blocking}|Blocking)\\s*[：:]\\s*(.*)$`, 'i').exec(line)
    if (blockingMatch) { if (blockingMatch[1]) blockingParts.push(blockingMatch[1]); continue }
    const soundMatch = new RegExp(`^(?:${labels.sound}|Sound|音響|사운드)\\s*[：:]\\s*(.*)$`, 'i').exec(line)
    if (soundMatch) { nextSound = soundMatch[1]; continue }
    const negativeMatch = new RegExp(`^(?:${labels.negative}|Negative constraints|ネガティブ制約|네거티브 제약)\\s*[：:]\\s*(.*)$`, 'i').exec(line)
    if (negativeMatch) { nextNegative = negativeMatch[1]; continue }
    if (freeform) { blockingParts.push(line.trim()); continue }
    nextUnrecognized.push(line)
  }

  if (!nextSegments.length) {
    const duration = Math.max(1, Number(props.duration) || 10)
    nextSegments.push({ id: segmentId(), start: 0, end: duration, text: blockingParts.join('\n').trim() })
    blockingParts.length = 0
  }

  castText.value = cast
  sceneText.value = scene
  blocking.value = blockingParts.join('\n').trim()
  sound.value = nextSound
  // 没有负面约束就留空：旧实现无条件填默认文案，会把"系统默认"伪装成定稿内容。
  negative.value = nextNegative
  segments.value = nextSegments
  cueLines.value = nextCueLines
  unrecognized.value = nextUnrecognized
  segmentWarning.value = ''
  dirty.value = false
  // AI 稿/自由稿的时间来自定稿，不再 normalize 重排，保证读入=写出。
  if (!aiFormat && !freeform) normalizeSegmentTimes()
}

function markDirty() {
  dirty.value = true
}
function onCastInput(value) { markDirty(); castText.value = value; emitPrompt() }
function onHeaderInput(value) { markDirty(); bracketHeader.value = value; emitPrompt() }
function onSceneInput(value) { markDirty(); sceneText.value = value; emitPrompt() }
function onBlockingInput(value) { markDirty(); blocking.value = value; emitPrompt() }
function onSoundInput(value) { markDirty(); sound.value = value; emitPrompt() }
function onNegativeInput(value) { markDirty(); negative.value = value; emitPrompt() }
function onSegmentInput(index, value) {
  const segment = segments.value[index]
  if (!segment) return
  markDirty()
  segment.text = value
  emitPrompt()
}

function buildPrompt() {
  const labels = headerLabels.value
  const cast = castText.value.trim().replace(/\s*\n+\s*/g, ' ') || labels.none
  const scene = sceneText.value.trim().replace(/\s*\n+\s*/g, ' ') || labels.unspecified
  // AI 定稿：保持【】分区原结构回写，不降级成人工稿格式。
  if (bracketFormat.value) {
    const lines = [`【信息头】${bracketHeader.value}`]
    if (blocking.value.trim()) lines.push(`【画面调度】${blocking.value.trim()}`)
    lines.push('【时间帧】')
    // 口播合同行整行原样回写，排在时间帧标题之后、具体时间帧之前，与系统落库稿同序。
    if (cueLines.value.length) lines.push(...cueLines.value)
    for (const segment of segments.value) {
      const text = String(segment.text || '').replace(/\s+$/g, '')
      lines.push(`${fmt(segment.start)}-${fmt(segment.end)}${timeUnit.value}：${text}`)
    }
    if (negative.value.trim()) lines.push(`【负面约束】${negative.value.trim()}`)
    if (unrecognized.value.length) lines.push(...unrecognized.value)
    return lines.join('\n')
  }
  // 自由段落稿（摄影直接写成整段画面描述）：按原结构回写，
  // 不硬加「出场人物：/场景：」标签，避免把整段内容伪装成人物字段。
  if (freeformFormat.value) {
    const lines = []
    if (blocking.value.trim()) lines.push(blocking.value.trim())
    if (cueLines.value.length) lines.push(...cueLines.value)
    for (const segment of segments.value) {
      const text = String(segment.text || '').replace(/\s+$/g, '')
      lines.push(`${fmt(segment.start)}-${fmt(segment.end)}${timeUnit.value}：${text}`)
    }
    if (negative.value.trim()) lines.push(negative.value.trim())
    if (unrecognized.value.length) lines.push(...unrecognized.value)
    return lines.join('\n')
  }
  const lines = [`${labels.cast}：${cast}｜${labels.scene}：${scene}`]
  if (blocking.value.trim()) lines.push(`${labels.blocking}：${blocking.value.trim()}`)
  if (cueLines.value.length) lines.push(...cueLines.value)
  for (const segment of segments.value) {
    const text = String(segment.text || '').replace(/\s+$/g, '')
    lines.push(`${fmt(segment.start)}-${fmt(segment.end)}${timeUnit.value}：${text}`)
  }
  if (unrecognized.value.length) lines.push(...unrecognized.value)
  // 声音由声音导演独立设计，不再写回视频提示；只读展示避免丢失视觉信息。
  if (negative.value.trim()) lines.push(`${labels.negative}：${negative.value.trim()}`)
  return lines.join('\n')
}


function emitPrompt() {
  const value = buildPrompt()
  emit('update:modelValue', value)
  emit('duration', totalDuration.value)
  // 只有真实编辑才允许自动保存。旧实现无条件 scheduleAutoSave()，于是「打开一份还没有
  // 定稿的镜头」也会走到 commitAll()：编辑器此时渲染的是「出场人物：无｜场景：未指定」+
  // 空时间帧，这份空壳会被后端当成人工修订收成定稿，该镜从此被批量生成永久跳过
  // （ep14 S01-02 / S01-03 事故）。程序性回写（时长变化、解析兜底）一律不触发保存。
  if (dirty.value) scheduleAutoSave()
}

// 失焦/自动保存都可能触发 commit。没有真实编辑时只取消定时器，不emit commit，
// 否则加载一份已有定稿、点进来看一眼再点走，就会多出一条"人工修订"覆盖定稿。
function onBlurCommit() {
  if (!dirty.value) { cancelAutoSave(); return }
  commitAll()
}

function commitAll() {
  cancelAutoSave()
  // 二次兜底：commit 是唯一会写库的出口，没有真实编辑绝不能走到这里。
  if (!dirty.value) return
  const value = buildPrompt()
  emit('duration', totalDuration.value)
  emit('update:modelValue', value)
  emit('commit', value)
  dirty.value = false
}

function normalizeSegmentTimes() {
  let cursor = 0
  for (const segment of segments.value) {
    const duration = clamp(segmentDuration(segment) || 1, 1, 6)
    segment.start = round1(cursor)
    segment.end = round1(cursor + duration)
    cursor = segment.end
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function updateTimesFromStart(startIndex = 0) {
  let cursor = startIndex === 0 ? 0 : segments.value[startIndex - 1].end
  for (let index = startIndex; index < segments.value.length; index += 1) {
    const segment = segments.value[index]
    const duration = clamp(segmentDuration(segment) || 1, 1, 6)
    segment.start = round1(cursor)
    segment.end = round1(cursor + duration)
    cursor = segment.end
  }
}

function adjustSegment(index, delta) {
  const segment = segments.value[index]
  if (!segment) return
  const oldDuration = segmentDuration(segment)
  const nextDuration = clamp(oldDuration + delta, 1, 6)
  if (nextDuration === oldDuration) return
  segmentWarning.value = ''
  if (lockTotal.value) {
    const total = totalDuration.value
    const others = segments.value.filter((_, i) => i !== index)
    if (!others.length) {
      segment.end = round1(segment.start + nextDuration)
      segmentWarning.value = copy.value.minMax
      normalizeSegmentTimes()
      commitAll()
      return
    }
    let remaining = round1(total - nextDuration)
    const minTotal = others.length * 1
    const maxTotal = others.length * 6
    if (remaining < minTotal || remaining > maxTotal) {
      segmentWarning.value = copy.value.minMax
      return
    }
    const oldOthers = others.reduce((sum, item) => sum + segmentDuration(item), 0)
    for (const item of others) {
      const share = oldOthers > 0 ? segmentDuration(item) / oldOthers : 1 / others.length
      item.end = round1(item.start + clamp(remaining * share, 1, 6))
    }
    // 逐段修正，保证其他段之和等于 remaining
    let currentOthers = others.reduce((sum, item) => sum + segmentDuration(item), 0)
    let guard = 0
    while (Math.abs(currentOthers - remaining) > 0.05 && guard < 20) {
      guard += 1
      for (const item of others) {
        const diff = round1(remaining - currentOthers)
        if (Math.abs(diff) <= 0.05) break
        const next = clamp(segmentDuration(item) + diff, 1, 6)
        item.end = round1(item.start + next)
        currentOthers = others.reduce((sum, entry) => sum + segmentDuration(entry), 0)
      }
    }
    segment.end = round1(segment.start + nextDuration)
    // 按顺序重排 start/end，保留每段时长
    let cursor = 0
    for (const item of segments.value) {
      const duration = clamp(segmentDuration(item), 1, 6)
      item.start = round1(cursor)
      item.end = round1(cursor + duration)
      cursor = item.end
    }
    if (Math.abs(cursor - total) > 0.05) segmentWarning.value = copy.value.minMax
  } else {
    segment.end = round1(segment.start + nextDuration)
    updateTimesFromStart(index + 1)
  }
  markDirty()
  commitAll()
}

function addSegment() {
  const last = segments.value[segments.value.length - 1]
  const start = last ? last.end : 0
  const end = round1(start + 2)
  segments.value.push({ id: segmentId(), start, end, text: '' })
  markDirty()
  commitAll()
}

function removeSegment(index) {
  if (segments.value.length <= 1) return
  segments.value.splice(index, 1)
  normalizeSegmentTimes()
  markDirty()
  commitAll()
}

function evenSegments() {
  const total = totalDuration.value
  const count = segments.value.length
  if (!count) return
  const each = clamp(round1(total / count), 1, 6)
  for (const segment of segments.value) {
    segment.end = round1(segment.start + each)
  }
  normalizeSegmentTimes()
  markDirty()
  commitAll()
}

function fitDialogue() {
  for (const segment of segments.value) {
    const chars = String(segment.text || '').replace(/\s+/g, '').length
    const seconds = clamp(Math.ceil(chars / 4 + 0.5), 1, 6)
    segment.end = round1(segment.start + seconds)
  }
  if (lockTotal.value) {
    const total = totalDuration.value
    let current = segments.value.reduce((sum, segment) => sum + segmentDuration(segment), 0)
    let guard = 0
    while (current < total && guard < 40) {
      guard += 1
      for (const segment of segments.value) {
        if (current >= total) break
        const next = clamp(segmentDuration(segment) + 0.5, 1, 6)
        if (next !== segmentDuration(segment)) {
          segment.end = round1(segment.start + next)
          current = segments.value.reduce((sum, item) => sum + segmentDuration(item), 0)
        }
      }
      if (!segments.value.some(segment => segmentDuration(segment) < 6)) break
    }
    while (current > total && guard < 80) {
      guard += 1
      for (const segment of segments.value) {
        if (current <= total) break
        const next = clamp(segmentDuration(segment) - 0.5, 1, 6)
        if (next !== segmentDuration(segment)) {
          segment.end = round1(segment.start + next)
          current = segments.value.reduce((sum, item) => sum + segmentDuration(item), 0)
        }
      }
      if (!segments.value.some(segment => segmentDuration(segment) > 1)) break
    }
  }
  normalizeSegmentTimes()
  markDirty()
  commitAll()
}

watch(() => props.modelValue, (value) => {
  cancelAutoSave()
  if (String(value || '') === rendered.value) {
    dirty.value = false
    return
  }
  if (dirty.value) return
  parsePrompt(value)
}, { immediate: true })

onBeforeUnmount(cancelAutoSave)

watch(() => props.duration, (value) => {
  if (!segments.value.length) return
  if (segments.value.length === 1 && !String(segments.value[0].text || '').trim()) {
    segments.value[0].end = Math.max(1, Number(value) || 10)
    emitPrompt()
  }
})
</script>

<style scoped>
.prompt-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.prompt-editor-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.prompt-editor-title { font-size: 12px; font-weight: 700; }
.prompt-editor-hint { font-size: 10.5px; color: var(--text-3); }
.prompt-section {
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface);
  padding: 8px;
}
.prompt-section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 11px;
  font-weight: 700;
}
.prompt-section-head b {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border-radius: 5px;
  background: var(--accent-bg);
  color: var(--accent-text);
  font-size: 9px;
}
.prompt-section-head em {
  margin-left: auto;
  font-style: normal;
  font-size: 9.5px;
  color: var(--text-3);
  font-weight: 400;
}
.prompt-section-input { width: 100%; }
.prompt-add-segment { margin-left: auto; height: 24px; padding: 0 8px; font-size: 10px; }
.prompt-segment-list { display: flex; flex-direction: column; gap: 7px; }
.prompt-segment {
  display: grid;
  grid-template-columns: 1fr 24px;
  gap: 6px;
  align-items: start;
  border-top: 1px dashed var(--border);
  padding-top: 7px;
}
.prompt-segment:first-child { border-top: 0; padding-top: 0; }
.prompt-segment-time {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 10px;
  color: var(--text-2);
}
.prompt-segment-range { font-weight: 700; color: var(--text-1); font-variant-numeric: tabular-nums; }
.prompt-segment-duration { color: var(--text-3); font-variant-numeric: tabular-nums; }
.prompt-segment-step { height: 22px; min-width: 24px; padding: 0 5px; font-size: 11px; }
.prompt-segment-input { grid-column: 1; }
.prompt-segment-remove { grid-column: 2; height: 28px; padding: 0; }
.prompt-segment-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 7px;
  margin-top: 7px;
  font-size: 10px;
  color: var(--text-3);
}
.prompt-total b { color: var(--text-1); font-variant-numeric: tabular-nums; }
.prompt-lock { display: inline-flex; align-items: center; gap: 4px; }
.prompt-segment-warning { color: var(--warning); }
.prompt-raw { font-size: 10px; color: var(--text-3); }
.prompt-raw summary { cursor: pointer; }
.prompt-raw pre {
  margin: 6px 0 0;
  padding: 8px;
  max-height: 180px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  background: var(--bg-2);
  border-radius: 6px;
  color: var(--text-2);
}
</style>
