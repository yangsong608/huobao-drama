import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, args] of [
  ['frontend', ['--test', ...(await fs.readdir('frontend/tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`)]],
  ['generate', ['node_modules/nuxt/bin/nuxt.mjs', 'generate']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve('frontend'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  await fs.writeFile(path.join(run, `tests/${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
console.log('prompt race tests, frontend suite and production build passed')
