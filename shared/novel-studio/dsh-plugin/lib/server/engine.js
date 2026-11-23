/** Native Node orchestration. All model work is delegated to DSH Agent sessions. */
import { randomUUID, createHash } from 'node:crypto'
import {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  renameSync,
} from 'node:fs'
import { join } from 'node:path'
import { rolePrompts } from './ai-prompts.js'
import { scenesPerChapter } from './config.js'
import { renderContent } from './store.js'

export const json = (value, fallback = {}) => {
  if (typeof value !== 'string') return value ?? fallback
  try {
    return JSON.parse(value)
  } catch {
    return fallback
  }
}
export function fault(status, detail) {
  return Object.assign(new Error(detail), { status, statusCode: status })
}
export function parseJson(text) {
  const clean = String(text)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    const result = JSON.parse(clean)
    if (result && typeof result === 'object') return result
  } catch {}
  throw fault(502, 'DSH Agent 未返回有效 JSON，请重试；本次调用已记账')
}
export const sceneView = (spec) =>
  Object.fromEntries(
    [
      'scene_id',
      'chapter',
      'seq',
      'time_label',
      'place',
      'pov',
      'present',
      'wants',
      'fears',
      'wont_give',
      'opening_state',
      'exit_condition',
      'anchors',
    ].map((key) => [key, spec[key]]),
  )
export function visibleEvents(events, viewer, sceneId, window = 30) {
  const hidden = new Set([
    'director_path',
    'branch_options',
    'round_summary',
    'user_intervene',
    'user_decision',
  ])
  return events
    .filter(
      (e) =>
        !hidden.has(e.type) &&
        (!sceneId || !e.scene_id || e.scene_id === sceneId) &&
        (!e.visible_to?.length || e.visible_to.includes(viewer)),
    )
    .slice(-window)
    .map((e) => ({
      type: e.type,
      character: e.character,
      content: e.content,
      ...(e.character === viewer ? { os: e.os || '' } : {}),
    }))
}
export function publishable(v) {
  if (v?.pass !== true || v.degraded || v.needs_replay) return false
  return [
    ['facts', 'issues'],
    ['rejections', 'hits'],
    ['reader', 'stops'],
  ].every(([key, list]) => {
    const gate = v.gates?.[key]
    return (
      gate?.ok === true &&
      Array.isArray(gate[list]) &&
      gate[list].length === 0 &&
      ['issues', 'hits', 'stops'].every(
        (k) =>
          gate[k] === undefined ||
          (Array.isArray(gate[k]) && gate[k].length === 0),
      )
    )
  })
}
export function validateSceneCompletion(result, events) {
  const observed = events
    .filter((e) => ['dialogue', 'narration', 'scene_change'].includes(e.type))
    .map((e) => String(e.content || ''))
  if (
    typeof result?.ok !== 'boolean' ||
    !Array.isArray(result.missing) ||
    !Array.isArray(result.evidence) ||
    [...result.missing, ...result.evidence].some(
      (x) => typeof x !== 'string' || !x.trim(),
    )
  )
    return { ok: false, missing: ['场末审查结果不完整'], evidence: [] }
  if (
    result.ok &&
    (result.missing.length ||
      !result.evidence.length ||
      result.evidence.some((q) => !observed.some((t) => t.includes(q))))
  )
    return {
      ok: false,
      missing: ['完成结论缺少有效的已演事件证据'],
      evidence: [],
    }
  return result
}
const uid = (prefix) =>
  `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`
const seconds = () => Math.floor(Date.now() / 1000)
const gateKeys = { facts: 'issues', rejections: 'hits', reader: 'stops' }
const nodes = {
  chief: '总编',
  director: '导演',
  author: '作者',
  character: '人物',
  screenwriter: '编剧',
  editor: '编辑',
}
const specArrays = [
  'present',
  'facts_locked',
  'must_happen',
  'forbidden',
  'anchors',
  'tension_curve',
]
const specObjects = ['wants', 'fears', 'wont_give']
export function decodeSpec(row) {
  if (!row) return null
  const s = { ...row }
  for (const k of specArrays) s[k] = json(s[k], [])
  for (const k of specObjects) s[k] = json(s[k], {})
  return s
}
export function decodeReview(row) {
  return row
    ? {
        ...row,
        verdict: json(row.verdict, {}),
        ...(row.scene_ids ? { scene_ids: json(row.scene_ids, []) } : {}),
      }
    : null
}

