import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
const run = process.argv[2] ? path.resolve(process.argv[2]) : path.dirname(fileURLToPath(import.meta.url))
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
const files = (await fs.readdir('backend/tests')).filter(x => x.endsWith('.test.ts')).map(x => `tests/${x}`)
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=2', ...files], {
  cwd: path.resolve('backend'), encoding: 'utf8', maxBuffer: 80 * 1024 * 1024,
})
await fs.writeFile(path.join(run, 'tests/backend-full.txt'), result.stdout + result.stderr)
console.log(JSON.stringify({ status: result.status, files: files.length, signal: result.signal }))
process.exitCode = result.status ?? 1
