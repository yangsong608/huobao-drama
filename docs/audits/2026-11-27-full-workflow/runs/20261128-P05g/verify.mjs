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
  const result = spawnSync(process.execPath, args, { cwd: path.resolve('backend'), encoding: 'utf8' })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
const { data } = await (await fetch('http://127.0.0.1:5689/api/v1/crew-works/4')).json()
const input = JSON.parse(data.inputJson)
assert.equal(input.fingerprintVersion, 2)
assert.equal(input.media.length, 5)
await fs.writeFile(path.join(run, 'tests/fingerprint-version.json'), JSON.stringify({ workId: data.id, status: data.status,
  fingerprintVersion: input.fingerprintVersion, inputHash: data.inputHash, references: input.media.length }, null, 2))
console.log('34 backend tests, typecheck and v2 fingerprint UI work readback passed')