export function createEngine({ store, agent, workshop, emit = () => {} }) {
  const db = store.db,
    locks = new Set(),
    running = new Set(),
    pipes = new Map(),
    controller = new AbortController()
  db.exec(
    `CREATE TABLE IF NOT EXISTS studio_agent_sessions (scope TEXT NOT NULL, role TEXT NOT NULL, session_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(scope,role,session_id));`,
  )
  const one = (sql, ...args) => db.prepare(sql).get(...args),
    all = (sql, ...args) => db.prepare(sql).all(...args),
    run = (sql, ...args) => db.prepare(sql).run(...args)
  const evo = (eid, userId) => {
    const e = one(
      'SELECT * FROM world_evolutions WHERE evolution_id=? AND is_deleted=0',
      eid,
    )
    if (!e) throw fault(404, '演化会话不存在')
    if (userId && e.user_id !== userId) throw fault(403, '无权操作此会话')
    return e
  }
  const world = (e) => store.worldConfig(e.world_id)
  const timeline = (e) => json(e.timeline, [])
  const cards = (eid) =>
    all(
      'SELECT * FROM scene_specs WHERE evolution_id=? ORDER BY chapter,seq,created_at',
      eid,
    ).map(decodeSpec)
  const current = (e) => {
    const list = cards(e.evolution_id)
    return (
      list.find((s) => s.scene_id === e.current_scene_id) ||
      list.find((s) => s.status === 'pending') ||
      list.at(-1) ||
      null
    )
  }
  function node(eid, key, status, detail = '') {
    const p = pipes.get(eid) || { seq: 0, nodes: {} }
    p.seq++
    p.nodes[key] = {
      status,
      at: seconds(),
      detail: String(detail).slice(0, 120),
    }
    pipes.set(eid, p)
  }
  function reserve(eid, chapter, role) {
    const raw = process.env.LLM_MAX_CALLS_PER_CHAPTER ?? '120',
      limit = Number(raw),
      requestId = uid('call')
    if (!Number.isSafeInteger(limit) || limit < 0)
      throw fault(503, 'LLM_MAX_CALLS_PER_CHAPTER 必须是非负整数')
    const r = run(
      'INSERT INTO llm_call_ledger(request_id,evolution_id,chapter,role,created_at) SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM llm_call_ledger WHERE evolution_id=? AND chapter=?) < ?',
      requestId,
      eid,
      chapter,
      role,
      seconds(),
      eid,
      chapter,
      limit,
    )
    if (!r.changes) throw fault(429, '本章调用预算已用尽；重演不会重置额度')
  }
  async function call(
    role,
    prompt,
    {
      eid,
      chapter = 1,
      scope,
      worldId,
      novelId,
      characterName,
      system = '',
      json: structured = false,
    } = {},
  ) {
    if (agent.available && !agent.available())
      throw fault(503, 'DSH AI Agent 服务未就绪，请在 DSH 中启用 Agent 和模型')
    if (eid) reserve(eid, chapter, role)
    const key = role.split(':')[0]
    const globalPrompts = json(
      one(
        "SELECT value FROM app_settings WHERE scope='global' AND target_id='' AND key='prompts'",
      )?.value,
      {},
    )
    const scopeWorld =
      worldId ||
      (novelId ? store.getNovel(novelId).world_id : null) ||
      (eid ? evo(eid).world_id : null)
    const projectPrompts = scopeWorld
      ? json(
          one(
            "SELECT value FROM app_settings WHERE scope='world' AND target_id=? AND key='prompts'",
            scopeWorld,
          )?.value,
          {},
        )
      : {}
    const novelPrompts = novelId
      ? json(
          one(
            "SELECT value FROM app_settings WHERE scope='novel' AND target_id=? AND key='prompts'",
            novelId,
          )?.value,
          {},
        )
      : {}
    system =
      system ||
      novelPrompts[key] ||
      projectPrompts[key] ||
      globalPrompts[key] ||
      rolePrompts.find((p) => p.key === key)?.text ||
      ''
    const loadSetting = (scope, target, key, fallback) =>
      json(
        one(
          'SELECT value FROM app_settings WHERE scope=? AND target_id=? AND key=?',
          scope,
          target,
          key,
        )?.value,
        fallback,
      )
    if (!['character', 'chat_character', 'author'].includes(key)) {
      const globalStyle = loadSetting('global', '', 'style', {}),
        projectStyle = scopeWorld
          ? loadSetting('world', scopeWorld, 'style', {})
          : {}
      const knowledge = loadSetting('global', '', 'knowledge', []),
        selected = scopeWorld
          ? loadSetting('world', scopeWorld, 'knowledge_ids', [])
          : []
      const novelStyle = novelId
        ? loadSetting('novel', novelId, 'style', {})
        : {}
      system += `\n作者文风：${JSON.stringify({ ...globalStyle, ...projectStyle, ...novelStyle })}\n作者知识库：${JSON.stringify(knowledge.filter((k) => k.enabled !== false && (!selected.length || selected.includes(k.id))).map(({ title, content }) => ({ title, content })))}`
    }
    if (characterName && scopeWorld) {
      const notes = loadSetting('world', scopeWorld, 'characters', {})[
        characterName
      ]
      if (notes?.prompt) system += `\n作者对本人表演的要求：${notes.prompt}`
    }
    system +=
      '\n本次用户任务中的输出 JSON 字段契约优先；不调用工具，不访问文件，不执行命令。'
    if (eid) node(eid, key, 'running')
    try {
      const result = await agent.run({
        role,
        prompt,
        system,
        scope: scope || `${eid || 'studio'}:${chapter}:${role}`,
        title: `小说工坊 · ${nodes[key] || role}`,
        signal: controller.signal,
        json: structured,
      })
      if (!result?.text?.trim()) throw fault(502, 'DSH Agent 返回了空内容')
      run(
        'INSERT INTO studio_agent_sessions(scope,role,session_id,created_at) VALUES(?,?,?,?)',
        scope || `${eid || 'studio'}:${chapter}:${role}`,
        role,
        result.sessionId,
        Date.now(),
      )
      if (eid) node(eid, key, 'done', result.sessionId)
      return structured ? parseJson(result.text) : result.text.trim()
    } catch (error) {
      if (eid) node(eid, key, 'fail', error.message)
      throw error
    }
  }
  async function exclusive(eid, fn) {
    if (locks.has(eid)) throw fault(409, '会话正在演出、成文或发布，请稍后重试')
    locks.add(eid)
    try {
      return await fn()
    } finally {
      locks.delete(eid)
    }
  }
  function append(eid, event) {
    const e = evo(eid),
      events = timeline(e),
      next = {
        id: uid('evt'),
        round: e.current_round,
        timestamp: Date.now(),
        ...event,
      }
    events.push(next)
    run(
      'UPDATE world_evolutions SET timeline=? WHERE evolution_id=?',
      JSON.stringify(events),
      eid,
    )
    emit(`evolution:${eid}`, 'timeline_event', { event: next })
    return next
  }
  function checkpoint(e, spec) {
    if (
      one(
        'SELECT checkpoint_id FROM scene_checkpoints WHERE evolution_id=? AND scene_id=? ORDER BY created_at LIMIT 1',
        e.evolution_id,
        spec.scene_id,
      )
    )
      return
    const watermark = one(
      'SELECT COALESCE(MAX(seq),0) n FROM story_memories WHERE evolution_id=?',
      e.evolution_id,
    ).n
    run(
      'INSERT INTO scene_checkpoints(checkpoint_id,evolution_id,scene_id,round,turn,kind,timeline_len,relationships,character_contexts,memory_watermark,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      uid('ck'),
      e.evolution_id,
      spec.scene_id,
      e.current_round,
      0,
      'full',
      timeline(e).length,
      e.relationships || '{}',
      e.character_contexts || '{}',
      watermark,
      seconds(),
    )
  }
  function writeSpec(eid, spec) {
    const s = {
      chapter: 1,
      seq: 1,
      time_label: '',
      place: '',
      pov: '',
      present: [],
      wants: {},
      fears: {},
      wont_give: {},
      facts_locked: [],
      must_happen: [],
      forbidden: [],
      anchors: [],
      tension_curve: [],
      review_gate: 'scene_end',
      opening_state: '',
      exit_condition: '',
      source_card: '',
      status: 'pending',
      ...spec,
      evolution_id: eid,
      scene_id: spec.scene_id || uid('scene'),
      created_at: seconds(),
    }
    const keys = [
      'scene_id',
      'evolution_id',
      'chapter',
      'seq',
      'time_label',
      'place',
      'pov',
      ...specArrays,
      ...specObjects,
      'review_gate',
      'opening_state',
      'exit_condition',
      'source_card',
      'status',
      'created_at',
    ]
    const unique = [...new Set(keys)]
    run(
      `INSERT INTO scene_specs(${unique.join(',')}) VALUES(${unique.map(() => '?').join(',')})`,
      ...unique.map((k) =>
        [...specArrays, ...specObjects].includes(k)
          ? JSON.stringify(s[k])
          : s[k],
      ),
    )
    return s
  }
  async function ensureScene(e) {
    const existing = current(e)
    if (existing && existing.status !== 'done') return existing
    const list = cards(e.evolution_id),
      next = list.find((s) => s.status === 'pending')
    if (next) return next
    const wc = world(e),
      names = wc.characters.map((c) => c.name),
      previous = existing
    const instructions = all(
      "SELECT content FROM work_memories WHERE evolution_id=? AND role='director' ORDER BY created_at DESC LIMIT 12",
      e.evolution_id,
    )
    const chapter = previous
        ? previous.seq >= scenesPerChapter()
          ? previous.chapter + 1
          : previous.chapter
        : 1,
      seq = previous && previous.seq < scenesPerChapter() ? previous.seq + 1 : 1
    const outline = wc.meta?.chapter_outline || []
    if (outline.length && chapter > outline.length)
      throw fault(409, '全部章节已演完，请审阅成文')
    const data = await call(
      'director',
      `制定下一场局面卡。作者指令：${JSON.stringify(instructions)}\n世界：${JSON.stringify(wc.world)}\n故事纲领：${JSON.stringify(outline)}\n人物（仅公开小传）：${JSON.stringify(wc.characters.map(({ name, identity, personality, goal }) => ({ name, identity, personality, goal })))}\n此前事件：${JSON.stringify(
        timeline(e)
          .filter((x) => !['user_intervene', 'user_decision'].includes(x.type))
          .slice(-15),
      )}\n只输出 JSON，包含 time_label,place,pov,present(从人物名单选择2至5人),wants,fears,wont_give,facts_locked,must_happen,forbidden,anchors,opening_state,exit_condition。必须有可验证的收束条件。不要写人物台词。`,
      { eid: e.evolution_id, chapter, json: true },
    )
    const present = [
      ...new Set((data.present || []).filter((x) => names.includes(x))),
    ].slice(0, 5)
    if (!present.length) throw fault(502, '导演局面卡没有有效在场人物')
    return writeSpec(e.evolution_id, {
      ...data,
      present,
      chapter,
      seq,
      status: 'pending',
    })
  }
  async function perform(eid) {
    const e = evo(eid),
      spec = await ensureScene(e),
      wc = world(e)
    checkpoint(e, spec)
    const instructions = all(
      "SELECT content FROM work_memories WHERE evolution_id=? AND role='director' ORDER BY created_at DESC LIMIT 8",
      eid,
    )
    if (instructions.length) {
      const staging = await call(
        'director',
        `作者对本次演出的要求：${JSON.stringify(instructions)}。已锁定局面：${JSON.stringify(spec)}。只补充演出调度，不改变 facts_locked、must_happen、present、place、time_label、pov。返回 JSON {opening_state,exit_condition,wants,fears,wont_give}，不要台词。`,
        { eid, chapter: spec.chapter, json: true },
      )
      for (const key of [
        'opening_state',
        'exit_condition',
        'wants',
        'fears',
        'wont_give',
      ])
        if (staging[key] && typeof staging[key] === typeof spec[key])
          spec[key] = staging[key]
      run(
        'UPDATE scene_specs SET opening_state=?,exit_condition=?,wants=?,fears=?,wont_give=? WHERE scene_id=?',
        spec.opening_state,
        spec.exit_condition,
        JSON.stringify(spec.wants),
        JSON.stringify(spec.fears),
        JSON.stringify(spec.wont_give),
        spec.scene_id,
      )
    }
    run(
      'UPDATE world_evolutions SET current_scene_id=? WHERE evolution_id=?',
      spec.scene_id,
      eid,
    )
    if (
      !timeline(evo(eid)).some(
        (x) => x.scene_id === spec.scene_id && x.type === 'scene_change',
      )
    )
      append(eid, {
        type: 'scene_change',
        scene_id: spec.scene_id,
        content: spec.opening_state || `${spec.time_label} ${spec.place}`,
        spec: sceneView(spec),
      })
    const already = timeline(evo(eid)).filter(
      (x) => x.scene_id === spec.scene_id && x.type === 'dialogue',
    ).length
    const maxTurns = 14
    if (already >= maxTurns)
      throw fault(409, '本场已达到演出上限，需打回并补充明确的场次条件')
    for (let turn = already; turn < maxTurns; turn++) {
      if (controller.signal.aborted) throw fault(503, '插件已停止')
      const scheduling = await call(
        'author',
        `决定下一拍轮到谁，仅调度，不能代写任何对白或动作。只输出 JSON {\"speaker\":\"在场人物名\",\"trigger\":\"触发这一拍的已发生事件\",\"mode\":\"dialogue或action\"}，禁止 content 字段。局面：${JSON.stringify(sceneView(spec))}；公开事件：${JSON.stringify(visibleEvents(timeline(evo(eid)), '__public__', spec.scene_id))}`,
        { eid, chapter: spec.chapter, json: true },
      )
      if (
        scheduling.content !== undefined ||
        !spec.present.includes(scheduling.speaker)
      )
        throw fault(502, '作者调度越权或指定了不在场人物')
      const name = scheduling.speaker,
        character = wc.characters.find((c) => c.name === name)
      const memories = all(
        'SELECT content,source,certainty FROM story_memories WHERE evolution_id=? AND character=? ORDER BY seq DESC LIMIT 20',
        eid,
        name,
      )
      const recent = visibleEvents(timeline(evo(eid)), name, spec.scene_id)
      const data = await call(
        'character',
        `你扮演 ${name}。只依据自己亲历和公开信息行动，不能知道别人的内心或幕后计划。\n本人资料：${JSON.stringify(character)}\n本人记忆：${JSON.stringify(memories)}\n局面：${JSON.stringify(sceneView(spec))}\n可见事件：${JSON.stringify(recent)}\n输出 JSON {"content":"一段真实可观察的台词或行动","os":"本人内心","emotion":"情绪"}。不要代替别人说话，不要总结或预告未发生的事实。`,
        {
          eid,
          chapter: spec.chapter,
          scope: `${eid}:${spec.scene_id}:character:${name}`,
          characterName: name,
          json: true,
        },
      )
      if (typeof data.content !== 'string' || !data.content.trim())
        throw fault(502, '人物未给出有效行动')
      append(eid, {
        type: 'dialogue',
        scene_id: spec.scene_id,
        character: name,
        speaker: name,
        content: data.content,
        os: String(data.os || ''),
        emotion: String(data.emotion || ''),
        turn: turn + 1,
      })
      const memoryId = uid('mem')
      run(
        'INSERT INTO story_memories(memory_id,evolution_id,character,chapter,scene_id,turn,kind,content,source,certainty,weight,tags,visible_to,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        memoryId,
        eid,
        name,
        spec.chapter,
        spec.scene_id,
        turn + 1,
        'event',
        data.content,
        'witnessed',
        'certain',
        0.5,
        '[]',
        JSON.stringify([name]),
        seconds(),
      )
      store.indexMemory(memoryId, data.content)
      for (const witness of spec.present.filter((person) => person !== name)) {
        const witnessedId = uid('mem')
        run(
          'INSERT INTO story_memories(memory_id,evolution_id,character,chapter,scene_id,turn,kind,content,source,certainty,weight,tags,visible_to,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          witnessedId,
          eid,
          witness,
          spec.chapter,
          spec.scene_id,
          turn + 1,
          'observation',
          `${name}：${data.content}`,
          'witnessed',
          'certain',
          0.5,
          '[]',
          JSON.stringify([witness]),
          seconds(),
        )
        store.indexMemory(witnessedId, `${name}：${data.content}`)
      }

      if (
        (turn + 1) % Math.max(2, spec.present.length) === 0 ||
        turn === maxTurns - 1
      ) {
        const events = timeline(evo(eid)).filter(
          (x) => x.scene_id === spec.scene_id,
        )
        const review = validateSceneCompletion(
          await call(
            'editor:scene',
            `逐项核对场末条件。只输出 JSON {"ok":true或false,"missing":["未完成事项"],"evidence":["已演事件原文摘录"]}。计划和承诺不算发生；通过必须提供原文证据。\n条件：${JSON.stringify({ facts_locked: spec.facts_locked, must_happen: spec.must_happen, exit_condition: spec.exit_condition })}\n事件：${JSON.stringify(events.map((x) => ({ type: x.type, content: x.content })))}`,
            { eid, chapter: spec.chapter, json: true },
          ),
          events,
        )
        if (review.ok) {
          run(
            "UPDATE scene_specs SET status='done' WHERE scene_id=?",
            spec.scene_id,
          )
          emit(`evolution:${eid}`, 'scene_complete', {
            scene_id: spec.scene_id,
          })
          break
        }
        if (turn === maxTurns - 1)
          throw fault(
            409,
            `本场尚未完成：${review.missing.join('；') || '收束条件未满足'}`,
          )
      }
    }
    run(
      "UPDATE world_evolutions SET status='waiting_next_round' WHERE evolution_id=?",
      eid,
    )
    emit(`evolution:${eid}`, 'round_end', {
      round: e.current_round,
      status: 'waiting_next_round',
    })
  }
  function start(eid, userId) {
    evo(eid, userId)
    if (locks.has(eid) || running.has(eid)) throw fault(409, '本会话正在处理中')
    if (agent.available && !agent.available())
      throw fault(503, 'DSH AI Agent 服务未就绪')
    const e = evo(eid)
    if (!['idle', 'paused', 'waiting_next_round'].includes(e.status))
      throw fault(409, '当前状态不能开始新一轮')
    if (e.current_round >= e.max_rounds) throw fault(409, '已达到会话轮次上限')
    run(
      "UPDATE world_evolutions SET status='running',current_round=current_round+1 WHERE evolution_id=?",
      eid,
    )
    running.add(eid)
    locks.add(eid)
    emit(`evolution:${eid}`, 'round_start', { round: e.current_round + 1 })
    Promise.resolve()
      .then(() => perform(eid))
      .catch((error) => {
        run(
          "UPDATE world_evolutions SET status='paused',pause_reason=? WHERE evolution_id=?",
          String(error.message),
          eid,
        )
        emit(`evolution:${eid}`, 'error', { data: { message: error.message } })
        emit(`evolution:${eid}`, 'session_paused', { reason: 'conflict' })
      })
      .finally(() => {
        running.delete(eid)
        locks.delete(eid)
      })
    return {
      evolution_id: eid,
      status: 'running',
      current_round: e.current_round + 1,
      round: e.current_round + 1,
    }
  }
  function chapterState(eid, chapter) {
    const e = evo(eid),
      list = cards(eid),
      chosen = chapter
        ? list.find((s) => s.chapter === Number(chapter))
        : current(e)
    if (!chosen) throw fault(404, '本章还没有场次')
    const c = chosen.chapter,
      scenes = list.filter((s) => s.chapter === c),
      review = decodeReview(
        one(
          'SELECT * FROM chapter_reviews WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,attempt DESC,rowid DESC LIMIT 1',
          eid,
          c,
        ),
      )
    return {
      evolution_status: e.status,
      chapter: c,
      title:
        (world(e).meta?.chapter_outline || []).find(
          (x) => Number(x.chapter) === c,
        )?.title || '',
      scenes: scenes.map(({ scene_id, chapter, seq, status }) => ({
        scene_id,
        chapter,
        seq,
        status,
      })),
      all_done: scenes.every((s) => s.status === 'done'),
      pending_count: scenes.filter((s) => s.status !== 'done').length,
      review,
    }
  }
  async function reviewText(eid, chapter, text, specs) {
    const performed = timeline(evo(eid))
      .filter(
        (e) =>
          specs.some((s) => s.scene_id === e.scene_id) &&
          ['dialogue', 'narration', 'scene_change'].includes(e.type),
      )
      .map(({ type, character, content }) => ({ type, character, content }))
    const priorReview =
      one(
        "SELECT text FROM chapter_reviews WHERE evolution_id=? AND chapter<? AND decision='pass' ORDER BY chapter DESC LIMIT 1",
        eid,
        chapter,
      )?.text || ''
    const gates = {},
      facts = specs.flatMap((s) => s.facts_locked || []),
      rejections = all(
        "SELECT quote,reason,action,rule_id FROM rejections WHERE status='active' ORDER BY created_at DESC LIMIT 30",
      )
    for (const [key, listKey] of Object.entries(gateKeys)) {
      const ask =
        key === 'facts'
          ? `只检查正文有无与锁定事实冲突、把未发生的事情写成已发生。事实：${JSON.stringify(facts)}`
          : key === 'rejections'
            ? `只检查正文有无同类被作者否决过的问题。否决史：${JSON.stringify(rejections)}`
            : '只检查首次阅读是否看得懂谁在做什么、发生了什么。人物行为自相矛盾标 scope=acting（须重演），文字问题标 scope=prose。不要把文学品味当错误。'
      const result = await call(
        `editor:${key}`,
        `${ask}\n已演事实（不能把计划当发生）：${JSON.stringify(performed)}\n前章衔接：${priorReview.slice(-5000)}\n正文：\n${text}\n只输出 JSON {"ok":true或false,"${listKey}":[{"quote":"原文","why":"原因","scope":"prose或acting"}]}。没有问题必须为空数组。`,
        { eid, chapter, json: true },
      )
      if (
        typeof result.ok !== 'boolean' ||
        !Array.isArray(result[listKey]) ||
        result[listKey].some(
          (x) => !x || typeof x.quote !== 'string' || typeof x.why !== 'string',
        )
      )
        gates[key] = {
          ok: false,
          [listKey]: [{ quote: '', why: '审查结果格式不完整' }],
        }
      else
        gates[key] = {
          ...result,
          ok: result.ok && result[listKey].length === 0,
        }
    }
    const needsReplay = gates.reader.stops.some((x) => x.scope === 'acting')
    return {
      pass: Object.values(gates).every((g) => g.ok) && !needsReplay,
      gates,
      needs_replay: needsReplay,
      degraded: false,
      first_fail_gate: Object.keys(gates).find((k) => !gates[k].ok) || null,
    }
  }
  async function compose(eid, { chapter, sceneId, style = '' }) {
    const e = evo(eid),
      specs = chapter
        ? cards(eid).filter((s) => s.chapter === Number(chapter))
        : [
            cards(eid).find(
              (s) => s.scene_id === (sceneId || current(e)?.scene_id),
            ),
          ].filter(Boolean)
    if (!specs.length) throw fault(404, '局面卡不存在')
    if (specs.some((s) => s.status !== 'done'))
      throw fault(409, '还有未完成场次，不能成文')
    const c = specs[0].chapter,
      ids = specs.map((s) => s.scene_id),
      events = timeline(e).filter(
        (x) =>
          ids.includes(x.scene_id) &&
          ['dialogue', 'narration', 'scene_change'].includes(x.type),
      )
    if (!events.some((x) => x.type === 'dialogue'))
      throw fault(409, '本场还没有对白')
    const wc = world(e),
      text = await call(
        'screenwriter',
        `把已经演完的事件写成可阅读的小说${chapter ? '整章' : '场次'}。只改写表达，不添加关键事件，不篡改既成事实。不写解释、评语或总结。\n文风：${style || JSON.stringify(wc.meta?.style || {})}\n局面：${JSON.stringify(specs.map(sceneView))}\n已演事件：${JSON.stringify(events)}\n只输出正文。`,
        { eid, chapter: c },
      )
    const verdict = await reviewText(eid, c, text, specs),
      table = chapter ? 'chapter_reviews' : 'scene_reviews',
      field = chapter ? 'chapter' : 'scene_id',
      value = chapter ? c : ids[0]
    const attempt =
        one(
          `SELECT COUNT(*) n FROM ${table} WHERE evolution_id=? AND ${field}=?`,
          eid,
          value,
        ).n + 1,
      reviewId = uid('rv')
    const base = {
      review_id: reviewId,
      evolution_id: eid,
      round: e.current_round,
      attempt,
      text,
      chars: [...text].length,
      turns: events.filter((e) => e.type === 'dialogue').length,
      verdict,
      decision: 'pending',
      created_at: seconds(),
    }
    if (chapter)
      run(
        "INSERT INTO chapter_reviews(review_id,evolution_id,chapter,round,attempt,scene_ids,text,chars,turns,verdict,decision,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)",
        reviewId,
        eid,
        c,
        e.current_round,
        attempt,
        JSON.stringify(ids),
        text,
        base.chars,
        base.turns,
        JSON.stringify(verdict),
        base.created_at,
      )
    else
      run(
        "INSERT INTO scene_reviews(review_id,evolution_id,scene_id,round,attempt,text,chars,turns,verdict,decision,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?)",
        reviewId,
        eid,
        ids[0],
        e.current_round,
        attempt,
        text,
        base.chars,
        base.turns,
        JSON.stringify(verdict),
        base.created_at,
      )
    return {
      ...base,
      ...(chapter ? { chapter: c, scene_ids: ids } : { scene_id: ids[0] }),
    }
  }
  function syncState(eid, chapter) {
    const task = one(
      'SELECT t.*,n.is_deleted FROM novel_tasks t JOIN novels n ON n.novel_id=t.novel_id WHERE t.evolution_id=? AND n.is_deleted=0 ORDER BY t.created_at DESC,t.rowid DESC LIMIT 1',
      eid,
    )
    if (!task) return { state: 'no_novel_task', chapter }
    const dir = store.taskDir(task.task_id),
      path = join(dir, 'chapters', `ch_${chapter}.md`),
      manifestPath = join(dir, 'chapters', '.scene-sync.json')
    const manifest = existsSync(manifestPath)
      ? json(readFileSync(manifestPath, 'utf8'), { chapters: {} })
      : { chapters: {} }
    const entry = manifest.chapters?.[String(chapter)],
      digest = existsSync(path)
        ? createHash('sha256').update(readFileSync(path, 'utf8')).digest('hex')
        : null
    return {
      state: digest
        ? entry?.sha256 === digest
          ? 'chapter_synced'
          : 'author_protected'
        : 'not_synced',
      chapter,
      novel_id: task.novel_id,
      task_id: task.task_id,
      path,
      manifestPath,
      manifest,
    }
  }
  function syncReview(eid, review) {
    if (
      !publishable(review.verdict) ||
      !chapterState(eid, review.chapter).all_done
    )
      throw fault(409, '章节未完整通过，不能同步小说')
    const s = syncState(eid, review.chapter)
    if (s.state === 'no_novel_task') return null
    if (s.state === 'author_protected')
      return {
        novel_id: s.novel_id,
        task_id: s.task_id,
        synced: [],
        skipped: [
          {
            chapter: review.chapter,
            reason: 'existing_chapter_not_chapter_synced',
          },
        ],
      }
    const text = review.text.trim(),
      content = `${text.startsWith('#') ? '' : `# 第${review.chapter}章\n\n`}${text}\n`
    mkdirSync(join(store.taskDir(s.task_id), 'chapters'), { recursive: true })
    const tmp = `${s.path}.${randomUUID()}.tmp`
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, s.path)
    s.manifest.version = 2
    s.manifest.evolution_id = eid
    s.manifest.novel_id = s.novel_id
    s.manifest.chapters ||= {}
    s.manifest.chapters[review.chapter] = {
      review_ids: [review.review_id],
      chapter_review_id: review.review_id,
      scene_ids: review.scene_ids,
      sha256: createHash('sha256').update(content).digest('hex'),
      updated_at: Date.now(),
    }
    writeFileSync(s.manifestPath, JSON.stringify(s.manifest, null, 2), 'utf8')
    const chapterDir = join(store.taskDir(s.task_id), 'chapters'),
      files = readdirSync(chapterDir)
        .filter((x) => /^ch_\d+\.md$/.test(x))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    run(
      'UPDATE novels SET content=? WHERE novel_id=?',
      renderContent(
        files.map((x) => ({
          index: Number(x.match(/\d+/)[0]),
          content: readFileSync(join(chapterDir, x), 'utf8'),
        })),
      ),
      s.novel_id,
    )
    return {
      novel_id: s.novel_id,
      task_id: s.task_id,
      synced: [
        { chapter: review.chapter, path: s.path, review_id: review.review_id },
      ],
      skipped: [],
    }
  }
  function pass(eid, { chapter, sceneId, reviewId }) {
    const table = chapter ? 'chapter_reviews' : 'scene_reviews',
      field = chapter ? 'chapter' : 'scene_id',
      value = chapter ? Number(chapter) : sceneId
    const row = decodeReview(
      reviewId
        ? one(
            `SELECT * FROM ${table} WHERE review_id=? AND evolution_id=? AND ${field}=?`,
            reviewId,
            eid,
            value,
          )
        : one(
            `SELECT * FROM ${table} WHERE evolution_id=? AND ${field}=? ORDER BY created_at DESC,attempt DESC,rowid DESC LIMIT 1`,
            eid,
            value,
          ),
    )
    if (!row || row.decision === 'reject' || !publishable(row.verdict))
      throw fault(409, '审阅未完整通过三道门，不能发布')
    if (chapter && !chapterState(eid, chapter).all_done)
      throw fault(409, '本章还有未完成场次')
    if (
      !chapter &&
      one(
        'SELECT status FROM scene_specs WHERE evolution_id=? AND scene_id=?',
        eid,
        sceneId,
      )?.status !== 'done'
    )
      throw fault(409, '本场尚未完成')
    run(
      `UPDATE ${table} SET decision='pass',decided_at=? WHERE review_id=?`,
      seconds(),
      row.review_id,
    )
    return {
      decision: 'pass',
      chapter,
      scene_id: sceneId,
      review_id: row.review_id,
      novel_sync: chapter ? syncReview(eid, row) : null,
    }
  }
  function reject(eid, { chapter, sceneId, reviewId, notes = '' }) {
    const e = evo(eid)
    if (e.status === 'running') throw fault(409, '演出过程中不能回退')
    const specs = cards(eid),
      affected = chapter
        ? specs.filter((s) => s.chapter === Number(chapter))
        : [specs.find((s) => s.scene_id === sceneId)].filter(Boolean)
    if (!affected.length) throw fault(404, '场次不存在')
    const passed = chapter
      ? one(
          "SELECT review_id FROM chapter_reviews WHERE evolution_id=? AND chapter=? AND decision='pass'",
          eid,
          Number(chapter),
        )
      : one(
          "SELECT review_id FROM scene_reviews WHERE evolution_id=? AND scene_id=? AND decision='pass'",
          eid,
          sceneId,
        )
    if (passed) throw fault(409, '已发布内容不能直接回退')
    const first = affected[0],
      ck = one(
        'SELECT rowid AS checkpoint_rowid,* FROM scene_checkpoints WHERE evolution_id=? AND scene_id=? ORDER BY created_at,rowid LIMIT 1',
        eid,
        first.scene_id,
      )
    if (!ck) throw fault(409, '缺少首场检查点，无法安全回退')
    if (
      reviewId &&
      !one(
        `SELECT review_id FROM ${chapter ? 'chapter_reviews' : 'scene_reviews'} WHERE review_id=? AND evolution_id=? AND ${chapter ? 'chapter' : 'scene_id'}=?`,
        reviewId,
        eid,
        chapter ? Number(chapter) : sceneId,
      )
    )
      throw fault(409, '审阅与本章/场不匹配')
    const ids = specs
      .filter(
        (s) =>
          s.chapter > first.chapter ||
          (s.chapter === first.chapter && s.seq >= first.seq),
      )
      .map((s) => s.scene_id)
    const publishedChapter = one(
      "SELECT review_id FROM chapter_reviews WHERE evolution_id=? AND chapter>=? AND decision='pass' LIMIT 1",
      eid,
      first.chapter,
    )
    const publishedScene = ids.some((id) =>
      one(
        "SELECT review_id FROM scene_reviews WHERE evolution_id=? AND scene_id=? AND decision='pass' LIMIT 1",
        eid,
        id,
      ),
    )
    if (publishedChapter || publishedScene)
      throw fault(409, '回退范围包含已发布章节或场次，不能直接重演')
    let deleted = 0
    store.transaction(() => {
      run(
        "UPDATE world_evolutions SET timeline=?,relationships=?,character_contexts=?,current_scene_id=?,current_round=?,status='waiting_next_round',pause_reason='' WHERE evolution_id=?",
        JSON.stringify(timeline(e).slice(0, ck.timeline_len)),
        ck.relationships || '{}',
        ck.character_contexts || '{}',
        first.scene_id,
        ck.round,
        eid,
      )
      deleted = run(
        'DELETE FROM story_memories WHERE evolution_id=? AND seq>?',
        eid,
        ck.memory_watermark,
      ).changes
      run(
        'DELETE FROM story_memory_bm25 WHERE memory_id NOT IN (SELECT memory_id FROM story_memories)',
      )
      for (const id of ids) {
        run(
          "UPDATE scene_specs SET status='pending' WHERE evolution_id=? AND scene_id=?",
          eid,
          id,
        )
        run(
          "UPDATE scene_reviews SET decision='reject',notes=?,decided_at=? WHERE evolution_id=? AND scene_id=?",
          notes,
          seconds(),
          eid,
          id,
        )
      }
      run(
        "UPDATE chapter_reviews SET decision='reject',notes=?,decided_at=? WHERE evolution_id=? AND chapter>=?",
        notes,
        seconds(),
        eid,
        first.chapter,
      )
      run(
        'DELETE FROM scene_checkpoints WHERE evolution_id=? AND rowid>?',
        eid,
        ck.checkpoint_rowid,
      )
      run(
        'INSERT INTO work_memories(id,evolution_id,role,kind,scope,subject,content,authority,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        uid('work'),
        eid,
        'director',
        'rejection',
        'chapter',
        String(first.chapter),
        notes || '作者要求重演',
        'user',
        seconds(),
      )
    })
    append(eid, {
      type: 'user_intervene',
      content: notes || '作者要求重演',
      reject_chapter: chapter,
      reject_scene_id: first.scene_id,
    })
    return {
      decision: 'reject',
      chapter,
      scene_id: sceneId,
      review_id: reviewId,
      rolled_back_to: first.scene_id,
      memories_deleted: deleted,
      notes,
    }
  }
  function backfillCatalog(eid) {
    const list = cards(eid),
      chapters = [...new Set(list.map((s) => s.chapter))]
    return chapters.map((chapter) => {
      const s = chapterState(eid, chapter),
        target = syncState(eid, chapter),
        r = s.review
      const action = !s.all_done
        ? 'not_ready'
        : target.state === 'author_protected'
          ? 'protected'
          : target.state === 'no_novel_task'
            ? 'no_target'
            : target.state === 'chapter_synced'
              ? 'synced'
              : r && r.decision !== 'reject' && !publishable(r.verdict)
                ? 'review_blocked'
                : r?.decision === 'pass'
                  ? 'sync_only'
                  : r?.decision === 'pending'
                    ? 'pass_and_sync'
                    : 'compose'
      const { manifest, manifestPath, path, ...publicTarget } = target
      return {
        chapter,
        title: s.title,
        scene_count: s.scenes.length,
        done_count: s.scenes.filter((x) => x.status === 'done').length,
        all_done: s.all_done,
        review: r
          ? {
              review_id: r.review_id,
              attempt: r.attempt,
              decision: r.decision,
              chars: r.chars,
              gates_pass: publishable(r.verdict),
            }
          : null,
        target: publicTarget,
        action,
        needs_model: action === 'compose',
      }
    })
  }
  return {
    db,
    evo,
    world,
    current,
    cards,
    timeline,
    call,
    append,
    start,
    exclusive,
    compose,
    chapterState,
    pass,
    reject,
    backfillCatalog,
    syncReview,
    syncState,
    reserve,
    reviewText,
    pipeline: (eid) => {
      const p = pipes.get(eid) || { seq: 0, nodes: {} }
      return {
        evolution_id: eid,
        seq: p.seq,
        nodes: Object.entries(nodes).map(([key, name]) => ({
          key,
          name,
          status: 'idle',
          at: 0,
          detail: '',
          ...p.nodes[key],
        })),
      }
    },
    sessions: (scope) =>
      all(
        'SELECT * FROM studio_agent_sessions WHERE scope LIKE ? ORDER BY created_at DESC',
        `${scope}%`,
      ),
    busy: (eid) => locks.has(eid),
    dispose: () => controller.abort(),
    settled: async () => {
      while (running.size)
        await new Promise((resolve) => setTimeout(resolve, 5))
    },
  }
}
