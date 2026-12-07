import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
const files = ['acceptance-audio-review', 'ai-config-settings', 'ai-task-runs', 'asset-extract-dedup',
  'audio-peaks', 'audio-separation', 'automation', 'comfyui-episode'].map(x => `tests/${x}.test.ts`)
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=2', ...files], {
  cwd: path.resolve('backend'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
})
await fs.writeFile(path.join(run, 'tests/lifecycle.txt'), result.stdout + result.stderr)
assert.equal(result.status, 0)
console.log('eight Windows test database lifecycles passed')
