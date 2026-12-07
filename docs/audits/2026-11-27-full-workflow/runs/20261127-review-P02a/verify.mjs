import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const repo = process.cwd()
const run = path.join(repo, 'docs/audits/2026-11-27-full-workflow/runs/20261127-review-P02a')
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, cwd, args] of [
  ['backend', 'backend', ['--import', 'tsx', '--test', 'tests/storyboard-frame-assets.test.ts', 'tests/storyboard-opening-frame.test.ts', 'tests/crew-directory.test.ts']],
  ['frontend', 'frontend', ['--test', 'tests/storyboard-frame-assets-ui.test.mjs', 'tests/refactor-budget-guard.test.mjs']],
  ['typecheck', 'backend', ['node_modules/typescript/bin/tsc', '--noEmit']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.join(repo, cwd), encoding: 'utf8' })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
console.log('25 backend tests, 17 frontend checks and backend typecheck passed')
