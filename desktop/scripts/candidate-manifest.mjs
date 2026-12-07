import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'

export function writeCandidateManifest(resources, repository, version, platform, architecture) {
  const files = []
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile() && entry.name !== 'candidate-manifest.json') files.push({ path: path.relative(resources, file).replaceAll('\\', '/'),
        size: fs.statSync(file).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') })
    }
  }
  walk(resources)
  let commit = null, workingTree = 'unknown'
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim(); workingTree = execFileSync('git', ['status', '--porcelain'], { cwd: repository, encoding: 'utf8' }).trim() ? 'modified' : 'clean' } catch {}
  fs.writeFileSync(path.join(resources, 'candidate-manifest.json'), JSON.stringify({ format: 'huobao-install-candidate', version: 1,
    applicationVersion: version, platform, architecture, createdAt: new Date().toISOString(), commit, workingTree,
    acceptance: 'not-executed-by-packaging', files: files.sort((a, b) => a.path.localeCompare(b.path)) }, null, 2))
}
