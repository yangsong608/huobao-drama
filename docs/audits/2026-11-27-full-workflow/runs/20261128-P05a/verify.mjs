import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
const run = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1'))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
for (const [name, cwd, args] of [
  ['backend', 'backend', ['--import', 'tsx', '--test', 'tests/crew-profiles.test.ts', 'tests/crew-directory.test.ts', 'tests/storyboard-frame-assets.test.ts', 'tests/storyboard-opening-frame.test.ts']],
  ['typecheck', 'backend', ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['frontend', 'frontend', ['--test', '--test-reporter=dot', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${path.join(run, 'tests/frontend.tap')}`, ... (await fs.readdir('frontend/tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`)]],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.resolve(cwd), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  await fs.writeFile(path.join(run, 'tests', `${name}.txt`), result.stdout + result.stderr)
  console.log(name, result.status)
}
const response = await fetch('http://127.0.0.1:5689/api/v1/crew-works/1')
const { data } = await response.json()
await fs.writeFile(path.join(run, 'tests/ui-work.json'), JSON.stringify({ id: data.id, status: data.status, revision: data.revision,
  profileVersionId: data.profileVersionId, reviewerProfileVersionId: data.reviewerProfileVersionId, reservedAttempts: data.reservedAttempts }, null, 2))
