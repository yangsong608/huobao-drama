import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, cwd, args] of [
  ['frontend', 'frontend', ['--test', ...((await fs.readdir('frontend/tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`))]],
  ['generate', 'frontend', ['node_modules/nuxt/bin/nuxt.mjs', 'generate']],
  ['typecheck', 'backend', ['node_modules/typescript/bin/tsc', '--noEmit']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve(cwd), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  await fs.writeFile(path.join(run, `tests/${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
  console.log(`${name}: passed`)
}
