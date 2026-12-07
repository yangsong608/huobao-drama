import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { app, ipcMain } from 'electron'
import { spawn } from 'node:child_process'

interface RecoveryDependencies {
  root: string
  version: string
  dataDir: () => string
  workspaceDir: () => string
  stop: () => Promise<void>
  start: () => void
  healthy: () => Promise<void>
  resumed: () => void
  applicationDir?: string
  executableName?: string
}

export function registerRecovery(deps: RecoveryDependencies) {
  let busy = false
  const root = path.join(deps.root, 'recovery')
  const pendingPath = path.join(root, 'pending-restore.json')
  function apply(source: string, hashes: Record<string, string>) {
    for (const name of ['huobao.sqlite3', 'huobao.sqlite3-wal', 'huobao.sqlite3-shm']) {
      const target = path.join(deps.dataDir(), name)
      if (hashes[name]) fs.copyFileSync(path.join(source, name), target)
      else fs.rmSync(target, { force: true })
    }
    const workspace = path.resolve(deps.workspaceDir())
    if (fs.existsSync(workspace)) fs.renameSync(workspace, `${workspace}.before-restore-${randomUUID()}`)
    fs.cpSync(path.join(source, 'workspace'), workspace, { recursive: true })
  }
  function snapshot(reason: string) {
    const id = randomUUID(), directory = path.join(root, id)
    fs.mkdirSync(directory, { recursive: true })
    const dataDir = path.resolve(deps.dataDir())
    const database = path.join(dataDir, 'huobao.sqlite3')
    const files: Record<string, string> = {}
    for (const name of ['huobao.sqlite3', 'huobao.sqlite3-wal', 'huobao.sqlite3-shm']) {
      const source = path.join(dataDir, name)
      if (!fs.existsSync(source)) continue
      fs.copyFileSync(source, path.join(directory, name))
      files[name] = createHash('sha256').update(fs.readFileSync(source)).digest('hex')
    }
    if (!fs.existsSync(database)) throw new Error('Database is unavailable; no recovery point was completed')
    fs.cpSync(deps.workspaceDir(), path.join(directory, 'workspace'), { recursive: true, dereference: false, filter: source => !fs.lstatSync(source).isSymbolicLink() })
    const applicationIncluded = reason === 'before-upgrade' && !!deps.applicationDir && !!deps.executableName
    if (applicationIncluded) {
      const applicationDir = path.resolve(deps.applicationDir!)
      if (path.resolve(root).startsWith(applicationDir + path.sep) || applicationDir === path.resolve(root)) throw new Error('Recovery storage must be outside the installation directory')
      fs.cpSync(applicationDir, path.join(directory, 'application'), { recursive: true, dereference: false, filter: source => !fs.lstatSync(source).isSymbolicLink() })
    }
    const record = { id, version: deps.version, createdAt: new Date().toISOString(), reason, dataDir, workspaceDir: path.resolve(deps.workspaceDir()), files,
      mediaPolicy: 'referenced-in-place', complete: true, applicationIncluded, executableName: applicationIncluded ? deps.executableName : null }
    fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(record, null, 2), { mode: 0o600 })
    return record
  }
  async function stopped<T>(action: () => T | Promise<T>, restart = true) {
    if (busy) throw new Error('Recovery is already running')
    busy = true
    let succeeded = false
    try { await deps.stop(); const result = await action(); succeeded = true; return result }
    finally { try { if (restart || !succeeded) { deps.start(); await deps.healthy() } } finally { if (restart || !succeeded) deps.resumed(); busy = false } }
  }
  async function create(reason = 'manual') { return stopped(() => snapshot(reason)) }
  ipcMain.handle('huobao:recovery-list', () => {
    if (!fs.existsSync(root)) return []
    return fs.readdirSync(root).flatMap(id => { try { const record = JSON.parse(fs.readFileSync(path.join(root, id, 'manifest.json'), 'utf8')); return record.complete && record.id === id ? [record] : [] } catch { return [] } }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  })
  ipcMain.handle('huobao:recovery-create', () => create())
  ipcMain.handle('huobao:recovery-restore', async (_event, id: string, launchPrevious = false) => {
    if (launchPrevious && !/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid recovery point')
    const manifest = launchPrevious ? JSON.parse(fs.readFileSync(path.join(root, id, 'manifest.json'), 'utf8')) : null
    const executable = launchPrevious && manifest?.applicationIncluded && manifest.executableName === deps.executableName
      ? path.join(root, id, 'application', path.basename(deps.executableName!)) : null
    if (launchPrevious && (!executable || !fs.existsSync(executable))) throw new Error('This recovery point has no retained application')
    const result = await stopped(() => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid recovery point')
    const directory = path.join(root, id)
    const record = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
    if (!record.complete || record.id !== id || path.resolve(record.dataDir) !== path.resolve(deps.dataDir()) || path.resolve(record.workspaceDir) !== path.resolve(deps.workspaceDir())) throw new Error('Recovery point belongs to another data location')
    if (!record.files?.['huobao.sqlite3']) throw new Error('Recovery database is missing')
    for (const name of ['huobao.sqlite3', 'huobao.sqlite3-wal', 'huobao.sqlite3-shm']) {
      if (record.files[name] && createHash('sha256').update(fs.readFileSync(path.join(directory, name))).digest('hex') !== record.files[name]) throw new Error('Recovery database fingerprint changed')
    }
    if (!fs.existsSync(path.join(directory, 'workspace'))) throw new Error('Recovery workspace is missing')
    const rescue = snapshot('before-restore')
    fs.writeFileSync(pendingPath, JSON.stringify({ rescueId: rescue.id, dataDir: record.dataDir, workspaceDir: record.workspaceDir }), { flag: 'wx', mode: 0o600 })
    try { apply(directory, record.files); fs.unlinkSync(pendingPath) }
    catch (error) { apply(path.join(root, rescue.id), rescue.files); fs.unlinkSync(pendingPath); throw error }
    return { restored: true, rescueId: rescue.id, restartRequired: true }
    }, !launchPrevious)
    if (executable) {
      const script = `Start-Sleep -Seconds 3; Start-Process -FilePath '${executable.replace(/'/g, "''")}' -WindowStyle Hidden`
      await new Promise<void>((resolve, reject) => {
        const previous = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { detached: true, stdio: 'ignore', windowsHide: true })
        previous.once('error', reject)
        previous.once('spawn', () => { previous.unref(); resolve() })
      }).catch(async error => { deps.start(); await deps.healthy(); deps.resumed(); throw error })
      app.quit()
    }
    return result
  })
  return { beforeUpgrade: () => create('before-upgrade'), snapshotOffline: () => snapshot('before-version-migration'),
    recoverInterrupted() {
      if (!fs.existsSync(pendingPath)) return
      const pending = JSON.parse(fs.readFileSync(pendingPath, 'utf8'))
      if (!/^[0-9a-f-]{36}$/.test(pending.rescueId) || path.resolve(pending.dataDir) !== path.resolve(deps.dataDir()) || path.resolve(pending.workspaceDir) !== path.resolve(deps.workspaceDir())) throw new Error('Interrupted recovery belongs to another data location')
      const directory = path.join(root, pending.rescueId)
      const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'))
      if (!manifest.complete || manifest.id !== pending.rescueId || !manifest.files?.['huobao.sqlite3']) throw new Error('Interrupted recovery rescue point is incomplete')
      for (const name of ['huobao.sqlite3', 'huobao.sqlite3-wal', 'huobao.sqlite3-shm']) {
        if (manifest.files[name] && createHash('sha256').update(fs.readFileSync(path.join(directory, name))).digest('hex') !== manifest.files[name]) throw new Error('Interrupted recovery rescue database changed')
      }
      apply(directory, manifest.files)
      fs.unlinkSync(pendingPath)
    } }
}
