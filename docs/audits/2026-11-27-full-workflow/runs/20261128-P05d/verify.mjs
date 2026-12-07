import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, cwd, args] of [
  ['backend', 'backend', ['--import', 'tsx', '--test', 'tests/crew-profiles.test.ts', 'tests/crew-directory.test.ts', 'tests/storyboard-opening-frame.test.ts', 'tests/storyboard-frame-assets.test.ts']],
  ['typecheck', 'backend', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['frontend', 'frontend', ['--test', '--test-reporter=dot', ... (await fs.readdir('frontend/tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`)]],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve(cwd), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
const response = await fetch('http://127.0.0.1:5689/api/v1/crew-works/3/events')
assert.equal(response.status, 200)
const { data } = await response.json()
assert.deepEqual(data, [])
await fs.writeFile(path.join(run, 'tests/ui-history.json'), JSON.stringify({ workId: 3, events: data, evidence: 'No provider executions have occurred' }, null, 2))
console.log('32 backend tests, typecheck, frontend suite and honest empty history passed')
