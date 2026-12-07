import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

/** Only replace files still identical to the previous installed template. */
export function syncPreservedWorkspace(template: string, workspace: string) {
  fs.mkdirSync(workspace, { recursive: true })
  const marker = path.join(workspace, '.template-fingerprints.json')
  let previous: Record<string, string> = {}
  if (fs.existsSync(marker)) previous = JSON.parse(fs.readFileSync(marker, 'utf8'))
  const next: Record<string, string> = {}, changes: Array<{ path: string; action: string }> = []
  const archive = path.join(workspace, '.template-history', randomUUID())
  const digest = (content: Buffer) => createHash('sha256').update(content).digest('hex')
  function walk(relative: string) {
    const destination = path.join(workspace, relative)
    if (fs.existsSync(destination) && fs.lstatSync(destination).isSymbolicLink()) throw new Error(`Workspace symbolic link cannot be upgraded: ${relative}`)
    for (const entry of fs.readdirSync(path.join(template, relative), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) { walk(name); continue }
      if (!entry.isFile()) continue
      const content = fs.readFileSync(path.join(template, name)), hash = digest(content)
      const target = path.join(workspace, name)
      next[name] = hash
      if (fs.existsSync(target)) {
        if (fs.lstatSync(target).isSymbolicLink()) throw new Error(`Workspace symbolic link cannot be upgraded: ${name}`)
        const current = fs.readFileSync(target)
        if (digest(current) === hash) continue
        if (!previous[name] || digest(current) !== previous[name]) { changes.push({ path: name, action: 'preserved-user-or-legacy' }); continue }
        const old = path.join(archive, name)
        fs.mkdirSync(path.dirname(old), { recursive: true }); fs.writeFileSync(old, current)
      }
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content)
      changes.push({ path: name, action: 'installed-template' })
    }
  }
  walk('')
  fs.mkdirSync(archive, { recursive: true })
  fs.writeFileSync(path.join(archive, 'migration.json'), JSON.stringify({ at: new Date().toISOString(), changes }, null, 2))
  fs.writeFileSync(marker, JSON.stringify(next, null, 2))
  return changes
}
