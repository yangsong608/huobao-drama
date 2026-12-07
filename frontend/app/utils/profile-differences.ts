export function profileDifferences(before: unknown, after: unknown, path = ''): Array<{ path: string; before: string; after: string }> {
  if (JSON.stringify(before) === JSON.stringify(after)) return []
  const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
  if ((object(before) || before === undefined) && (object(after) || after === undefined) && (object(before) || object(after))) {
    const left = object(before) ? before : {}
    const right = object(after) ? after : {}
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].sort().flatMap(key =>
      profileDifferences(left[key], right[key], path ? `${path}.${key}` : key))
  }
  return [{ path: path || '$', before: before === undefined ? '(absent)' : JSON.stringify(before), after: after === undefined ? '(absent)' : JSON.stringify(after) }]
}
