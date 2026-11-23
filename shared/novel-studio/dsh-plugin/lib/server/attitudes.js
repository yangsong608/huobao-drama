// SPDX-License-Identifier: AGPL-3.0-or-later
/** Recover JSON strings accidentally spread into character-index objects by old clients.
 * Missing indices were trimmed whitespace. Decode only a complete, bounded JSON object;
 * keep unrecognized records intact and let subsequent named edits override recovered values.
 */
export function normalizeAttitudes(value) {
  for (let depth = 0; depth < 4 && typeof value === 'string'; depth++) {
    try { value = JSON.parse(value) } catch { return {} }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const entries = Object.entries(value)
  const indexed = entries.filter(([key]) => /^(0|[1-9]\d*)$/.test(key))
  if (!indexed.length || value[0] !== '{') return value
  const last = indexed.reduce((max, [key]) => Math.max(max, Number(key)), 0)
  if (!Number.isSafeInteger(last) || last > 100000 || value[last] !== '}'
    || indexed.some(([, char]) => typeof char !== 'string' || char.length !== 1)) return value
  const chars = Array(last + 1).fill(' ')
  for (const [key, char] of indexed) chars[Number(key)] = char
  try {
    const restored = JSON.parse(chars.join(''))
    if (!restored || typeof restored !== 'object' || Array.isArray(restored)) return value
    return { ...restored, ...Object.fromEntries(entries.filter(([key]) => !/^(0|[1-9]\d*)$/.test(key))) }
  } catch { return value }
}
