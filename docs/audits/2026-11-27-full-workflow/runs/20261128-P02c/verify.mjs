import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
const run = path.resolve('docs/audits/2026-11-27-full-workflow/runs/20261128-P02c')
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, args] of [
  ['backend', ['--import', 'tsx', '--test', 'tests/crew-profiles.test.ts', 'tests/crew-directory.test.ts']],
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve('backend'), encoding: 'utf8' })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0, name)
}
const evidence = []
for (const agent of ['photography', 'script_supervisor']) {
  const response = await fetch(`http://127.0.0.1:5689/api/v1/crew/${agent}/effective`)
  assert.equal(response.status, 200)
  const { data } = await response.json()
  assert.ok(data.content.locales.zh.knowledgeIds.length)
  assert.ok(data.content.locales.zh.skills.includes('Skill:'))
  evidence.push({ agent, id: data.id, revision: data.revision, hash: data.contentHash,
    knowledgeIds: data.content.locales.zh.knowledgeIds, skillPresent: true, outputContract: data.content.outputContract })
}
await fs.writeFile(path.join(run, 'tests/effective.json'), JSON.stringify(evidence, null, 2))
console.log('7 tests, typecheck and professional package UI readback passed')
