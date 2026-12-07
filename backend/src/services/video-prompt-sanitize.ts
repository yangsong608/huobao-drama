/**
 * 旧版模板要求模型在视频提示词里写「音频：人声清晰靠前……旁白/心声为画外音……」。
 * 云端视频适配器会把提示词原样发给模型，这行会诱导模型生成人声/旁白；
 * 本地 H3 也会把它编译成音频指令。模板已不再生成该行，这里负责拦掉存量提示词。
 */
const AUDIO_LINE_RE = /^[ \t]*(?:音频|audio)[ \t]*[：:][^\n]*(?:\n|$)/gim
const GENERIC_AUDIO_MARKERS = /人声清晰靠前|旁白\s*[/／]\s*心声为画外音|环境音压低/
const NARRATION_CLAUSE_RE = /[；;，,、]?[ \t]*旁白[ \t]*[/／][ \t]*心声为画外音[^。\n]*。?/g

export function stripLegacyAudioInstruction(prompt: string): string {
  if (!prompt) return ''
  return String(prompt)
    .replace(/\r\n?/g, '\n')
    .replace(AUDIO_LINE_RE, line => (GENERIC_AUDIO_MARKERS.test(line) ? '' : line))
    .replace(NARRATION_CLAUSE_RE, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 提示词是否有实质画面内容。
 *
 * 分镜编辑器在「还没有定稿」时会渲染出 `出场人物：无｜场景：未指定` + `0-3.8秒：` 这种
 * 空壳（标签齐全、内容全空）。它不是用户写的，也不是 AI 交付的，但长度非零，
 * 旧校验只判「非空」就会把它当成一份定稿收下——后果是批量生成把该镜当"已完成"永久跳过，
 * 界面也不再提示缺件（ep14 S01-02 / S01-03 事故）。
 *
 * 判定口径：剥掉分区标题、字段标签、时间帧前缀后，逐行看是否还剩真实描述文字。
 * 只剩「无 / 未指定 / None / なし / 없음」这类占位值一律视为没有内容。
 */
const SECTION_LINE_RE = /^【[^】]*】\s*$/
const FIELD_LABEL_RE = /^(?:出场人物|登场人物|登場人物|등장인물|Characters|场景|シーン|장면|Scene|画面调度|画面演出|Blocking|负面约束|ネガティブ制約|네거티브 제약|Negative constraints|声音|音響|사운드|Sound)\s*[：:]\s*/i
const TIME_PREFIX_RE = /^\d+(?:\.\d+)?\s*[-–—~至到]\s*\d+(?:\.\d+)?\s*(?:秒|s|초)\s*[：:]\s*/
const PLACEHOLDER_VALUES = new Set([
  '', '-', '—', '无', '未指定', 'なし', '없음', 'none', 'unspecified', 'n/a', 'null',
])

function lineHasSubstance(line: string): boolean {
  let rest = line.trim()
  if (!rest || SECTION_LINE_RE.test(rest)) return false
  // 时间帧行：`0-3.8秒：` 后面没有文字就是空壳。
  rest = rest.replace(TIME_PREFIX_RE, '')
  // 字段标签行：`出场人物：无` / `场景：未指定` 剥掉标签后只剩占位值。
  rest = rest.replace(FIELD_LABEL_RE, '')
  // 一行里可能有多段「标签：值」，逐段剥。
  const segments = rest.split(/[｜|]/).map(part => part.replace(FIELD_LABEL_RE, '').trim())
  return segments.some(part => !PLACEHOLDER_VALUES.has(part.toLowerCase()))
}

export function hasSubstantiveVideoPrompt(prompt: unknown): boolean {
  const raw = String(prompt || '').replace(/\r\n?/g, '\n')
  if (!raw.trim()) return false
  return raw.split('\n').some(lineHasSubstance)
}
