type Ref = Record<string, any>

/**
 * 源文引用统一收敛层。
 *
 * 门禁只接受源文逐字片段；模型输出中的引号包装、引号被吞掉、字符串形态引用
 * 都在进入门禁前由这里做可逆对齐：先在“去掉展示性引号”的索引空间里定位，
 * 再映射回原文的真实 start/end。映射后的 text 仍是源文逐字子串，因此不必
 * 放宽 validateDirectorPlan 的逐字要求。
 */
const QUOTE_CHARS = new Set(['"', "'", '`', '“', '”', '‘', '’', '「', '」', '『', '』'])

export function sourceReferenceValid(raw: unknown, source: string): boolean {
  if (!raw || typeof raw !== 'object') return false
  const ref = raw as Ref
  const quote = typeof ref.text === 'string' ? ref.text.trim() : ''
  if (quote && !source.includes(quote)) return false
  if (ref.start == null && ref.end == null) return Boolean(quote)
  return Number.isInteger(ref.start) && Number.isInteger(ref.end) && ref.start >= 0 && ref.end > ref.start
    && ref.end <= source.length && (!quote || source.slice(ref.start, ref.end).trim() === quote)
}

function stripWrappers(quote: string): string {
  const pairs: Array<[string, string]> = [['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]]
  for (const [left, right] of pairs) {
    if (quote.length >= 2 && quote.startsWith(left) && quote.endsWith(right)) {
      return quote.slice(left.length, quote.length - right.length).trim()
    }
  }
  return quote
}

interface NormalizedText {
  text: string
  /** normalized 下标 → 原文下标，保证匹配结果可映射回逐字片段。 */
  map: number[]
}

function normalizeForMatch(raw: string): NormalizedText {
  let text = ''
  const map: number[] = []
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index]
    if (QUOTE_CHARS.has(char)) continue
    text += char
    map.push(index)
  }
  return { text, map }
}

interface SourceIndex {
  source: string
  normalized: NormalizedText
}

function createSourceIndex(source: string): SourceIndex {
  return { source, normalized: normalizeForMatch(source) }
}

function resolveReference(ref: Ref, indexes: SourceIndex[]): Ref {
  if (indexes.some(index => sourceReferenceValid(ref, index.source))) return ref

  const rawQuote = typeof ref.text === 'string' ? ref.text.trim() : ''
  if (!rawQuote) {
    // 只有 start/end 时补齐逐字 text，避免“有范围但无证据”被误判为空引用。
    for (const index of indexes) {
      if (!Number.isInteger(ref.start) || !Number.isInteger(ref.end)) continue
      if (ref.start < 0 || ref.end <= ref.start || ref.end > index.source.length) continue
      const verbatim = index.source.slice(ref.start, ref.end).trim()
      if (verbatim && sourceReferenceValid({ ...ref, text: verbatim }, index.source)) {
        return { ...ref, text: verbatim }
      }
    }
    return ref
  }

  const query = normalizeForMatch(stripWrappers(rawQuote))
  if (!query.text) return ref

  for (const index of indexes) {
    const positions: number[] = []
    let from = 0
    while (positions.length < 32) {
      const position = index.normalized.text.indexOf(query.text, from)
      if (position < 0) break
      positions.push(position)
      from = position + 1
    }
    if (!positions.length) continue

    let chosen = positions[0]
    if (Number.isInteger(ref.start)) {
      chosen = positions.reduce((best, position) => {
        const bestDistance = Math.abs(index.normalized.map[best] - Number(ref.start))
        const distance = Math.abs(index.normalized.map[position] - Number(ref.start))
        return distance < bestDistance ? position : best
      }, positions[0])
    }
    const start = index.normalized.map[chosen]
    const end = index.normalized.map[chosen + query.text.length - 1] + 1
    const verbatim = index.source.slice(start, end)
    const aligned = { ...ref, text: verbatim, start, end }
    if (sourceReferenceValid(aligned, index.source)) return aligned
  }
  return ref
}

/**
 * 把模型输出的引用对齐回源文逐字片段。
 * sources 可传多个（例如 D1 的剧本 + D0 冻结原文），命中任一即可。
 */
export function alignDirectorSourceReferences(
  plan: Record<string, any>,
  source: string | string[],
): Record<string, any> {
  const sources = (Array.isArray(source) ? source : [source]).filter((item): item is string => Boolean(item))
  if (!sources.length) return structuredClone(plan)
  const indexes = sources.map(createSourceIndex)
  const result = structuredClone(plan)
  const visit = (value: any): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value.sourceRefs)) {
      value.sourceRefs = value.sourceRefs.map((raw: unknown) => {
        const ref: unknown = typeof raw === 'string' ? { text: raw } : raw
        if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return ref
        return resolveReference(ref as Ref, indexes)
      })
    }
    for (const child of Object.values(value)) if (child && typeof child === 'object') visit(child)
  }
  visit(result)
  return result
}

export function sourceReferenceCorrectionAllowed(before: unknown, after: unknown, sources: string[]): boolean {
  if (!Array.isArray(after) || !after.length) return false
  const prior = Array.isArray(before) ? before : []
  const valid = (ref: unknown) => sources.some(source => sourceReferenceValid(ref, source))
  return (!prior.length || !prior.every(valid)) && after.every(valid)
    && prior.filter(valid).every(ref => after.some(next => JSON.stringify(next) === JSON.stringify(ref)))
}
