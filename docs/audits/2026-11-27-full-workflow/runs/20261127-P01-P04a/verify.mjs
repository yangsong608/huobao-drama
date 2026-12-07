import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const repo = process.cwd()
const run = path.join(repo, 'docs/audits/2026-11-27-full-workflow/runs/20261127-P01-P04a')
const commands = [
  ['backend', ['--import', 'tsx', '--test', 'tests/storyboard-opening-frame.test.ts', 'tests/storyboard-contract.test.ts']],
  ['frontend', ['--test', 'tests/refactor-budget-guard.test.mjs']],
]
const checks = []
for (const [cwd, args] of commands) {
  const result = spawnSync(process.execPath, args, { cwd: path.join(repo, cwd), encoding: 'utf8' })
  await fs.writeFile(path.join(run, 'tests', `${cwd}-tests.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, `${cwd} tests`)
  checks.push({ cwd, args, exitCode: result.status })
}
const response = await fetch('http://127.0.0.1:5688/api/v1/storyboards/95/opening-frame')
assert.equal(response.status, 200)
const prepared = (await response.json()).data
assert.equal(prepared.storyboard_id, 95)
assert.equal(prepared.episode_id, 3)
assert.equal(prepared.drama_id, 2)
assert.equal(prepared.input_fingerprint.length, 64)
const stale = await fetch('http://127.0.0.1:5688/api/v1/tasks', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ type: 'image', prompt: prepared.prompt, storyboard_id: 95, opening_frame_fingerprint: 'intentionally-stale-test' }),
})
assert.equal(stale.status, 409)
assert.equal((await stale.json()).error_code, 'OPENING_INPUT_CHANGED')
await fs.writeFile(path.join(run, 'tests', 'runtime.json'), JSON.stringify({ checks, opening: { status: response.status, shotId: prepared.storyboard_id, episodeId: prepared.episode_id, dramaId: prepared.drama_id, fingerprint: prepared.input_fingerprint, referenceCount: prepared.reference_images.length, prompt: prepared.prompt }, staleStatus: stale.status, indexSha256: createHash('sha256').update(await fs.readFile(path.join(repo, 'frontend/.output/public/index.html'))).digest('hex') }, null, 2))
console.log(JSON.stringify({ checks: checks.length, openingStatus: response.status, staleStatus: stale.status }))
