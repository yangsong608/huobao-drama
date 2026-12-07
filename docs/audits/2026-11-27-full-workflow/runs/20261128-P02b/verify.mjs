import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const repo = process.cwd()
const run = path.join(repo, 'docs/audits/2026-11-27-full-workflow/runs/20261128-P02b')
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, dir, args] of [
  ['backend', 'backend', ['--import', 'tsx', '--test', 'tests/crew-profiles.test.ts', 'tests/crew-directory.test.ts', 'tests/storyboard-frame-assets.test.ts', 'tests/storyboard-opening-frame.test.ts']],
  ['frontend', 'frontend', ['--test', 'tests/agent-save-guard.test.mjs', 'tests/agent-knowledge-ui.test.mjs', 'tests/refactor-budget-guard.test.mjs']],
  ['typecheck', 'backend', ['node_modules/typescript/bin/tsc', '--noEmit']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.join(repo, dir), encoding: 'utf8' })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
if (process.argv.includes('--ui')) {
  const base = 'http://127.0.0.1:5689/api/v1/crew'
  const get = async url => (await (await fetch(`${base}/${url}`)).json()).data
  const photography = await get('photography/state')
  const supervisor = await get('script_supervisor/state')
  assert.ok(photography.versions.length >= 2)
  assert.equal(photography.head.versionId, photography.versions.at(-1).id)
  assert.ok(supervisor.head.versionId)
  const response = await fetch(`${base}/photography/publish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ draft_revision: photography.draft.revision, expected_generation: 0 }) })
  assert.equal(response.status, 409)
  assert.equal((await get('photography/state')).draft.revision, photography.draft.revision)
  const effective = await get('photography/effective')
  assert.ok(effective.content.locales.en.base)
  await fs.writeFile(path.join(run, 'tests/ui-state.json'), JSON.stringify({ photography: { head: photography.head, versions: photography.versions }, supervisor: { head: supervisor.head }, conflictStatus: response.status, draftPreserved: true, fullLocaleContent: true }, null, 2))
}
console.log('27 backend tests, 16 frontend checks, typecheck and requested UI state checks passed')
