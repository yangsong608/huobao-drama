// SPDX-License-Identifier: AGPL-3.0-or-later
import { existsSync, realpathSync } from 'node:fs'
import { resolve, relative, isAbsolute } from 'node:path'
import { fail, json, id } from './store.js'
import { normalizeAttitudes } from './attitudes.js'
import { scenesPerChapter } from './config.js'
import { createWorldReset } from './world-reset.js'

const ROLE_ROWS = [
  ['chief', '总编', '定世界、定文风、补全空白'],
  ['world_builder', '建世界', '分步向导的提问/补全/导入'],
  ['director', '导演', '把大纲变成可演的场面'],
  ['author', '作者', '只决定下一拍轮到谁'],
  ['character', '人物', '以第一人称演自己'],
  ['screenwriter', '编剧', '把回合写成正文'],
  ['editor', '编辑', '事实/否决史/读者三道门'],
  ['chief_style', '总编·定调', '成书前定文风'],
  ['novel_chapter', '整章成文', '按大纲写整章正文'],
  ['chapter_revision', '章节改稿', '按作者对话修改章节'],
  ['plot_extract', '大纲抽取', '从设定抽取章节大纲'],
  ['cast_expand', '人物补全', '补全关系人物与群演'],
  ['chat_character', '角色闲聊', '角色与读者说话'],
]
export const roles = ROLE_ROWS.map(([key, label, hint], i) => ({
  key,
  label,
  hint,
  group: i < 7 ? '演剧' : 'A 线与对话',
}))
export const defaultGlobal = {
  models: { work: null, character: null },
  prompts: Object.fromEntries(roles.map((r) => [r.key, ''])),
  style: { tone: '', pov: '', pacing: '', taboo: [], sample: '', skills: [] },
  knowledge: [],
  image: {
    enabled: true,
    base: '',
    model: '',
    size: '1024x1024',
    style_hint: '',
    note: '',
  },
  runtime: {
    llm_model: '',
    temperature: null,
    note: '模型与权限由 DSH AI Agent 会话管理',
  },
}
export const defaultProject = {
  prompts: Object.fromEntries(
    roles.filter((r) => r.key !== 'world_builder').map((r) => [r.key, '']),
  ),
  style: { tone: '', pov: '', pacing: '', taboo: [], inherit: true },
  knowledge_ids: [],
  characters: {},
  image: { style_hint: '' },
}
export function merge(base, patch) {
  const out = structuredClone(base)
  for (const [key, value] of Object.entries(patch || {})) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) continue
    out[key] =
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      out[key] &&
      typeof out[key] === 'object' &&
      !Array.isArray(out[key])
        ? merge(out[key], value)
        : structuredClone(value)
  }
  return out
}
function safeSettings(value) {
  if (Array.isArray(value)) return value.map(safeSettings)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            !/(?:api[_-]?key|access[_-]?token|authorization|password|secret|credential)/i.test(
              key,
            ),
        )
        .map(([key, item]) => [key, safeSettings(item)]),
    )
  return value
}
const palette = [
  '#7B9EFF',
  '#4ECDC4',
  '#FF6B5B',
  '#F5C842',
  '#B8835A',
  '#7B9A8E',
  '#E2805C',
  '#9B8E7E',
  '#C44B3A',
  '#8E7CC3',
  '#5F9EA0',
  '#D4A5A5',
]
const kindSet = new Set([
    'event',
    'dialogue',
    'observation',
    'decision',
    'clue',
  ]),
  sourceSet = new Set(['witnessed', 'heard', 'guessed', 'told'])
