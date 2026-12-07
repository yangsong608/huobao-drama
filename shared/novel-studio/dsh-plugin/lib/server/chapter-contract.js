import { createHash } from 'node:crypto'

const sourceFields = ['title', 'summary', 'key_events', 'topics', 'events']
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const nonempty = value => typeof value === 'string' && value.trim().length > 0

function sentences(summary) {
  return typeof summary === 'string'
    ? (summary.match(/[^；。]+[；。]?/gu) || []).map(s => s.trim()).filter(Boolean)
    : []
}

function reference(row) {
  if (!row) return null
  return {
    chapter: Number(row.chapter),
    title: typeof row.title === 'string' ? row.title.slice(0, 80) : '',
    summary: typeof row.summary === 'string' ? row.summary.slice(0, 160) : '',
  }
}

/** Build only from the selected author's chapter source, never from generated history. */
export function buildChapterContract(outline, chapter, seq, total) {
  const rows = Array.isArray(outline) ? outline : []
  const c = Number(chapter), s = Number(seq), t = Number(total)
  const index = rows.findIndex(row => object(row) && Number(row.chapter) === c)
  if (!Number.isInteger(c) || c < 1 || index < 0) throw new TypeError('当前章节纲领不存在')
  if (!Number.isInteger(t) || t < 1 || !Number.isInteger(s) || s < 1 || s > t)
    throw new TypeError('场次必须在本章有限场次数内')
  const row = rows[index]
  const brief = Object.fromEntries(sourceFields.filter(key => Object.hasOwn(row, key))
    .map(key => [key, structuredClone(row[key])]))
  const explicit = [brief.key_events, brief.topics, brief.events]
    .find(value => Array.isArray(value) && value.some(item => nonempty(item) || object(item)))
  const required_events = explicit
    ? explicit.filter(item => nonempty(item) || object(item))
    : sentences(brief.summary)
  const start = Math.floor((s - 1) * required_events.length / t)
  const end = Math.floor(s * required_events.length / t)
  const scene_focus = structuredClone(required_events.slice(start, end))
  if (!scene_focus.length && required_events.length)
    scene_focus.push(structuredClone(required_events[Math.min(start, required_events.length-1)]))
  if (s === t) {
    for (const ending of sentences(brief.summary).filter(sentence => /结束[在于]/u.test(sentence))) {
      if (!scene_focus.some(event => event === ending)) scene_focus.push(ending)
    }
  }
  return {
    chapter: c, seq: s, total: t, brief,
    source_hash: createHash('sha256').update(JSON.stringify({ chapter: c, brief })).digest('hex'),
    required_events, scene_focus,
    previous: reference(rows[index - 1]), next: reference(rows[index + 1]),
  }
}

/** Adjacent chapters are deliberately short and appear only after the authoritative source. */
export function renderChapterContract(contract) {
  return [
    `【当前章原文真源｜最高优先｜第${contract.chapter}章 第${contract.seq}/${contract.total}场】`,
    '以下当前章title/summary与显式事件是作者原文，summary为本章创作真源；旧历史、旧model memory和旧场卡不得覆盖或改写它。',
    JSON.stringify(contract.brief, null, 2),
    `当前章summary原文：\n${contract.brief.summary ?? ''}`,
    `本章事件（原文保留）：${JSON.stringify(contract.required_events)}`,
    `本场重点（服务端按有限场次分配，并非已完成事实）：${JSON.stringify(contract.scene_focus)}`,
    `source_hash：${contract.source_hash}`,
    '历史仅作为既成背景；允许按当前章纲领作必要时间跳转和转场，不得永远锁在旧地点或旧事务。',
    '不得输出原章外核心剧情。前后章仅为走向参考；未来章节原文禁止当成已经发生的事实，不能提前实现后章剧情。',
    '按事件的叙事意义创作，不做keyword硬匹配，不声称服务端分配的重点已经达成。',
    '如返回outline_basis，source_quote须逐字引用当前章原文；scene_goal描述本场目标，引用不代表文学审查通过。',
    '【简短相邻参考｜低优先级，不替代当前章】',
    `前章参考：${JSON.stringify(contract.previous)}`,
    `后章参考（未来，未发生）：${JSON.stringify(contract.next)}`,
  ].join('\n')
}

/** Structural feedback only. No throwing, model calls, retries, or literary acceptance gate. */
export function validateSceneContract(data, contract, { strict = false } = {}) {
  const errors = []
  if (!object(data)) return { ok: false, errors: ['场卡必须为JSON对象'] }
  if (Object.hasOwn(data, 'chapter') && Number(data.chapter) !== contract.chapter)
    errors.push('chapter与当前章不一致')
  if (Object.hasOwn(data, 'source_hash') && data.source_hash !== contract.source_hash)
    errors.push('source_hash与当前章原文不一致')
  if (strict || Object.hasOwn(data, 'outline_basis')) {
    const quote = data.outline_basis?.source_quote
    const sources = sourceFields.flatMap(key => {
      const value = contract.brief[key]
      return typeof value === 'string' ? [value] : Array.isArray(value)
        ? value.filter(item => typeof item === 'string') : []
    })
    if (!nonempty(quote) || !sources.some(source => source.includes(quote)))
      errors.push('outline_basis.source_quote须为当前章原文的非空子串')
  }
  if ((strict || Object.hasOwn(data, 'scene_goal')) && !nonempty(data.scene_goal))
    errors.push('scene_goal不能为空')
  return { ok: errors.length === 0, errors }
}

/** Always overwrite model-supplied source_card, without claiming events were achieved. */
export function normalizeSceneContract(data, contract) {
  return {
    ...(object(data) ? data : {}),
    source_card: JSON.stringify({
      chapter: contract.chapter, seq: contract.seq, total: contract.total,
      source_hash: contract.source_hash,
      source_quote: typeof contract.brief.summary === 'string' ? contract.brief.summary : '',
      brief: contract.brief,
      required_events: contract.required_events,
      scene_focus: contract.scene_focus,
    }),
  }
}
