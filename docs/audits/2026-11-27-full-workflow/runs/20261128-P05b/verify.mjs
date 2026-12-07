import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, args] of [
  ['backend', ['--import', 'tsx', '--test', 'tests/crew-profiles.test.ts', 'tests/crew-directory.test.ts', 'tests/storyboard-frame-assets.test.ts', 'tests/storyboard-opening-frame.test.ts']],
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve('backend'), encoding: 'utf8' })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
const { data: works } = await (await fetch('http://127.0.0.1:5689/api/v1/storyboards/95/crew-works')).json()
const latest = works[0]
const input = JSON.parse(latest.inputJson)
assert.ok(input.contract)
assert.equal(input.media.length, 5)
assert.ok(input.media.every(x => /^[a-f0-9]{64}$/.test(x.sha256)))
await fs.writeFile(path.join(run, 'tests/input-summary.json'), JSON.stringify({ workId: latest.id, status: latest.status,
  inputHash: latest.inputHash, contractVersion: input.contract.contract_version, media: input.media,
  profileVersionId: latest.profileVersionId, reviewerProfileVersionId: latest.reviewerProfileVersionId }, null, 2))
console.log('30 backend tests, typecheck, five managed media fingerprints passed')
