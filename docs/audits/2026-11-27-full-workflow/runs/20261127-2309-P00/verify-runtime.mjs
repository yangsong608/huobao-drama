import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const repo = process.cwd()
const run = path.join(repo, 'docs/audits/2026-11-27-full-workflow/runs/20261127-2309-P00')
const root = 'C:/Users/Administrator/.codex/qoder-runs/repair-20261127-2309-P00'
const require = createRequire(path.join(repo, 'backend/package.json'))
const Database = require('better-sqlite3')
const sha = value => crypto.createHash('sha256').update(value).digest('hex')
const results = []
for (const endpoint of ['health','episodes/3','episodes/3/storyboards','storyboards/95/contract','storyboards/95/preflight','storyboards/95/acceptance']) {
  const started = performance.now()
  const response = await fetch(`http://127.0.0.1:5688/api/v1/${endpoint}`)
  assert.equal(response.status, 200, endpoint)
  const json = await response.json()
  if (endpoint === 'episodes/3/storyboards') {
    const shots = json.data?.items ?? json.data
    assert.equal(shots.length, 8)
    assert.ok(shots.some(shot => shot.id === 95))
  }
  results.push({ endpoint, status: response.status, durationMs: Math.round(performance.now()-started), payloadSha256: sha(JSON.stringify(json)) })
}
const db = new Database(path.join(root,'huobao.sqlite3'),{readonly:true})
const baseline = new Database(path.join(root,'baseline.sqlite3'),{readonly:true})
const tables = ['dramas','episodes','storyboards','characters','scenes','props','assets','sys_task']
const dataEquality = tables.map(table => {
  const current = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()
  const before = baseline.prepare(`SELECT * FROM ${table} ORDER BY id`).all()
  assert.deepEqual(current,before, `${table} changed during read-only UI verification`)
  return { table, rows: current.length, equal: true }
})
const media = []
for (const id of [57,61,62]) {
  const task = db.prepare('SELECT id,local_path FROM sys_task WHERE id=?').get(id)
  let relative = task.local_path.replaceAll('\\','/')
  if (path.isAbsolute(relative)) {
    const marker = relative.indexOf('/static/')
    assert.ok(marker >= 0, 'Unmapped absolute media path')
    relative = relative.slice(marker+1)
  }
  relative = relative.replace(/^\//,'')
  const physical = path.resolve(root,relative)
  assert.ok(physical.startsWith(path.resolve(root)+path.sep))
  const bytes = await fs.readFile(physical)
  const response = await fetch(`http://127.0.0.1:5688/${relative}`)
  assert.equal(response.status,200)
  const served = Buffer.from(await response.arrayBuffer())
  assert.equal(sha(bytes),sha(served))
  media.push({taskId:id,path:relative,bytes:bytes.length,sha256:sha(bytes),httpEqual:true})
}
db.close()
baseline.close()
const workspaceManifest = JSON.parse(await fs.readFile(path.join(run,'tests/workspace-manifest.json')))
for (const item of workspaceManifest) {
  assert.equal(sha(await fs.readFile(path.join(repo,'backend/workspace',item.path))),item.sha256)
}
const descriptor = JSON.parse(await fs.readFile(path.join(root,'runtime.json')))
assert.equal(path.resolve(descriptor.dataDir),path.resolve(root))
const result = { verifiedAt:new Date().toISOString(), api:results, dataEquality, media, sourceWorkspaceUnchanged:true, runtime:{pid:descriptor.pid,apiBaseUrl:descriptor.apiBaseUrl,dataDir:descriptor.dataDir}, frontendIndexSha256:sha(await fs.readFile(path.join(repo,'frontend/.output/public/index.html'))) }
await fs.writeFile(path.join(run,'tests/runtime-verification.json'),JSON.stringify(result,null,2))
console.log(JSON.stringify(result,null,2))