export function createDataApi({ store, workshop, agent, isEvolutionBusy, resetNow }) {
  const resetWorld = createWorldReset({ store, agent, isEvolutionBusy, now: resetNow })
  const { db, one, all, getWorld, getEvolution, getNovel, transaction } = store
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  const response = (body, status = 200) => ({ status, body })
  const owner = (scope, target, user) => {
    if (!['world', 'novel'].includes(scope))
      fail(400, 'scope 必须是 world 或 novel')
    const row = scope === 'world' ? getWorld(target) : getNovel(target)
    if (row.user_id !== user) fail(403, '无权访问该项目')
    return row
  }
  const readSettings = (scope, target = '') =>
    Object.fromEntries(
      all(
        'SELECT key,value FROM app_settings WHERE scope=? AND target_id=?',
        scope,
        target,
      ).map((r) => [r.key, json(r.value)]),
    )
  const saveSettings = (scope, target, settings) => {
    for (const [key, value] of Object.entries(settings))
      run(
        'INSERT INTO app_settings(scope,target_id,key,value,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(scope,target_id,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
        scope,
        target,
        key,
        JSON.stringify(safeSettings(value)),
        Date.now(),
      )
  }
  const projectChars = (scope, target) =>
    scope === 'world'
      ? store
          .characters(target)
          .map((c) => ({ ...c, id: c.character_id, scope }))
      : all(
          'SELECT * FROM novel_characters WHERE novel_id=? AND is_deleted=0',
          target,
        ).map((c) => ({
          ...json(c.character_snapshot),
          id: c.character_id,
          character_id: c.character_id,
          story_context: c.story_context,
          scope,
        }))
  const worldDetail = (wid) => {
    const w = getWorld(wid)
    const planning = store.worldPlanning(wid)
    return {
      ...w,
      rules: json(w.rules, []),
      initial_event: json(w.initial_event),
      meta: planning.meta,
      meta_recovery: planning.recovery,
      is_preset: !!w.is_preset,
      characters: store
        .characters(wid)
        .map((c) => ({ ...c, attitudes: normalizeAttitudes(c.attitudes) })),
    }
  }
  const accent = (name, assigned) => {
    let index =
      Array.from(name).reduce((sum, c) => sum + c.codePointAt(0), 0) %
      palette.length
    for (let i = 0; i < palette.length; i++)
      if (!assigned.has(palette[(index + i) % palette.length]))
        return palette[(index + i) % palette.length]
    return palette[index]
  }
  function putWorld(body, updating = false) {
    const chars = body.characters
    if (!Array.isArray(chars) || chars.length < 3 || chars.length > 60)
      fail(400, '角色数量必须在 3-60 之间')
    if (!body.name?.trim() || !body.user_id) fail(422, '世界名称与用户不能为空')
    if (
      chars.some((c) => !c.name?.trim()) ||
      new Set(chars.map((c) => c.name)).size !== chars.length
    )
      fail(400, '角色名不能为空或重复')
    const wid = updating ? body.world_id : id('world')
    return transaction(() => {
      if (updating) owner('world', wid, body.user_id)
      if (updating)
        run(
          'UPDATE worlds SET name=?,description=?,world_history=?,rules=?,initial_event=?,meta=? WHERE world_id=?',
          body.name,
          body.description || '',
          body.world_history || '',
          JSON.stringify(body.rules || []),
          JSON.stringify(body.initial_event || {}),
          JSON.stringify({ ...store.worldPlanning(wid).meta, ...(body.meta || {}) }),
          wid,
        )
      else
        run(
          'INSERT INTO worlds(world_id,user_id,name,description,world_history,rules,initial_event,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          wid,
          body.user_id,
          body.name,
          body.description || '',
          body.world_history || '',
          JSON.stringify(body.rules || []),
          JSON.stringify(body.initial_event || {}),
          JSON.stringify(body.meta || {}),
          Date.now(),
        )
      const old = store.characters(wid),
        matched = new Set(),
        assigned = new Set(old.map((c) => c.accent_color))
      chars.forEach((c, index) => {
        const prev = old.find(
          (o) => o.name === c.name && !matched.has(o.character_id),
        )
        const cid = prev?.character_id || id('char')
        matched.add(cid)
        const color =
          c.accent_color || prev?.accent_color || accent(c.name, assigned)
        assigned.add(color)
        const values = [
          c.name,
          c.identity || '',
          c.personality || '',
          c.speech_style || '',
          c.goal || '',
          JSON.stringify(normalizeAttitudes(c.attitudes)),
          c.backstory || '',
          c.initial_location || '',
          c.initial_state || '',
          color,
          index,
        ]
        if (prev)
          run(
            'UPDATE world_characters SET name=?,identity=?,personality=?,speech_style=?,goal=?,attitudes=?,backstory=?,initial_location=?,initial_state=?,accent_color=?,sort_order=? WHERE character_id=?',
            ...values,
            cid,
          )
        else
          run(
            'INSERT INTO world_characters(name,identity,personality,speech_style,goal,attitudes,backstory,initial_location,initial_state,accent_color,sort_order,character_id,world_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
            ...values,
            cid,
            wid,
          )
      })
      for (const c of old)
        if (!matched.has(c.character_id)) {
          if (
            one(
              'SELECT 1 FROM novel_characters WHERE source_character_id=?',
              c.character_id,
            )
          )
            fail(
              400,
              `角色「${c.name}」已被导入，引用记录仍在，不可移除或重命名`,
            )
          run(
            'DELETE FROM world_characters WHERE character_id=?',
            c.character_id,
          )
        }
      return wid
    })
  }
  function appendCast(body) {
    const w = owner('world', body.world_id, body.user_id),
      old = store.characters(w.world_id)
    const existing = new Set(old.map((c) => c.name)),
      names = new Set(existing),
      candidates = []
    for (const c of body.characters || []) {
      if (
        !c.name?.trim() ||
        !c.goal?.trim() ||
        names.has(c.name) ||
        old.length + candidates.length >= 60
      )
        continue
      names.add(c.name)
      candidates.push(c)
    }
    const candidateNames = new Set(candidates.map((c) => c.name)),
      related = new Set(),
      relations = []
    for (const relation of body.relations || []) {
      const { from, to } = relation
      const types = [
          ...new Set(
            (relation.types || [])
              .map(String)
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ],
        note = String(relation.note || '').trim()
      if (
        from === to ||
        !names.has(from) ||
        !names.has(to) ||
        (!candidateNames.has(from) && !candidateNames.has(to)) ||
        (!types.length && !note)
      )
        continue
      relations.push({ from, to, types, note })
      related.add(from)
      related.add(to)
    }
    const accepted = candidates.filter((c) => related.has(c.name)),
      acceptedNames = new Set(accepted.map((c) => c.name))
    return transaction(() => {
      const meta = json(w.meta),
        assigned = new Set(old.map((c) => c.accent_color)),
        start = Math.max(-1, ...old.map((c) => c.sort_order)) + 1
      for (const [i, c] of accepted.entries()) {
        const color = c.accent_color || accent(c.name, assigned)
        assigned.add(color)
        run(
          'INSERT INTO world_characters(character_id,world_id,name,identity,personality,speech_style,goal,attitudes,backstory,initial_location,initial_state,accent_color,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
          id('char'),
          w.world_id,
          c.name,
          c.identity || '',
          c.personality || '',
          c.speech_style || '',
          c.goal,
          JSON.stringify(normalizeAttitudes(c.attitudes)),
          c.backstory || '',
          c.initial_location || '',
          c.initial_state || '',
          color,
          start + i,
        )
      }
      meta.cast_roles ||= {}
      for (const name of acceptedNames)
        if (!(name in meta.cast_roles) && body.cast_roles?.[name])
          meta.cast_roles[name] = body.cast_roles[name]
      meta.relations ||= []
      for (const relation of relations) {
        if (
          (acceptedNames.has(relation.from) ||
            acceptedNames.has(relation.to)) &&
          (existing.has(relation.from) || acceptedNames.has(relation.from)) &&
          (existing.has(relation.to) || acceptedNames.has(relation.to)) &&
          !meta.relations.some(
            (r) => JSON.stringify(r) === JSON.stringify(relation),
          )
        )
          meta.relations.push(relation)
      }
      run(
        'UPDATE worlds SET meta=? WHERE world_id=?',
        JSON.stringify(meta),
        w.world_id,
      )
      return {
        status: 'applied',
        world_id: w.world_id,
        added: accepted.length,
        names: accepted.map((c) => c.name),
        total: old.length + accepted.length,
      }
    })
  }
  function memoryOwner(mid, user) {
    const row =
      one(
        'SELECT m.*,e.user_id AS owner FROM story_memories m JOIN world_evolutions e ON e.evolution_id=m.evolution_id WHERE m.memory_id=?',
        mid,
      ) || fail(404, '记忆不存在')
    if (row.owner !== user) fail(403, '无权修改该记忆')
    return row
  }
  return async function handle({ method, path, query, body = {} }) {
    const q = (key) =>
      query instanceof URLSearchParams ? query.get(key) : query?.[key]
    const need = (key) => q(key) || fail(422, `缺少参数 ${key}`)
    const ok = (payload, status) => response(payload, status)
    if (path === '/api/worlds/reset-preview' && ['GET', 'POST'].includes(method))
      return ok(resetWorld.preview(body.user_id || q('user_id'), body.world_id || q('world_id')))
    if (path === '/api/worlds/reset' && method === 'POST')
      return ok(resetWorld.reset(body))
    if (path === '/api/auth/login' && method === 'POST') {
      const nickname = body.nickname?.trim()
      if (!nickname || nickname.length > 50)
        fail(422, '昵称长度必须在 1-50 之间')
      if (nickname.toLowerCase() === 'system') fail(400, '该昵称不可使用')
      run(
        'INSERT OR IGNORE INTO users(user_id,nickname,created_at) VALUES (?,?,?)',
        nickname,
        nickname,
        Date.now(),
      )
      return ok(one('SELECT * FROM users WHERE user_id=?', nickname))
    }
    if (path === '/api/healthz' && method === 'GET') {
      one('SELECT 1')
      return ok({
        db: 'ok',
        runtime: 'node',
        vec: 'disabled',
        embedding: 'disabled',
        retrieval: 'lexical',
        bridge: 'native',
      })
    }
    if (path === '/api/worlds/list' && method === 'GET')
      return ok({
        worlds: all(
          'SELECT w.*, (SELECT COUNT(*) FROM world_characters c WHERE c.world_id=w.world_id) AS character_count FROM worlds w WHERE w.is_deleted=0 AND (w.is_preset=1 OR w.user_id=?) ORDER BY w.created_at DESC',
          need('user_id'),
        ).map((w) => ({
          ...w,
          rules: json(w.rules, []),
          is_preset: !!w.is_preset,
        })),
      })
    if (path === '/api/worlds/detail' && method === 'GET')
      return ok(worldDetail(need('world_id')))
    if (path === '/api/worlds/create' && method === 'POST')
      return ok({ world_id: putWorld(body) }, 201)
    if (path === '/api/worlds/update' && method === 'POST')
      return ok({ status: 'updated', world_id: putWorld(body, true) })
    if (path === '/api/worlds/delete' && method === 'POST') {
      const wid = need('world_id')
      owner('world', wid, need('user_id'))
      run('UPDATE worlds SET is_deleted=1 WHERE world_id=?', wid)
      return ok({ status: 'deleted', world_id: wid })
    }
    if (path === '/api/worlds/expand-cast/apply' && method === 'POST')
      return ok(appendCast(body))
    if (path === '/api/worlds/cast-settings' && method === 'POST') {
      const w = owner('world', body.world_id, body.user_id),
        meta = json(w.meta)
      meta.auto_cast_expand = body.enabled !== false
      run(
        'UPDATE worlds SET meta=? WHERE world_id=?',
        JSON.stringify(meta),
        body.world_id,
      )
      return ok({
        status: 'saved',
        world_id: body.world_id,
        auto_cast_expand: body.enabled !== false,
      })
    }
    if (path === '/api/evolutions/list' && method === 'GET')
      return ok({
        sessions: all(
          'SELECT e.evolution_id,e.world_id,e.status,e.current_round,e.max_rounds,e.created_at,w.name AS world_name FROM world_evolutions e LEFT JOIN worlds w ON w.world_id=e.world_id WHERE e.user_id=? AND e.is_deleted=0 ORDER BY e.created_at DESC',
          need('user_id'),
        ),
      })
    if (path === '/api/evolutions/create' && method === 'POST') {
      const w = getWorld(body.world_id)
      if (!w.is_preset && w.user_id !== body.user_id)
        fail(403, '无权使用该世界')
      const wc = store.worldConfig(w.world_id),
        eid = id('sess'),
        relationships = Object.fromEntries(
          wc.characters.map((c) => [c.name, c.attitudes]),
        )
      run(
        'INSERT INTO world_evolutions(evolution_id,user_id,world_id,max_rounds,relationships,created_at) VALUES (?,?,?,?,?,?)',
        eid,
        body.user_id,
        body.world_id,
        Math.min(200, Math.round((20 * wc.characters.length) / 3)),
        JSON.stringify(relationships),
        Date.now(),
      )
      return ok({ ...getEvolution(eid), world_config: wc }, 201)
    }
    if (path === '/api/evolutions/detail' && method === 'GET') {
      const e = getEvolution(need('evolution_id'), need('user_id'))
      const latestCompleted = store.db.prepare("SELECT chapter FROM scene_specs WHERE evolution_id=? GROUP BY chapter HAVING COUNT(*)>0 AND SUM(CASE WHEN status IN ('done','closed') THEN 1 ELSE 0 END)=COUNT(*) ORDER BY chapter DESC LIMIT 1").get(e.evolution_id)?.chapter || 0
      return ok({
        ...e,
        latest_completed_chapter: latestCompleted,
        world_config: store.worldConfig(e.world_id),
        character_names: store.characters(e.world_id).map((c) => c.name),
      })
    }
    if (path === '/api/evolutions/delete' && method === 'POST') {
      const e = getEvolution(need('evolution_id'), need('user_id'))
      if (e.status === 'running') fail(409, '演化正在运行，请先等待结束')
      run(
        'UPDATE world_evolutions SET is_deleted=1 WHERE evolution_id=?',
        e.evolution_id,
      )
      return ok({ status: 'deleted', evolution_id: e.evolution_id })
    }
    if (path === '/api/evolutions/timeline' && method === 'GET') {
      const e = getEvolution(need('evolution_id'), need('user_id'))
      return ok({
        evolution_id: e.evolution_id,
        current_round: e.current_round,
        events: json(e.timeline, []),
        relationships: Object.entries(json(e.relationships)).flatMap(
          ([from, targets]) =>
            Object.entries(targets).map(([to, relationship]) => ({
              from,
              to,
              relationship,
            })),
        ),
      })
    }
    if (path === '/api/evolutions/scene-spec' && method === 'GET') {
      const e = getEvolution(need('evolution_id'), need('user_id'))
      const requestedChapter = q('chapter')
      const chapter = Number(requestedChapter)
      if (requestedChapter !== undefined && requestedChapter !== null && (!Number.isInteger(chapter) || chapter < 1))
        fail(422, '章节必须是正整数')
      let scene
      if (requestedChapter !== undefined && requestedChapter !== null) {
        scene = one('SELECT * FROM scene_specs WHERE evolution_id=? AND chapter=? ORDER BY seq,created_at,rowid LIMIT 1', e.evolution_id, chapter)
      } else {
        scene = e.current_scene_id
          ? one('SELECT * FROM scene_specs WHERE scene_id=? AND evolution_id=?', e.current_scene_id, e.evolution_id)
          : null
        scene ||= one(
          "SELECT * FROM scene_specs WHERE evolution_id=? ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END,CASE WHEN status='pending' THEN chapter ELSE -chapter END,seq LIMIT 1",
          e.evolution_id,
        )
      }
      if (!scene) fail(404, '本会话还没有局面卡')
      const out = { ...scene }
      delete out.facts_locked
      delete out.forbidden
      for (const key of ['present', 'must_happen', 'anchors', 'tension_curve'])
        out[key] = json(out[key], [])
      for (const key of ['wants', 'fears', 'wont_give'])
        out[key] = json(out[key])
      const meta = json(getWorld(e.world_id).meta)
      return ok({
        ...out,
        scenes_per_chapter: scenesPerChapter(),
        turns_per_round: 10,
        total_chapters:
          meta.chapter_outline?.length ||
          Number(String(meta.pitch?.chapters || '').match(/\d+/)?.[0] || 0),
      })
    }
    if (path === '/api/evolutions/memories' && method === 'GET') {
      const e = getEvolution(need('evolution_id'), need('user_id')),
        character = need('character'),
        args = [e.evolution_id, character]
      let sql =
        'SELECT * FROM story_memories WHERE evolution_id=? AND character=?'
      if (q('chapter')) {
        sql += ' AND chapter<=?'
        args.push(Number(q('chapter')))
      }
      if (q('q')) {
        sql += ' AND content LIKE ?'
        args.push(`%${q('q')}%`)
      }
      sql += ' ORDER BY chapter DESC,seq DESC LIMIT ?'
      args.push(Math.min(100, Math.max(1, Number(q('top_k')) || 50)))
      const memories = all(sql, ...args).map((m) => ({
        ...m,
        tags: json(m.tags, []),
        visible_to: json(m.visible_to, []),
      }))
      return ok({
        character,
        memories,
        count: memories.length,
        layers: { lexical: memories.length },
        degraded: true,
      })
    }
    if (path === '/api/novels/list' && method === 'GET')
      return ok({
        novels: all(
          'SELECT n.novel_id,n.title,n.user_id,n.world_id,n.evolution_id,n.created_at,(SELECT status FROM novel_tasks t WHERE t.novel_id=n.novel_id ORDER BY created_at DESC,rowid DESC LIMIT 1) AS task_status,(SELECT MAX(created_at) FROM novel_characters c WHERE c.novel_id=n.novel_id AND c.is_deleted=0) AS last_char_imported_at FROM novels n WHERE n.user_id=? AND n.is_deleted=0 ORDER BY last_char_imported_at DESC NULLS LAST,n.created_at DESC',
          need('user_id'),
        ),
      })
    if (path === '/api/novels/detail' && method === 'GET') {
      const novel = getNovel(need('novel_id'))
      return ok({
        ...novel,
        world_snapshot: json(novel.world_snapshot),
        characters: all(
          'SELECT * FROM novel_characters WHERE novel_id=? AND is_deleted=0',
          novel.novel_id,
        ),
        task_status: store.latestTask(novel.novel_id)?.status || null,
      })
    }
    if (path === '/api/novels/chapters' && method === 'GET')
      return ok(store.listChapters(need('novel_id')))
    if (path === '/api/novels/chapter' && method === 'GET')
      return ok(store.getChapter(need('novel_id'), Number(need('index'))))
    if (path === '/api/novels/chapter/save' && method === 'POST')
      return ok(store.saveChapter(body.novel_id, body.index, body.content))
    if (path === '/api/novels/task-status' && method === 'GET') {
      const task =
        one('SELECT * FROM novel_tasks WHERE task_id=?', need('task_id')) ||
        fail(404, '任务不存在')
      return ok({ ...task, result: json(task.result, null) })
    }
    if (path === '/api/novels/check-task' && method === 'GET') {
      const e = store.getEvolution(need('evolution_id'), q('user_id'))
      const task = one('SELECT t.* FROM novel_tasks t JOIN novels n ON n.novel_id=t.novel_id WHERE t.evolution_id=? AND n.evolution_id=? AND n.user_id=? AND n.world_id=? AND n.is_deleted=0 ORDER BY t.created_at DESC,t.rowid DESC LIMIT 1', e.evolution_id, e.evolution_id, e.user_id, e.world_id) || null
      const saved = new Set(task ? store.chapterFiles(task.task_id).map(chapter => chapter.index) : [])
      const chapters = all('SELECT chapter,status FROM scene_specs WHERE evolution_id=?', e.evolution_id)
      const ready = [...new Set(chapters.map(scene => scene.chapter))].filter(chapter => chapters.filter(scene => scene.chapter === chapter).every(scene => ['done','closed'].includes(scene.status)))
      return ok({ has_task: !!task, task, novel_id: task?.novel_id || null, up_to_date: !!task && ready.length > 0 && ready.every(chapter => saved.has(chapter)) })
    }
    if (path === '/api/novels/delete' && method === 'POST') {
      const n = getNovel(need('novel_id'))
      if (n.user_id !== need('user_id')) fail(403, '无权删除')
      run('UPDATE novels SET is_deleted=1 WHERE novel_id=?', n.novel_id)
      return ok({ status: 'deleted', novel_id: n.novel_id })
    }
    if (path === '/api/chats/characters' && method === 'GET')
      return ok({
        characters: all(
          'SELECT * FROM novel_characters WHERE novel_id=? AND is_deleted=0',
          need('novel_id'),
        ).map((c) => {
          const s = json(c.character_snapshot)
          return {
            id: c.character_id,
            name: s.name || '',
            identity: s.identity || '',
            personality_traits: (s.personality || '').split('，'),
            speaking_style: s.speech_style || '',
            accent_color: c.accent_color,
            relationships: normalizeAttitudes(s.attitudes),
            story_context: c.story_context,
          }
        }),
      })
    if (path === '/api/chats/messages' && method === 'GET') {
      const c =
        one(
          'SELECT * FROM character_chats WHERE chat_id=? AND is_deleted=0',
          need('chat_id'),
        ) || fail(404, '对话不存在')
      return ok({ chat_id: c.chat_id, messages: json(c.messages, []) })
    }
    if (path === '/api/chats/list' && method === 'GET') {
      let sql =
          'SELECT c.*,n.character_snapshot,n.accent_color FROM character_chats c JOIN novel_characters n ON n.character_id=c.character_id WHERE c.user_id=? AND c.is_deleted=0',
        args = [need('user_id')]
      for (const field of ['novel_id', 'character_id'])
        if (q(field)) {
          sql += ` AND c.${field}=?`
          args.push(q(field))
        }
      return ok({
        chats: all(sql + ' ORDER BY c.modified_at DESC', ...args).map((c) => ({
          chat_id: c.chat_id,
          character_id: c.character_id,
          character_name: json(c.character_snapshot).name || '',
          accent_color: c.accent_color,
          created_at: c.created_at,
          modified_at: c.modified_at,
        })),
      })
    }
    if (path === '/api/chats/latest-novel' && method === 'GET')
      return ok({
        novel_id:
          one(
            'SELECT novel_id FROM character_chats WHERE user_id=? AND is_deleted=0 ORDER BY modified_at DESC LIMIT 1',
            need('user_id'),
          )?.novel_id || null,
      })
    if (path === '/api/chats/delete' && method === 'POST') {
      const result = run(
        'UPDATE character_chats SET is_deleted=1 WHERE chat_id=? AND user_id=?',
        need('chat_id'),
        need('user_id'),
      )
      if (!result.changes) fail(404, '对话不存在或无权删除')
      return ok({ status: 'deleted', chat_id: q('chat_id') })
    }
    if (path === '/api/chats/remove-characters' && method === 'POST') {
      const n = getNovel(need('novel_id'))
      if (n.user_id !== need('user_id')) fail(403, '无权移除')
      run(
        'UPDATE novel_characters SET is_deleted=1 WHERE character_id=? AND novel_id=?',
        need('character_id'),
        n.novel_id,
      )
      return ok({ status: 'removed', character_id: q('character_id') })
    }
    if (path === '/api/memories/list' && method === 'GET') {
      const args = [need('user_id'), need('novel_id')]
      let sql =
        'SELECT m.*,n.character_snapshot FROM memories m JOIN novel_characters n ON n.character_id=m.character_id WHERE m.user_id=? AND m.novel_id=?'
      if (q('character_id')) {
        sql += ' AND m.character_id=?'
        args.push(q('character_id'))
      }
      return ok({
        memories: all(sql + ' ORDER BY m.created_at DESC', ...args).map(
          (m) => ({
            id: m.memory_id,
            character_name: json(m.character_snapshot).name || '',
            memory_type: m.memory_type,
            content: m.content,
            created_at: m.created_at,
            expires_at: m.expires_at,
            recall_count: m.recall_count,
          }),
        ),
      })
    }
    if (path === '/api/memories/delete' && method === 'POST') {
      transaction(() => {
        run('DELETE FROM memory_bm25 WHERE memory_id=?', need('memory_id'))
        run('DELETE FROM memories WHERE memory_id=?', q('memory_id'))
      })
      return ok({ status: 'deleted', memory_id: q('memory_id') })
    }
    if (path === '/api/memories/update-expiry' && method === 'POST') {
      const result = run(
        'UPDATE memories SET expires_at=?,updated_at=? WHERE memory_id=?',
        body.expires_at ?? null,
        Date.now(),
        need('memory_id'),
      )
      if (!result.changes) fail(404, '记忆不存在')
      return ok({
        status: 'updated',
        memory_id: q('memory_id'),
        expires_at: body.expires_at ?? null,
      })
    }
    if (path === '/api/memories/clear' && method === 'POST') {
      const result = transaction(() => {
        const args = [need('user_id'), need('novel_id'), need('character_id')]
        run(
          'DELETE FROM memory_bm25 WHERE memory_id IN (SELECT memory_id FROM memories WHERE user_id=? AND novel_id=? AND character_id=?)',
          ...args,
        )
        return run(
          'DELETE FROM memories WHERE user_id=? AND novel_id=? AND character_id=?',
          ...args,
        )
      })
      return ok({ status: 'cleared', deleted_count: result.changes })
    }
    if (path === '/api/agent-models' && method === 'GET') {
      if (!agent?.models) fail(503, 'DSH 模型目录服务未就绪')
      return ok(await agent.models())
    }
    if (path === '/api/settings/global' && method === 'GET') {
      const settings = safeSettings(
        merge(defaultGlobal, readSettings('global')),
      )
      settings.image = {
        ...settings.image,
        key_configured: false,
        key_source: 'dsh',
        key_masked: '',
      }
      return ok({
        settings,
        roles,
        updated_at: Object.fromEntries(
          all(
            "SELECT key,updated_at FROM app_settings WHERE scope='global' AND target_id=''",
          ).map((r) => [r.key, r.updated_at]),
        ),
      })
    }
    if (path === '/api/settings/global' && method === 'PUT') {
      const unknown = Object.keys(body.settings || {}).filter(
        (k) => !(k in defaultGlobal),
      )
      if (unknown.length) fail(400, `未知设置项：${unknown.join(',')}`)
      const settings = { ...body.settings }
      if (Object.hasOwn(settings, 'models')) {
        const models = settings.models
        if (!models || typeof models !== 'object' || Array.isArray(models) || Object.keys(models).some(key => !['work', 'character'].includes(key))) fail(422, '模型设置只支持 work 和 character')
        const normalized = {}
        for (const key of ['work', 'character']) {
          if (!Object.hasOwn(models, key)) continue
          if (models[key] === null) normalized[key] = null
          else {
            if (!agent?.validateSelection) fail(503, 'DSH 模型目录服务未就绪')
            normalized[key] = await agent.validateSelection(models[key])
          }
        }
        settings.models = normalized
      }
      transaction(() => {
        if (Object.hasOwn(settings, 'models'))
          settings.models = { ...merge(defaultGlobal, readSettings('global')).models, ...settings.models }
        saveSettings('global', '', settings)
      })
      return ok({
        status: 'saved',
        keys: Object.keys(body.settings || {}),
        engine_reloaded: true,
      })
    }
    if (path === '/api/settings/project' && method === 'GET') {
      const scope = need('scope'),
        target = need('target_id')
      owner(scope, target, need('user_id'))
      return ok({
        settings: safeSettings(
          merge(defaultProject, readSettings(scope, target)),
        ),
        updated_at: Object.fromEntries(
          all(
            'SELECT key,updated_at FROM app_settings WHERE scope=? AND target_id=?',
            scope,
            target,
          ).map((r) => [r.key, r.updated_at]),
        ),
        characters: projectChars(scope, target),
        evolutions:
          scope === 'world'
            ? all(
                'SELECT evolution_id,status,current_round,current_scene_id FROM world_evolutions WHERE world_id=? AND is_deleted=0',
                target,
              )
            : all(
                'SELECT evolution_id,status,current_round,current_scene_id FROM world_evolutions WHERE evolution_id=(SELECT evolution_id FROM novels WHERE novel_id=?) AND is_deleted=0',
                target,
              ),
        roles: roles.filter((r) => r.key !== 'world_builder'),
      })
    }
    if (path === '/api/settings/project' && method === 'PUT') {
      owner(body.scope, body.target_id, body.user_id)
      if (Object.keys(body.settings || {}).some((k) => !(k in defaultProject)))
        fail(400, '未知设置项')
      transaction(() =>
        saveSettings(body.scope, body.target_id, body.settings || {}),
      )
      return ok({ status: 'saved', keys: Object.keys(body.settings || {}) })
    }
    if (path === '/api/settings/runtime' && method === 'GET') {
      const scope = q('scope') || 'global',
        target = q('target_id') || ''
      if (scope !== 'global' && target) owner(scope, target, need('user_id'))
      return ok({
        global: safeSettings(merge(defaultGlobal, readSettings('global'))),
        project: safeSettings(
          merge(
            defaultProject,
            scope === 'global' ? {} : readSettings(scope, target),
          ),
        ),
        scope,
        target_id: target,
      })
    }
    if (path === '/api/settings/reset' && method === 'POST') {
      if (!['world', 'novel', 'global'].includes(body.scope))
        fail(400, '非法 scope')
      if (body.scope !== 'global')
        owner(body.scope, body.target_id, body.user_id)
      run(
        'DELETE FROM app_settings WHERE scope=? AND target_id=? AND key=?',
        body.scope,
        body.scope === 'global' ? '' : body.target_id,
        body.key,
      )
      return ok({ status: 'reset', key: body.key, engine_reloaded: true })
    }
    if (path === '/api/settings/reload-engine' && method === 'POST')
      return ok({
        status: 'ok',
        reloaded: true,
        runtime: 'node',
        note: '原生服务每次请求读取设置，无独立引擎需要重启',
      })
    if (path === '/api/settings/image-key')
      fail(409, '模型密钥由 DSH 管理，请在 DSH 模型设置中配置')
    if (path === '/api/settings/characters' && method === 'PUT') {
      owner(body.scope, body.target_id, body.user_id)
      const allowed = [
        'identity',
        'personality',
        'speech_style',
        'goal',
        'attitudes',
        'backstory',
        'initial_location',
        'initial_state',
        'voice_id',
        'voice_speed',
      ]
      const count = transaction(() => {
        let count = 0
        for (const c of body.characters || []) {
          if (body.scope === 'novel') {
            if (c.story_context !== undefined)
              count += Number(
                run(
                  'UPDATE novel_characters SET story_context=? WHERE character_id=? AND novel_id=?',
                  c.story_context,
                  c.id,
                  body.target_id,
                ).changes,
              )
          } else {
            const entries = Object.entries(c).filter(([key]) =>
              allowed.includes(key),
            )
            if (entries.length)
              count += Number(
                run(
                  `UPDATE world_characters SET ${entries.map(([key]) => `${key}=?`).join(',')} WHERE character_id=? AND world_id=?`,
                  ...entries.map(([key, value]) =>
                    key === 'attitudes' ? JSON.stringify(normalizeAttitudes(value)) : value,
                  ),
                  c.id,
                  body.target_id,
                ).changes,
              )
          }
        }
        return count
      })
      return ok({ status: 'saved', count })
    }
    if (path === '/api/settings/memories' && method === 'GET') {
      const e = getEvolution(need('evolution_id'), need('user_id')),
        args = [e.evolution_id]
      let sql = 'SELECT * FROM story_memories WHERE evolution_id=?'
      if (q('character')) {
        sql += ' AND character=?'
        args.push(q('character'))
      }
      args.push(Math.min(1000, Math.max(1, Number(q('limit')) || 200)))
      const memories = all(sql + ' ORDER BY seq DESC LIMIT ?', ...args).map(
        (m) => ({ ...m, tags: json(m.tags, []) }),
      )
      return ok({
        memories,
        characters: all(
          'SELECT DISTINCT character FROM story_memories WHERE evolution_id=?',
          e.evolution_id,
        ).map((r) => r.character),
        count: memories.length,
      })
    }
    if (path === '/api/settings/memories' && method === 'POST') {
      getEvolution(body.evolution_id, body.user_id)
      if (!body.content?.trim() || body.content.length > 2000)
        fail(422, '记忆正文长度须在 1-2000 之间')
      const mid = id('mem')
      transaction(() => {
        run(
          'INSERT INTO story_memories(memory_id,evolution_id,character,chapter,scene_id,turn,kind,content,source,certainty,emotion,weight,tags,visible_to,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          mid,
          body.evolution_id,
          body.character || '',
          body.chapter || 1,
          body.scene_id || null,
          body.turn || 0,
          kindSet.has(body.kind) ? body.kind : 'event',
          body.content,
          sourceSet.has(body.source) ? body.source : 'witnessed',
          body.certainty || 'certain',
          body.emotion || '',
          body.weight ?? 0.5,
          JSON.stringify(body.tags || []),
          '[]',
          Date.now(),
        )
        store.indexMemory(mid, body.content)
      })
      return ok({ status: 'created', memory_id: mid })
    }
    if (path === '/api/settings/memories' && method === 'PUT') {
      memoryOwner(body.memory_id, body.user_id)
      const allowed = [
        'content',
        'chapter',
        'kind',
        'source',
        'certainty',
        'emotion',
        'weight',
        'tags',
      ]
      const fields = Object.entries(body).filter(
        ([k, v]) => allowed.includes(k) && v !== null,
      )
      if (body.kind && !kindSet.has(body.kind)) fail(400, 'kind 不合法')
      if (body.source && !sourceSet.has(body.source)) fail(400, 'source 不合法')
      if (
        body.content !== undefined &&
        (!body.content?.trim() || body.content.length > 2000)
      )
        fail(422, '记忆正文长度须在 1-2000 之间')
      transaction(() => {
        if (fields.length)
          run(
            `UPDATE story_memories SET ${fields.map(([k]) => `${k}=?`).join(',')} WHERE memory_id=?`,
            ...fields.map(([k, v]) => (k === 'tags' ? JSON.stringify(v) : v)),
            body.memory_id,
          )
        if (body.content !== undefined)
          store.indexMemory(body.memory_id, body.content)
      })
      return ok({
        status: fields.length ? 'updated' : 'unchanged',
        memory_id: body.memory_id,
      })
    }
    if (path === '/api/settings/memories/delete' && method === 'POST') {
      memoryOwner(body.memory_id, body.user_id)
      transaction(() => {
        run('DELETE FROM story_memory_bm25 WHERE memory_id=?', body.memory_id)
        run('DELETE FROM story_memories WHERE memory_id=?', body.memory_id)
      })
      return ok({ status: 'deleted', memory_id: body.memory_id })
    }
    if (path === '/api/settings/care-level' && method === 'GET')
      return ok({
        level:
          one(
            'SELECT level FROM care_settings WHERE user_id=? AND novel_id=? AND character_id=?',
            need('user_id'),
            need('novel_id'),
            need('character_id'),
          )?.level ?? 80,
      })
    if (path === '/api/settings/update-care-level' && method === 'POST') {
      if (!Number.isInteger(body.level) || body.level < 0 || body.level > 100)
        fail(422, '关怀等级必须为 0-100')
      run(
        'INSERT OR REPLACE INTO care_settings(user_id,novel_id,character_id,level) VALUES (?,?,?,?)',
        body.user_id,
        body.novel_id,
        body.character_id,
        body.level,
      )
      return ok({ status: 'updated', level: body.level })
    }
    if (path === '/media/portraits' && method === 'GET') {
      const e = getEvolution(need('evolution_id'), need('user_id')),
        latest = new Map()
      for (const row of all(
        'SELECT * FROM image_assets WHERE evolution_id=? ORDER BY created_at DESC,rowid DESC',
        e.evolution_id,
      ))
        if (!latest.has(`${row.character}:${row.kind}`))
          latest.set(`${row.character}:${row.kind}`, row)
      const rows = [...latest.values()]
      return ok({
        characters: store
          .characters(e.world_id)
          .map(
            ({ name, identity, accent_color, portrait_url, fullbody_url }) => ({
              name,
              identity,
              accent_color,
              portrait_url,
              fullbody_url,
            }),
          ),
        latest: rows.map(
          ({
            asset_id,
            character,
            kind,
            status,
            url,
            size,
            prompt,
            error,
            bytes,
          }) => ({
            asset_id,
            character,
            kind,
            status,
            url,
            size,
            prompt,
            error,
            bytes,
          }),
        ),
        pending: rows.filter((r) => ['queued', 'running'].includes(r.status))
          .length,
      })
    }
    if (path.startsWith('/media/images/') && method === 'GET') {
      const match = path.match(/^\/media\/images\/([A-Za-z0-9_-]+)\.png$/)
      if (!match) fail(404, '图片不存在')
      const asset = one(
        "SELECT file_path FROM image_assets WHERE asset_id=? AND status='done'",
        match[1],
      )
      if (!asset?.file_path) fail(404, '图片不存在')
      const root = store.dataDir,
        file = resolve(root, asset.file_path.replace(/^data[\\/]/, ''))
      if (!existsSync(file)) fail(404, '图片不存在')
      const rel = relative(realpathSync(root), realpathSync(file))
      if (rel.startsWith('..') || isAbsolute(rel))
        fail(403, '图片路径超出当前实例数据目录')
      return { filePath: file, headers: { 'Content-Type': 'image/png' } }
    }
    return undefined
  }
}
