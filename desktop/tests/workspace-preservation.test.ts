import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { syncPreservedWorkspace } from '../src/workspace-preservation.js'

test('upgrade replaces untouched templates, archives old content and preserves user edits', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-preserve-'))
  const template = path.join(root, 'template'), workspace = path.join(root, 'workspace')
  try {
    fs.mkdirSync(path.join(template, 'prompts'), { recursive: true })
    for (const name of ['untouched', 'edited']) fs.writeFileSync(path.join(template, 'prompts', `${name}.md`), 'v1')
    syncPreservedWorkspace(template, workspace)
    fs.writeFileSync(path.join(workspace, 'prompts', 'edited.md'), 'user content')
    for (const name of ['untouched', 'edited']) fs.writeFileSync(path.join(template, 'prompts', `${name}.md`), 'v2')
    const result = syncPreservedWorkspace(template, workspace)
    assert.equal(fs.readFileSync(path.join(workspace, 'prompts', 'untouched.md'), 'utf8'), 'v2')
    assert.equal(fs.readFileSync(path.join(workspace, 'prompts', 'edited.md'), 'utf8'), 'user content')
    assert.ok(result.some(row => row.path === 'prompts/edited.md' && row.action === 'preserved-user-or-legacy'))
    const archives = fs.readdirSync(path.join(workspace, '.template-history'))
    assert.ok(archives.some(id => {
      const file = path.join(workspace, '.template-history', id, 'prompts', 'untouched.md')
      return fs.existsSync(file) && fs.readFileSync(file, 'utf8') === 'v1'
    }))
    assert.deepEqual(syncPreservedWorkspace(template, workspace), [{ path: 'prompts/edited.md', action: 'preserved-user-or-legacy' }])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
