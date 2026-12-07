import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const base = path.resolve('docs/audits/2026-11-27-full-workflow')
const groups = [
  { batch: 1, directories: ['frame-workflow-2026-11-29', 'all-batches-2026-11-29/batch1', 'legacy-frames-2026-11-29'] },
  { batch: 2, directories: ['profile-workflow-2026-11-29', 'all-batches-2026-11-29/batch2', 'profile-trials-2026-11-29', 'crew-agent-http-2026-11-29', 'crew-http-profiles-2026-11-29'] },
  { batch: 3, directories: ['identity-2026-11-29', 'all-batches-2026-11-29/batch3'] },
  { batch: 4, directories: ['takes-2026-11-29', 'video-reconciliation-2026-11-29', 'delivery-review-2026-11-29', 'export-gate-2026-11-29', 'agent-conversation-2026-11-29'] },
  { batch: 5, directories: ['video-persistence-2026-11-29', 'packaged-protocol-2026-11-29', 'packaged-profile-trials-2026-11-29', 'packaged-legacy-frames-2026-11-29', 'packaged-agent-entry-2026-11-29', 'packaged-crew-http-profiles-2026-11-29'] },
]
const results = { scope: 'Existing evidence integrity only; not content or final acceptance', batches: [] }
async function walk(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await walk(file))
    else files.push(file)
  }
  return files
}
for (const group of groups) {
  const record = { batch: group.batch, json: 0, png: 0, files: [] }
  for (const directory of group.directories) {
    for (const file of await walk(path.join(base, 'closure-ui', directory))) {
      if (!/\.(json|png)$/.test(file)) continue
      const bytes = await fs.readFile(file)
      if (file.endsWith('.json')) { JSON.parse(bytes.toString('utf8')); record.json++ }
      else {
        assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file)
        assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0, file)
        record.png++
      }
      record.files.push({ file: path.relative(base, file).replaceAll('\\', '/'), bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex') })
    }
  }
  assert.ok(record.json > 0 && record.png > 0, `Batch ${group.batch} lacks evidence`)
  results.batches.push(record)
}
await fs.writeFile(path.join(base, 'closure-all-batches-evidence-audit.json'), JSON.stringify(results, null, 2))
console.log(JSON.stringify(results.batches.map(({ batch, json, png }) => ({ batch, json, png }))))
