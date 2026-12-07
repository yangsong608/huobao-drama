/**
 * 对白拆分与口播估算：计划期、对白表、字幕统一同一套语速，避免"计划觉得够、实际念不完"。
 *
 * 语速口径：中文 4 个字 1 秒（【时长建议】对白时长计算：控制在 4 个字一秒，严格按对白字数计算）。
 * 全仓唯一来源——dialogue-sheet-model 的 estimateSpeechMs、storyboard-audit-rules 的
 * CHARS_PER_SECOND、motion-plan 的 CHARS_PER_SECOND 都从这里取，
 * 不允许再出现"计划层按一个语速排镜、审计层按另一个语速判装不下"的多口径并存。
 *
 * 计划期在此之上另加 DIALOGUE_LINE_PAUSE_SECONDS 停顿预算，时长只会比对白口播更长。
 */
export const DIALOGUE_CHARS_PER_SECOND = 4
export const DIALOGUE_LINE_PAUSE_SECONDS = 0.25

/** 拉丁词按 2.6 词/秒折算，与中文字数口径配套。 */
export const DIALOGUE_LATIN_WORDS_PER_SECOND = 2.6

/** 只统计会被念出的字，标点和空白不参与语速估算。 */
export function speechTextChars(value: string): number {
  return String(value || '').replace(/[\s，。！？；：、“”‘’（）《》【】…—,.!?;:"'()\[\]]/g, '').length
}
