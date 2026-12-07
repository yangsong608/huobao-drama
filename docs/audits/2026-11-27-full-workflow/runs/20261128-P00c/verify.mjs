import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, args] of [
  ['guards', ['--import', 'tsx', '--test', 'tests/refactor-budget-guard.test.ts', 'tests/breakdown-methods.test.ts']],
  ['source-and-pipeline', ['--import', 'tsx', '--test', 'tests/novel-story-bible.test.ts', 'tests/storyboard-pipeline.test.ts']],
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['drift', ['scripts/drift-check.mjs']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve('backend'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  await fs.writeFile(path.join(run, `tests/${name}.txt`), result.stdout + result.stderr)
  console.log(`${name}: ${result.status}`)
  assert.equal(result.status, 0, name)
}
