/**
 * 审定稿提示词里的「上一镜尾帧承接」说明
 *
 * 同场切镜时，上一镜末帧会作为普通参考图随本镜发送（见
 * previous-shot-reference.ts），并且**不设为首帧**：一旦填了 first_frame，
 * H3 会忽略其余参考图，人物/场景/道具图全部失效。
 *
 * 但发送时的「参考图用途」段不落库，用户在界面的「最终提示词」里看不到，
 * 模型也只是收到一段没有上下文的图片编号。这里把同一件事用确定性文字写进
 * 审定稿【画面调度】段：谁承接、这张图的用途、为什么不是首帧。
 * 纯函数、幂等，不碰时间轴/台词/@资产引用，不引入会被解析成显式尾帧的 token。
 */
export const CONTINUITY_NOTE_MARK = '延续承接：'

const SCHEDULE_LINE_RE = /^(【画面调度】[^\n]*)$/m

export interface ContinuityNoteInput {
  previousShotNumber?: number | null
  sameScene?: boolean
}

/** 生成说明文本；非同场/首镜时返回空串。 */
export function buildContinuityNote(input: ContinuityNoteInput): string {
  const number = Number(input.previousShotNumber || 0)
  if (!Number.isSafeInteger(number) || number <= 0 || !input.sameScene) return ''
  return `${CONTINUITY_NOTE_MARK}本镜与上一镜（镜头${number}）同属一场，`
    + `上一镜末帧将作为普通参考图随本镜发送（发送时的参考图说明段会标明它是第几张），`
    + `仅用于对齐空间结构、光位、人物站位与道具状态；`
    + `不设为首帧（首帧字段留空，否则其余角色/场景/道具参考图会失效），也不沿用其景别与构图，`
    + `本镜仍按上述【画面调度】的机位起画面。`
}

/**
 * 把承接说明追加到【画面调度】行尾（保持四分区结构，不新增标题）。
 * 已有说明、无调度段、无有效说明时原样返回。
 */
export function appendContinuityNote(prompt: string, note: string): string {
  const source = String(prompt || '')
  const text = String(note || '').trim()
  if (!text || !SCHEDULE_LINE_RE.test(source) || source.includes(CONTINUITY_NOTE_MARK)) return source
  return source.replace(SCHEDULE_LINE_RE, (line: string) => `${line.trimEnd()} ${text}`)
}

/** 一步到位：算说明并追加；同场才补，其他情况原样返回。 */
export function ensureContinuityNote(prompt: string, input: ContinuityNoteInput): string {
  return appendContinuityNote(prompt, buildContinuityNote(input))
}
