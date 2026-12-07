import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, dirname, resolve, relative } from 'node:path'
import { fail } from './store.js'

const quoted = name => `"${name.replaceAll('"', '""')}"`
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function rejectSymlinkAncestors(path) {
  for (let current = resolve(path); ; current = dirname(current)) {
    try {
      if (lstatSync(current).isSymbolicLink()) fail(409, '正文或归档路径含符号链接，无法安全重置')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    if (dirname(current) === current) break
  }
}

/** Scoped local reset. Host transcripts are deliberately outside this module. */
export function createWorldReset({ store, agent, isEvolutionBusy = () => false, now = Date.now }) {
  const previews = new Map()
  function snapshot(user, worldId) {
    const world = store.getWorld(worldId)
    if (!user || world.user_id !== user) fail(403, '无权重置该世界')
    const tables = {}, ids = {}, schemas = {}, primaryKeys = {}
    const ordinary = new Set(store.all('PRAGMA table_list').filter(r => r.type === 'table').map(r => r.name))
    const available = store.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND upper(sql) NOT LIKE '%CREATE VIRTUAL TABLE%' ORDER BY name").map(r => r.name).filter(name => ordinary.has(name))
    const columns = Object.fromEntries(available.map(name => [name, store.all(`PRAGMA table_info(${quoted(name)})`)]))
    const protectedTables = new Set(['worlds', 'world_characters', 'users'])
    const selected = new Set(available.filter(name => !protectedTables.has(name) &&
      (columns[name].some(c => ['world_id', 'evolution_id', 'novel_id'].includes(c.name)) || ['studio_agent_sessions', 'novel_agent_sessions', 'rejections', 'app_settings'].includes(name))))
    let expanded
    do {
      expanded = false
      for (const name of available) if (!selected.has(name) && !protectedTables.has(name) && store.all(`PRAGMA foreign_key_list(${quoted(name)})`).some(fk => selected.has(fk.table))) {
        selected.add(name); expanded = true
      }
    } while (expanded)
    const names = [...selected].sort()
    const evolutions = store.all('SELECT * FROM world_evolutions WHERE world_id=?', worldId)
    const novels = store.all('SELECT * FROM novels WHERE world_id=?', worldId)
    const eids = new Set(evolutions.map(r => r.evolution_id)), nids = new Set(novels.map(r => r.novel_id))
    if (agent?.status?.().active > 0 || evolutions.some(r => r.status === 'running' || isEvolutionBusy(r.evolution_id))) fail(409, '当前有演出或 Agent 正在运行，请待任务结束后重新预览；不会自动停止任务')
    const rows = Object.fromEntries(names.map(name => {
      schemas[name] = store.all(`PRAGMA foreign_key_list(${quoted(name)})`)
      primaryKeys[name] = store.all(`PRAGMA table_info(${quoted(name)})`).filter(c => c.pk).sort((a,b) => a.pk-b.pk).map(c => c.name)
      const withoutRowid = store.all('PRAGMA table_list').find(r => r.name === name)?.wr
      const filter = name === 'app_settings' ? " WHERE scope='novel'" : ''
      return [name, withoutRowid
        ? store.all(`SELECT * FROM ${quoted(name)}${filter}`).map(row => ({ ...row, __reset_rowid: JSON.stringify(primaryKeys[name].map(key => row[key])) }))
        : store.all(`SELECT rowid AS __reset_rowid,* FROM ${quoted(name)}${filter} ORDER BY rowid`)]
    }))
    const chats = new Set((rows.character_chats || []).filter(r => nids.has(r.novel_id)).map(r => r.chat_id))
    const scopes = [ ...eids, `world:${worldId}`, ...[...nids].map(n => `novel:${n}`), ...[...chats].map(c => `chat:${c}`) ]
    const scoped = s => typeof s === 'string' && scopes.some(prefix => s === prefix || s.startsWith(`${prefix}:`))
    for (const name of names) {
      ids[name] = new Set()
      if (['worlds', 'world_characters', 'users'].includes(name)) continue
      for (const row of rows[name]) {
        const matches = (row.world_id === worldId) || eids.has(row.evolution_id) || nids.has(row.novel_id) ||
          (['studio_agent_sessions', 'novel_agent_sessions', 'rejections'].includes(name) && scoped(row.scope)) ||
          (name === 'app_settings' && row.scope === 'novel' && nids.has(row.target_id))
        if (!matches) continue
        if ((row.world_id && row.world_id !== worldId) || (row.evolution_id && !eids.has(row.evolution_id)) || (row.novel_id && !nids.has(row.novel_id))) fail(409, '存在跨世界关联，已拒绝重置')
        ids[name].add(row.__reset_rowid)
      }
    }
    // Include legacy and future FK children, without assuming ON DELETE CASCADE.
    let changed
    do {
      changed = false
      for (const name of names) {
        const groups = new Map()
        for (const fk of schemas[name]) {
          if (!groups.has(fk.id)) groups.set(fk.id, [])
          groups.get(fk.id).push(fk)
        }
        for (const group of groups.values()) {
          const parent = group[0].table
          const parents = (rows[parent] || []).filter(r => ids[parent]?.has(r.__reset_rowid))
          const keys = group.map(fk => ({ from: fk.from, to: fk.to ?? primaryKeys[parent]?.[fk.seq] }))
          for (const row of rows[name]) if (!ids[name].has(row.__reset_rowid) && parents.some(p => keys.every(key => key.to && row[key.from] != null && row[key.from] === p[key.to]))) {
            if (protectedTables.has(name) || (row.world_id && row.world_id !== worldId) || (row.evolution_id && !eids.has(row.evolution_id)) || (row.novel_id && !nids.has(row.novel_id))) fail(409, '重置关联涉及其他世界或基础设定，已拒绝')
            ids[name].add(row.__reset_rowid); changed = true
          }
        }
      }
    } while (changed)
    for (const name of names) if (ids[name].size) tables[name] = rows[name].filter(r => ids[name].has(r.__reset_rowid))
    if ((tables.novel_tasks || []).some(r => ['processing','running','pending'].includes(r.status))) fail(409, '当前有成文任务正在运行')
    const tasks = (tables.novel_tasks || []).map(r => r.task_id), files = []
    function inspect(path, taskRoot) {
      const stat = lstatSync(path)
      if (stat.isSymbolicLink()) fail(409, '正文目录含符号链接，无法安全归档')
      if (stat.isDirectory()) for (const item of readdirSync(path).sort()) inspect(join(path, item), taskRoot)
      else if (stat.isFile()) files.push({ task: taskRoot, path: relative(store.taskDir(taskRoot), path), sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })
      else fail(409, '正文目录含不支持的文件类型')
    }
    for (const task of tasks) {
      const path = resolve(store.taskDir(task))
      rejectSymlinkAncestors(path)
      if (existsSync(path)) inspect(path, task)
    }
    const planning = store.worldPlanning(worldId).meta
    for (const novel of store.all('SELECT world_snapshot FROM novels WHERE world_id=? AND is_deleted=0 ORDER BY created_at DESC,rowid DESC', worldId)) {
      let snapshot
      try { snapshot = JSON.parse(novel.world_snapshot || '{}') } catch { continue }
      const source = snapshot?.meta || snapshot?.world?.meta
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue
      for (const key of Object.keys(source)) if (!Object.hasOwn(planning, key) && !['__proto__', 'constructor', 'prototype'].includes(key)) planning[key] = structuredClone(source[key])
    }
    const preserved = { world, planning, characters: store.characters(worldId) }
    return { world, planning, tables, schemas, primaryKeys, tasks, files, digest: hash({ tables, files, preserved }) }
  }
  function preview(user, worldId) {
    const state = snapshot(user, worldId), token = randomUUID(), expires = now() + 5 * 60_000
    for (const [key, value] of previews) if (value.expires < now()) previews.delete(key)
    previews.set(token, { user, worldId, digest: state.digest, expires })
    return { world_id: worldId, world_name: state.world.name, preview_token: token, expires_at: expires, counts: Object.fromEntries(Object.entries(state.tables).map(([name, rows]) => [name, rows.length])), prose_files: state.files.length }
  }
  function reset(body) {
    const saved = previews.get(body.preview_token)
    if (!saved || saved.user !== body.user_id || saved.worldId !== body.world_id || saved.expires < now()) fail(409, '预览已过期，请重新预览')
    const moved = []
    let archive
    try {
      const result = store.transaction(() => {
        const state = snapshot(body.user_id, body.world_id)
        if (body.confirm_world_name !== state.world.name) fail(422, '请输入完整世界名称以确认重置')
        if (state.digest !== saved.digest) fail(409, '数据已变化，请重新预览后确认')
        const candidateArchive = resolve(store.dataDir, 'reset-archives', randomUUID())
        rejectSymlinkAncestors(candidateArchive)
        archive = candidateArchive
        mkdirSync(join(store.dataDir, 'reset-archives'), { recursive: true, mode: 0o700 })
        mkdirSync(archive, { mode: 0o700 })
        mkdirSync(join(archive, 'work'), { mode: 0o700 })
        writeFileSync(join(archive, 'rows.json'), JSON.stringify({ version: 1, world_id: body.world_id, created_at: now(), tables: state.tables }, null, 2), { mode: 0o600 })
        for (const task of state.tasks) {
          const source = store.taskDir(task), target = join(archive, 'work', task)
          if (existsSync(source)) { renameSync(source, target); moved.push({ source, target }) }
        }
        const remaining = new Set(Object.keys(state.tables)), order = []
        while (remaining.size) {
          const leaves = [...remaining].filter(parent => ![...remaining].some(child => child !== parent && state.schemas[child].some(fk => fk.table === parent)))
          if (!leaves.length) fail(409, '检测到循环外键关联，已拒绝重置')
          for (const name of leaves) { remaining.delete(name); order.push(name) }
        }
        store.db.prepare('UPDATE worlds SET meta=? WHERE world_id=?').run(JSON.stringify(state.planning), body.world_id)
        for (const name of order) for (const row of state.tables[name]) {
          const keys = state.primaryKeys[name]
          if (typeof row.__reset_rowid === 'string' && keys.length)
            store.db.prepare(`DELETE FROM ${quoted(name)} WHERE ${keys.map(key => `${quoted(key)}=?`).join(' AND ')}`).run(...keys.map(key => row[key]))
          else store.db.prepare(`DELETE FROM ${quoted(name)} WHERE rowid=?`).run(row.__reset_rowid)
        }
        writeFileSync(join(archive, 'status.json'), JSON.stringify({ status: 'prepared' }))
        return { status: 'reset', world_id: body.world_id, archive_path: archive }
      })
      previews.delete(body.preview_token)
      return result
    } catch (error) {
      for (const { source, target } of moved.reverse()) renameSync(target, source)
      if (archive && existsSync(archive)) writeFileSync(join(archive, 'status.json'), JSON.stringify({ status: 'rolled_back' }))
      throw error
    }
  }
  return { preview, reset }
}
