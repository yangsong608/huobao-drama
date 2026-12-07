import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const run = path.dirname(fileURLToPath(import.meta.url))
const { deferred } = JSON.parse(await fs.readFile(path.resolve(run, '../20261128-P00e/cleanup-manifest.json'), 'utf8'))
const changed = []
for (const name of deferred) {
  const file = path.resolve('backend/tests', name)
  const source = await fs.readFile(file, 'utf8')
  let next = source
  if (source.includes('after(() => fs.rmSync(root, { recursive: true, force: true }))')) {
    next = source.replace('after(() => fs.rmSync(root, { recursive: true, force: true }))',
      'after(() => { (db as any).$client.close(); fs.rmSync(root, { recursive: true, force: true }) })')
  } else if (source.includes('after(() => {\n  fs.rmSync(root, { recursive: true, force: true })')) {
    next = source.replace('after(() => {\n  fs.rmSync(root, { recursive: true, force: true })',
      'after(() => {\n  ;(db as any).$client.close()\n  fs.rmSync(root, { recursive: true, force: true })')
  }
  if (next === source) continue
  if (!/const \{ db[, }]/.test(source)) throw new Error(`Database binding not verified: ${name}`)
  await fs.writeFile(file, next)
  changed.push(name)
}
await fs.writeFile(path.join(run, 'cleanup-manifest.json'), JSON.stringify({ changed, deferred: deferred.filter(x => !changed.includes(x)) }, null, 2))
console.log(JSON.stringify({ changed: changed.length }))
