import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const repo = process.cwd()
const require = createRequire(path.join(repo, 'backend/package.json'))
const Database = require('better-sqlite3')
const run = path.join(repo, 'docs/audits/2026-11-27-full-workflow/runs/20261127-2309-P00')
const source = 'C:/Users/Administrator/.codex/qoder-runs/full-workflow-runtime'
const isolated = 'C:/Users/Administrator/.codex/qoder-runs/repair-20261127-2309-P00'
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const manifest = async root => {
  const entries = []
  const walk = async dir => {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name)
      if (item.isSymbolicLink()) throw new Error(`Symlink requires explicit isolation: ${file}`)
      if (item.isDirectory()) await walk(file)
      else {
        const bytes = await fs.readFile(file)
        entries.push({ path: path.relative(root, file).replaceAll('\\', '/'), bytes: bytes.length, sha256: hash(bytes) })
      }
    }
  }
  await walk(root)
  return entries.sort((a, b) => a.path.localeCompare(b.path))
}
await fs.mkdir(path.join(run, 'tests'), { recursive: true })
await fs.mkdir(path.join(run, 'evidence'), { recursive: true })
await fs.mkdir(isolated, { recursive: true })
try { await fs.access(path.join(isolated, 'huobao.sqlite3')); throw new Error('Prepared runtime already exists; do not overwrite') } catch (error) { if (error.code !== 'ENOENT') throw error }
const git = (...args) => execFileSync('git', ['-c', 'safe.directory=*', '-c', 'core.safecrlf=false', ...args], { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
await fs.writeFile(path.join(run, 'tests/git-status-before.txt'), git('status', '--short', '--untracked-files=all'))
// Keep raw diffs outside the repository: existing changes may contain private configuration.
await fs.writeFile(path.join(isolated, 'working-tree-before.diff'), git('diff', '--no-ext-diff', '--binary'))
const sourceDb = new Database(path.join(source, 'huobao.sqlite3'), { readonly: true })
const integrity = sourceDb.pragma('integrity_check')
await sourceDb.backup(path.join(isolated, 'baseline.sqlite3'))
const running = []
for (const { name } of sourceDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
  if (!/^[a-zA-Z0-9_]+$/.test(name)) continue
  const cols = sourceDb.prepare(`PRAGMA table_info("${name}")`).all().map(c => c.name)
  if (cols.includes('status') && cols.includes('id') && /(?:task|job|run|batch|export|render|merge)/.test(name)) {
    const rows = sourceDb.prepare(`SELECT id,status FROM "${name}" WHERE status IN ('running','processing','queued','pending')`).all()
    if (rows.length) running.push({ table: name, rows })
  }
}
const projects = sourceDb.prepare('SELECT id,title,storage_dir FROM dramas').all()
const episodes = sourceDb.prepare('SELECT id,drama_id,episode_number,title FROM episodes').all()
const tasks = sourceDb.prepare('SELECT id,type,status,storyboard_id,local_path FROM sys_task WHERE id IN (57,61,62)').all()
sourceDb.close()
if (running.length) throw new Error(`Active source tasks require explicit recovery audit: ${JSON.stringify(running)}`)
if (projects.some(p => p.storage_dir)) throw new Error('External project storage requires explicit relocation before boot')
await fs.cp(path.join(source, 'static'), path.join(isolated, 'static'), { recursive: true, errorOnExist: true, force: false })
await fs.cp(path.join(repo, 'backend/workspace'), path.join(isolated, 'workspace'), { recursive: true, errorOnExist: true, force: false })
await fs.copyFile(path.join(isolated, 'baseline.sqlite3'), path.join(isolated, 'huobao.sqlite3'))
const db = new Database(path.join(isolated, 'huobao.sqlite3'))
// These are isolated runtime controls, not creative approvals or production changes.
const set = db.prepare('INSERT INTO app_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at')
for (const [key, value] of [['mcp.enabled','false'], ['queue.enabled','false']]) set.run(key, value, new Date().toISOString())
const isolatedIntegrity = db.pragma('integrity_check')
db.close()
const sourceMedia = await manifest(path.join(source, 'static'))
const isolatedMedia = await manifest(path.join(isolated, 'static'))
const sourceWorkspace = await manifest(path.join(repo, 'backend/workspace'))
const isolatedWorkspace = await manifest(path.join(isolated, 'workspace'))
if (JSON.stringify(sourceMedia) !== JSON.stringify(isolatedMedia)) throw new Error('Media copy mismatch')
if (JSON.stringify(sourceWorkspace) !== JSON.stringify(isolatedWorkspace)) throw new Error('Workspace copy mismatch')
const copiedSkills = isolatedWorkspace.filter(f => /SKILL\.md$/.test(f.path))
if (!copiedSkills.length) throw new Error('No skill available for isolation test')
const skillPath = path.join(isolated, 'workspace', copiedSkills[0].path)
const original = await fs.readFile(skillPath)
await fs.appendFile(skillPath, '\n<!-- P00 isolated write verification -->\n')
if (hash(await fs.readFile(path.join(repo, 'backend/workspace', copiedSkills[0].path))) !== hash(original)) throw new Error('Source workspace changed')
await fs.writeFile(skillPath, original)
const backupDb = new Database(path.join(isolated, 'baseline.sqlite3'), { readonly: true })
await backupDb.backup(path.join(isolated, 'restore-check.sqlite3'))
backupDb.close()
const restored = new Database(path.join(isolated, 'restore-check.sqlite3'), { readonly: true })
const restoredIntegrity = restored.pragma('integrity_check')
const restoredProjects = restored.prepare('SELECT id,title,storage_dir FROM dramas').all()
restored.close()
if (JSON.stringify(projects) !== JSON.stringify(restoredProjects)) throw new Error('Restore project mismatch')
const report = { generatedAt: new Date().toISOString(), head: git('rev-parse','HEAD').trim(), branch: git('branch','--show-current').trim(), node: process.version, repo, source, isolated, integrity, isolatedIntegrity, restoredIntegrity, projects, episodes, running, tasks: tasks.map(({local_path, ...task}) => ({...task, hasLocalPath: !!local_path})), media: { files: sourceMedia.length, bytes: sourceMedia.reduce((a,b)=>a+b.bytes,0), equal: true }, workspace: { files: sourceWorkspace.length, equal: true, isolatedWriteTest: true, source: 'repository backend/workspace; historical runtime has no workspace snapshot' }, controls: { mcp: false, queue: false }, frontend: { path: path.join(repo,'frontend/.output/public'), indexSha256: hash(await fs.readFile(path.join(repo,'frontend/.output/public/index.html'))), freshness: 'unverified; rebuild before claiming current UI' } }
await fs.writeFile(path.join(run, 'tests/baseline.json'), JSON.stringify(report,null,2))
await fs.writeFile(path.join(run, 'tests/media-manifest.json'), JSON.stringify(sourceMedia,null,2))
await fs.writeFile(path.join(run, 'tests/workspace-manifest.json'), JSON.stringify(sourceWorkspace,null,2))
console.log(JSON.stringify(report,null,2))
