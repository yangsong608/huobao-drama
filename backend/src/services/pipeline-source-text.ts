/** Find the full scene containing an excerpt; preserve the whole source when unmatched. */
export function findSceneTextForExcerpt(script: string, excerpt: string): string {
  const normalizedScript = String(script || '')
  const normalizedExcerpt = String(excerpt || '').replace(/\s+/g, '')
  if (!normalizedExcerpt) return normalizedScript
  const lines = normalizedScript.split('\n')
  const starts: number[] = []
  lines.forEach((line, index) => {
    if (/^#{1,4}\s*(?:S\s*\d+|第\s*\d+\s*场|场景\s*[0-9一二三四五六七八九十百]+)/i.test(line.trim())) starts.push(index)
  })
  for (let i = 0; i < starts.length; i += 1) {
    const block = lines.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : lines.length).join('\n')
    if (block.replace(/\s+/g, '').includes(normalizedExcerpt)) return block
  }
  return normalizedScript
}

export function findNovelSceneText(novel: string, excerpt: string): string {
  const text = String(novel || '').trim()
  const normalizedExcerpt = String(excerpt || '').replace(/\s+/g, '')
  if (!text || !normalizedExcerpt) return ''
  if (!text.replace(/\s+/g, '').includes(normalizedExcerpt)) return ''
  return findSceneTextForExcerpt(text, excerpt).slice(0, 12000)
}
