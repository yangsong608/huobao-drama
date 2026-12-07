import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const compiled = await build({ entryPoints: [new URL('../src/recovery.ts', import.meta.url).pathname.replace(/^\/(.:)/, '$1')], bundle: true,
  write: false, format: 'cjs', platform: 'node', external: ['electron'] })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-recovery-test-'))
  const data = path.join(root, 'data'), workspace = path.join(root, 'workspace')
  fs.mkdirSync(data); fs.mkdirSync(workspace)
  fs.writeFileSync(path.join(data, 'huobao.sqlite3'), 'database-v1')
  fs.writeFileSync(path.join(workspace, 'prompt.md'), 'user-v1')
  const handlers = new Map(), events = []
  const module = { exports: {} }
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, Buffer, console,
    require: name => name === 'electron' ? { app: { quit() {} }, ipcMain: { handle: (key, fn) => handlers.set(key, fn) } } : require(name) })
  const recovery = module.exports.registerRecovery({ root, version: 'test', dataDir: () => data, workspaceDir: () => workspace,
    stop: async () => { events.push('stop') }, start: () => events.push('start'), healthy: async () => { events.push('healthy') }, resumed: () => events.push('resumed') })
  return { root, data, workspace, recovery, events, invoke: (name, ...args) => handlers.get(`huobao:recovery-${name}`)(null, ...args),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test('recovery stops backend, saves rescue state and restores database and user workspace', async () => {
  const f = fixture()
  try {
    const saved = await f.invoke('create')
    fs.writeFileSync(path.join(f.data, 'huobao.sqlite3'), 'database-v2')
    fs.writeFileSync(path.join(f.workspace, 'prompt.md'), 'user-v2')
    const result = await f.invoke('restore', saved.id)
    assert.equal(result.restored, true)
    assert.equal(fs.readFileSync(path.join(f.data, 'huobao.sqlite3'), 'utf8'), 'database-v1')
    assert.equal(fs.readFileSync(path.join(f.workspace, 'prompt.md'), 'utf8'), 'user-v1')
    const rescue = path.join(f.root, 'recovery', result.rescueId)
    assert.equal(fs.readFileSync(path.join(rescue, 'huobao.sqlite3'), 'utf8'), 'database-v2')
    assert.equal(fs.readFileSync(path.join(rescue, 'workspace', 'prompt.md'), 'utf8'), 'user-v2')
    assert.equal(f.invoke('list').length, 2)
    assert.deepEqual(f.events, ['stop', 'start', 'healthy', 'resumed', 'stop', 'start', 'healthy', 'resumed'])
  } finally { f.cleanup() }
})

test('corrupt backup is rejected before live data changes and backend resumes', async () => {
  const f = fixture()
  try {
    const saved = await f.invoke('create')
    fs.writeFileSync(path.join(f.root, 'recovery', saved.id, 'huobao.sqlite3'), 'corrupt')
    await assert.rejects(f.invoke('restore', saved.id), /fingerprint changed/)
    assert.equal(fs.readFileSync(path.join(f.data, 'huobao.sqlite3'), 'utf8'), 'database-v1')
    assert.equal(f.events.at(-1), 'resumed')
  } finally { f.cleanup() }
})

test('interrupted restore recovers rescue point before backend startup', async () => {
  const f = fixture()
  try {
    const saved = f.recovery.snapshotOffline()
    fs.writeFileSync(path.join(f.data, 'huobao.sqlite3'), 'partial-write')
    fs.writeFileSync(path.join(f.root, 'recovery', 'pending-restore.json'), JSON.stringify({ rescueId: saved.id, dataDir: f.data, workspaceDir: f.workspace }))
    f.recovery.recoverInterrupted()
    assert.equal(fs.readFileSync(path.join(f.data, 'huobao.sqlite3'), 'utf8'), 'database-v1')
    assert.equal(fs.existsSync(path.join(f.root, 'recovery', 'pending-restore.json')), false)
    assert.deepEqual(f.events, [])
  } finally { f.cleanup() }
})
