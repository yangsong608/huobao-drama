/**
 * 视频提示词里的【口播】合同行。
 *
 * 系统落库稿会在【时间帧】标题之后写一行：
 *   【口播｜口播约 X 秒｜贯穿全镜 0.0–D 秒】角色 逐字说出：「原文」
 * 行内的 "0.0–D 秒" 是**口播区间说明**，不是时间帧分隔符。
 *
 * 分段编辑器如果用通用的「数字–数字秒」正则去切整段文本，会把这行切成两半：
 * 前半截被当成画面调度文字，后半截被当成一条 0–D 秒的时间帧，
 * 造成台词重复、出现两个 0 起时间帧、总时长被重复累加。
 *
 * 因此识别与归位必须只有这一条口径：整行原样提取、整行原样回写、不参与时间切分。
 */

/** 【口播｜…】/【口播|…】/【口播】… 开头的整行（摄影常写不带分隔符的裸格式）。 */
export const CUE_LINE_RE = /^【口播(?:\s*[｜|】])/

export function isCueLine(line) {
  return CUE_LINE_RE.test(String(line ?? '').trim())
}

/** 从原始提示词里按出现顺序抽出全部口播行（保留原始文本，不改标点/时长）。 */
export function extractCueLines(prompt) {
  return String(prompt ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(isCueLine)
}

/** 把口播行插回时间帧标题之后；找不到标题时放到文末，保证不丢失。 */
export function mergeCueLinesIntoPrompt(prompt, cueLines) {
  const lines = String(prompt ?? '').replace(/\r\n?/g, '\n').split('\n')
  const cues = (cueLines || []).map(line => String(line).trim()).filter(isCueLine)
  if (!cues.length) return lines.join('\n')
  const withoutCues = lines.filter(line => !isCueLine(line))
  const at = withoutCues.findIndex(line => /^【时间帧】/.test(line.trim()))
  if (at < 0) return [...withoutCues, ...cues].join('\n')
  withoutCues.splice(at + 1, 0, ...cues)
  return withoutCues.join('\n')
}
