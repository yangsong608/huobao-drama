import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', 'tests/export-service.test.ts', 'tests/export-zip.test.ts'], {
  cwd: path.resolve('backend'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
})
await fs.writeFile(path.join(run, 'tests/export.txt'), result.stdout + result.stderr)
assert.equal(result.status, 0)
console.log('Windows export archive tests passed')
