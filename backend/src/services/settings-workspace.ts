import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const root = process.env.WORKSPACE_PATH ? path.resolve(process.env.WORKSPACE_PATH)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../workspace')
export const workspaceFileSchema = z.object({ path: z.string().max(300), content: z.string().max(500000) }).strict()
export type WorkspaceFile = z.infer<typeof workspaceFileSchema>

function targetOf(relative: string) {
  if (!/^(prompts|skills|knowledge)\/[a-zA-Z0-9_.\/-]+\.(md|json)$/.test(relative)
    || relative.split('/').some(part => !part || part.startsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('Invalid workspace file path')
  const target = path.resolve(root, relative)
  let current = root
  if (fs.existsSync(root) && fs.lstatSync(root).isSymbolicLink()) throw new Error('Workspace root must not be a symbolic link')
  for (const part of relative.split('/')) {
    current = path.join(current, part)
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Workspace symbolic links cannot be restored')
  }
  return target
}

export function workspaceFiles(): WorkspaceFile[] {
  const files: WorkspaceFile[] = []
  function walk(relative: string) {
    const directory = path.join(root, relative)
    if (!fs.existsSync(directory)) return
    if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('Workspace symbolic links cannot be exported')
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const name = `${relative}/${entry.name}`
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) walk(name)
      else if (entry.isFile() && /\.(md|json)$/.test(entry.name)) files.push({ path: name, content: fs.readFileSync(targetOf(name), 'utf8') })
    }
  }
  for (const folder of ['prompts', 'skills', 'knowledge']) walk(folder)
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export function validateWorkspaceFiles(files: WorkspaceFile[]) {
  if (new Set(files.map(file => file.path.toLowerCase())).size !== files.length) throw new Error('Duplicate workspace file')
  for (const file of files) {
    targetOf(file.path)
    if (file.path.endsWith('.json')) JSON.parse(file.content)
    if (/\b(?:sk-[A-Za-z0-9_-]{16,}|(?:api[_-]?key|authorization|access[_-]?token)\s*[=:]\s*["']?(?!["']?(?:\{|\$|<|YOUR|your|example|""|''))[^\s"']{12,})/.test(file.content)) throw new Error(`Potential credential in ${file.path}; remove it before exporting or restoring`)
  }
}

// DB records the commit ID; unfinished file writes are rolled back on the next launch.
const journalPath = path.join(root, '.settings-restore-journal.json')
export function recoverWorkspaceRestore(committed: (id: string) => boolean) {
  if (!fs.existsSync(journalPath)) return
  const journal = z.object({ id: z.string().uuid(), before: z.array(z.object({ path: z.string(), content: z.string().nullable() }).strict()) }).strict().parse(JSON.parse(fs.readFileSync(journalPath, 'utf8')))
  if (!committed(journal.id)) for (const file of journal.before) {
    const target = targetOf(file.path)
    if (file.content === null) fs.rmSync(target, { force: true })
    else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, file.content) }
  }
  fs.unlinkSync(journalPath)
}

export function beginWorkspaceRestore(files: WorkspaceFile[]) {
  validateWorkspaceFiles(files)
  if (fs.existsSync(journalPath)) throw new Error('An interrupted settings restore must be recovered first')
  const id = randomUUID()
  const before = files.map(file => { const target = targetOf(file.path); return { path: file.path, content: fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null } })
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(journalPath, JSON.stringify({ id, before }), { flag: 'wx', mode: 0o600 })
  return { id, apply() { for (const file of files) { const target = targetOf(file.path); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, file.content) } },
    finish() { fs.unlinkSync(journalPath) }, rollback() { recoverWorkspaceRestore(() => false) } }
}
