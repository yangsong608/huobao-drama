import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, args] of [
  ['backend', ['--import', 'tsx', '--test', 'tests/crew-profiles.test.ts', 'tests/crew-directory.test.ts', 'tests/storyboard-opening-frame.test.ts', 'tests/storyboard-frame-assets.test.ts']],
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve('backend'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  await fs.writeFile(path.join(run, `tests/${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, `${name} failed; inspect saved log`)
}
const { data } = await (await fetch('http://127.0.0.1:5689/api/v1/crew/photography/state')).json()
assert.ok(data.draft.content.outputContract.includes('additionalProperties'))
assert.ok(data.draft.content.outputContract.includes('server-owned'))
await fs.writeFile(path.join(run, 'tests/contract-readback.json'), JSON.stringify({ revision: data.draft.revision,
  publishedVersionId: data.head.versionId, outputContract: data.draft.content.outputContract }, null, 2))
console.log('shared response protocol, lifecycle tests, typecheck and captured contract passed')
