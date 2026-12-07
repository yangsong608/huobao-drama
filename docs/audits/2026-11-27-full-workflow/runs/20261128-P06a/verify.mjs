import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const run = path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
const args = ['--test', '--test-reporter=tap', ...(await fs.readdir('frontend/tests')).filter(x => x.endsWith('.test.mjs')).map(x => `tests/${x}`)]
const result = spawnSync(process.execPath, args, { cwd: path.resolve('frontend'), encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
await fs.writeFile(path.join(run, 'tests/frontend.txt'), result.stdout + result.stderr)
assert.equal(result.status, 0)
console.log('frontend suite passed')
