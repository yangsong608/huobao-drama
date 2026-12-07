import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'

const repo = process.cwd()
const run = path.join(repo, 'docs/audits/2026-11-27-full-workflow/runs/20261127-P04b')
const source = 'C:/Users/Administrator/.codex/qoder-runs/repair-20261127-2309-P00'
const root = 'C:/Users/Administrator/.codex/qoder-runs/repair-20261127-P04b'
const require = createRequire(path.join(repo, 'backend/package.json'))
const Database = require('better-sqlite3')
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
await fs.mkdir(path.join(run, 'evidence'), { recursive: true })
if (process.argv.includes('--prepare')) {
  await fs.mkdir(root)
  const original = new Database(path.join(source, 'huobao.sqlite3'), { readonly: true })
  await original.backup(path.join(root, 'before.sqlite3'))
  original.close()
  await fs.copyFile(path.join(root, 'before.sqlite3'), path.join(root, 'huobao.sqlite3'))
  for (const dir of ['static', 'workspace']) await fs.cp(path.join(source, dir), path.join(root, dir), { recursive: true })
  const before = new Database(path.join(root, 'before.sqlite3'), { readonly: true })
  const assets = before.prepare("SELECT id,storyboard_id,url FROM assets WHERE category='storyboard_frame'").all()
  await fs.writeFile(path.join(run, 'tests/migration-preview.json'), JSON.stringify({ oldAssets: assets, classification: 'legacy_unknown; no automatic source backfill', addedAssetColumns: ['source_kind','source_task_id','source_fingerprint','media_sha256'], addedShotColumns: ['first_frame_revision'], root }, null, 2))
  before.close()
  console.log(root)
  process.exit(0)
}
for (const [dir, args] of [
  ['backend', ['--import','tsx','--test','tests/storyboard-frame-assets.test.ts','tests/storyboard-opening-frame.test.ts']],
  ['frontend', ['--test','tests/storyboard-frame-assets-ui.test.mjs','tests/refactor-budget-guard.test.mjs']],
]) {
  const result = spawnSync(process.execPath, args, { cwd: path.join(repo, dir), encoding: 'utf8' })
  await fs.writeFile(path.join(run, `tests/${dir}.txt`), result.stdout + result.stderr)
  assert.equal(result.status, 0)
}
const base = 'http://127.0.0.1:5689/api/v1'
async function post(endpoint, body) {
  const response = await fetch(`${base}/${endpoint}`, { method: 'POST', headers: { 'content-type':'application/json' }, body: JSON.stringify(body) })
  return { status: response.status, body: await response.json() }
}
const before = new Database(path.join(root, 'before.sqlite3'), { readonly: true })
const current = new Database(path.join(root, 'huobao.sqlite3'), { readonly: true })
if (process.argv.includes('--post-ui')) {
  const shot = current.prepare('SELECT first_frame_image,first_frame_revision FROM storyboards WHERE id=95').get()
  assert.ok(shot.first_frame_revision > 0)
  const adopted = current.prepare('SELECT id,media_sha256,source_task_id FROM assets WHERE url=?').get(shot.first_frame_image)
  assert.equal(adopted.source_task_id, 62)
  const preflight = await (await fetch(`${base}/storyboards/95/preflight`)).json()
  assert.equal(preflight.data.stale, true)
  const conflict = await post('storyboards/95/first-frame', { asset_id: adopted.id, expected_first_frame: shot.first_frame_image, expected_revision: 0 })
  assert.equal(conflict.status, 409)
  const changedShots = []
  for (const old of before.prepare('SELECT * FROM storyboards ORDER BY id').all()) {
    const row = current.prepare('SELECT * FROM storyboards WHERE id=?').get(old.id)
    const { first_frame_revision: revision, ...business } = row
    if (old.id === 95) { changedShots.push(old.id); delete old.first_frame_image; delete business.first_frame_image; delete old.updated_at; delete business.updated_at }
    assert.deepEqual(business, old)
  }
  for (const table of ['dramas','episodes','characters','scenes','props','sys_task']) assert.deepEqual(current.prepare(`SELECT * FROM ${table} ORDER BY id`).all(), before.prepare(`SELECT * FROM ${table} ORDER BY id`).all())
  await fs.writeFile(path.join(run, 'tests/post-ui.json'), JSON.stringify({ shot, adopted, preflightStale: true, staleRevisionStatus: conflict.status, changedShots, tasksUnchanged: true }, null, 2))
  before.close(); current.close()
  console.log('UI adoption/data/conflict checks passed')
  process.exit(0)
}
const originalShot = before.prepare('SELECT first_frame_image FROM storyboards WHERE id=95').get()
const tail = await post('storyboards/95/frame-assets/last', {})
assert.equal(tail.status, 200)
const generated = await post('storyboards/95/frame-assets/generated', { task_id: 62 })
assert.equal(generated.status, 200)
const candidate = generated.body.data.asset
assert.equal(candidate.mime_type, 'image/png')
assert.notEqual(candidate.id, tail.body.data.asset.id)
const repeat = await post('storyboards/95/frame-assets/generated', { task_id: 62 })
assert.equal(repeat.body.data.asset.id, candidate.id)
assert.equal(current.prepare('SELECT first_frame_image FROM storyboards WHERE id=95').get().first_frame_image, originalShot.first_frame_image)
const unchanged = []
for (const table of ['dramas','episodes','characters','scenes','props','sys_task']) {
  assert.deepEqual(current.prepare(`SELECT * FROM ${table} ORDER BY id`).all(), before.prepare(`SELECT * FROM ${table} ORDER BY id`).all())
  unchanged.push(table)
}
const bytes = await fs.readFile(path.join(root, candidate.url))
assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), candidate.media_sha256)
const summary = { tail: tail.body.data.asset, generated: candidate, idempotent: true, noAdoption: true, unchangedTables: unchanged, schemaIntegrity: current.pragma('integrity_check', { simple: true }) }
delete summary.tail.local_path
delete summary.generated.local_path
await fs.writeFile(path.join(run, 'tests/runtime.json'), JSON.stringify(summary, null, 2))
before.close(); current.close()
console.log('Candidate/API/data checks passed')
