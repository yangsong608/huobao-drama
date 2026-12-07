import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const run = path.dirname(fileURLToPath(import.meta.url))
const log = await fs.readFile(path.resolve(run, '../20261128-regression/tests/backend-full.txt'), 'utf8')
const names = [...log.matchAll(/^not ok .*backend\\\\tests\\\\([^\n]+\.test\.ts)/gm)].map(x => x[1])
const changed = []
const deferred = []
for (const name of names) {
  const file = path.resolve('backend/tests', name)
  const source = await fs.readFile(file, 'utf8')
  if (source.includes('.$client.close()') || source.includes('.$client?.close()')) continue
  // Only the audited async root-cleanup form; leave alternate lifecycles for explicit inspection.
  const match = /after\(async \(\) => \{(?:(?!\n\}\))[\s\S])*?await fs\.rm\(root, \{ recursive: true, force: true \}\)/.exec(source)
  if (!match) { deferred.push(name); continue }
  const replacement = match[0].replace('await fs.rm(root, { recursive: true, force: true })',
    "const { db: cleanupDb } = await import('../src/db/index.js')\n  ;(cleanupDb as any).$client.close()\n  await fs.rm(root, { recursive: true, force: true })")
  await fs.writeFile(file, source.slice(0, match.index) + replacement + source.slice(match.index + match[0].length))
  changed.push(name)
}
await fs.writeFile(path.join(run, 'cleanup-manifest.json'), JSON.stringify({ changed, deferred }, null, 2))
console.log(JSON.stringify({ changed: changed.length, deferred: deferred.length }))
