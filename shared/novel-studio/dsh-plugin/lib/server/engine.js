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
import { resolveStyle, stylePrompt } from './style.js'
import { scenesPerChapter } from './config.js'
import { renderContent, splitContent, writeAtomic } from './store.js'
import { ensureNovelCharacters } from './novel-characters.js'
import { buildChapterContract, renderChapterContract, normalizeSceneContract } from './chapter-contract.js'
import { visibleStoryMemories, directorInstructions, visibleHistoryEvents } from './memory-context.js'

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
export function actorSceneView(spec, name) {
  const view = Object.fromEntries(
    ['scene_id', 'chapter', 'seq', 'time_label', 'place', 'pov', 'present'].map(key => [key, spec[key]]),
  )
  // Free-form opening text, anchors and exit conditions are staff plans, not observations.
  for (const key of ['wants', 'fears', 'wont_give']) {
    view[key] = Object.hasOwn(spec[key] || {}, name) ? { [name]: spec[key][name] } : {}
  }
  return view
}
export function visibleEvents(events, viewer, sceneId, window = 30) {
  const hidden = new Set([
    'director_path',
    'branch_options',
    'round_summary',
    'user_intervene',
    'user_decision',
    'scene_review',
    'scene_closed',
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
        editorial_issues: json(row.editorial_issues, []),
        ...(row.scene_ids ? { scene_ids: json(row.scene_ids, []) } : {}),
      }
    : null
}

export function createEngine({ store, agent, workshop, emit = () => {} }) {
  const db = store.db,
    locks = new Set(),
    running = new Set(),
    pipes = new Map(),
    chapterReplays = new Map(),
    controller = new AbortController()
  db.exec(
    `CREATE TABLE IF NOT EXISTS studio_agent_sessions (scope TEXT NOT NULL, role TEXT NOT NULL, session_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(scope,role,session_id));`,
  )
  const one = (sql, ...args) => db.prepare(sql).get(...args),
    all = (sql, ...args) => db.prepare(sql).all(...args),
    run = (sql, ...args) => db.prepare(sql).run(...args)
  for (const row of all('SELECT * FROM chapter_replays'))
    chapterReplays.set(row.evolution_id, { chapter: row.chapter, restoreSceneId: row.restore_scene_id, restoreChapter: row.restore_chapter, chiefGuidance: row.chief_guidance })
  function saveChapterReplay(eid, replay) {
    run('INSERT OR REPLACE INTO chapter_replays(evolution_id,chapter,restore_scene_id,restore_chapter,chief_guidance) VALUES(?,?,?,?,?)', eid, replay.chapter, replay.restoreSceneId, replay.restoreChapter, replay.chiefGuidance || '')
  }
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
  function recordCall(eid, chapter, role) {
    run(
      'INSERT INTO llm_call_ledger(request_id,evolution_id,chapter,role,created_at) VALUES(?,?,?,?,?)',
      uid('call'), eid, chapter, role, seconds(),
    )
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
      style,
      characterName,
      system = '',
      chapterGuidance = false,
      json: structured = false,
    } = {},
  ) {
    const key = role.split(':')[0]
    const models = json(one("SELECT value FROM app_settings WHERE scope='global' AND target_id='' AND key='models'")?.value, {})
    const selection = models[['character', 'chat_character'].includes(key) ? 'character' : 'work'] ?? null
    if (agent.available && !agent.available(selection))
      throw fault(503, 'DSH AI Agent 服务未就绪，请在 DSH 中启用 Agent 和模型')
    if (eid) recordCall(eid, chapter, role)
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
      (chapterGuidance ? '你是小说工坊的章节总编，负责章节执行统筹。' : rolePrompts.find((p) => p.key === key)?.text) ||
      ''
    if (chapterGuidance) system += '\n当前任务为章节执行统筹：依据作者当前章原纲安排核心冲突、人物动机和各场递进，先交给导演排场；输出简洁统筹文本。此任务优先于世界创建职责及其四键JSON格式要求，不生成世界配置，不改原纲，不作验收。'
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
    if (!['character', 'chat_character'].includes(key)) {
      const effectiveStyle = resolveStyle(
        loadSetting('global', '', 'style', {}),
        scopeWorld ? store.worldConfig(scopeWorld).meta?.style : {},
        scopeWorld ? loadSetting('world', scopeWorld, 'style', {}) : {},
        novelId ? loadSetting('novel', novelId, 'style', {}) : {},
        typeof style === 'string' ? { prompt: style } : style,
      )
      const renderedStyle = stylePrompt(effectiveStyle)
      if (renderedStyle) system += `\n${renderedStyle}`
      if (key !== 'author') {
        const knowledge = loadSetting('global', '', 'knowledge', []),
          selected = scopeWorld ? loadSetting('world', scopeWorld, 'knowledge_ids', []) : []
        system += `\n作者知识库：${JSON.stringify(knowledge.filter((k) => k.enabled !== false && (!selected.length || selected.includes(k.id))).map(({ title, content }) => ({ title, content })))}`
      }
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
        selection,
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
      scene_id: uid('scene'),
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
    const replay = chapterReplays.get(e.evolution_id)
    const replayCards = replay ? cards(e.evolution_id).filter(s => s.chapter === replay.chapter) : []
    if (replay) {
      const pending = replayCards.find(s => s.status === 'pending')
      if (pending) return pending
      const previousReplay = [...replayCards].sort((a,b) => b.seq-a.seq)[0] || { chapter: replay.chapter, seq: 0 }
      if (previousReplay.seq < scenesPerChapter()) return createNextScene(e, previousReplay)
    }
    const existing = current(e)
    if (existing && !['done', 'closed'].includes(existing.status)) return existing
    const list = cards(e.evolution_id),
      previous = existing || list.at(-1) || null,
      next = list.find((s) => s.status === 'pending' && (!previous || s.chapter > previous.chapter || (s.chapter === previous.chapter && s.seq > previous.seq)))
    if (next) return next
    return createNextScene(e, previous)
  }
  function chapterContract(e, chapter, seq) {
    const outline = world(e).meta?.chapter_outline || []
    const effective = outline.some(item => Number(item.chapter) === chapter) ? outline : [...outline, { chapter, title: `第${chapter}章`, summary: '按本章已有场景和作者明确要求继续，不添加无关支线。' }]
    return buildChapterContract(effective, chapter, seq, scenesPerChapter())
  }
  async function ensureChapterPlan(e, chapter) {
    const contract = chapterContract(e, chapter, 1)
    const replay=chapterReplays.get(e.evolution_id)
    const existing = one('SELECT content FROM chapter_causal_plans WHERE evolution_id=? AND chapter=? AND source_hash=? ORDER BY created_at DESC,rowid DESC LIMIT 1', e.evolution_id, chapter, contract.source_hash)
    if (existing && !replay) return json(existing.content, {})
    if(existing&&replay){const existingPlan=json(existing.content,{});if(['replay_ready','replay_fallback'].includes(existingPlan.planning_status))return existingPlan}
    const brief = contract.brief || {}, summary = typeof brief.summary === 'string' ? brief.summary : ''
    let candidate = {}, rawGuidance=''
    rawGuidance=await call('chief', `为本章提供一个简短的chapter_guidance，并制定可追溯的因果事件链。不能写正文、不能把计划当已发生、不能修改作者原纲。按JSON返回 {chapter_guidance,core_conflict,events:[{id,trigger,want,obstacle,choice,cost,observable_outcome,depends_on,author_source_quote}],ending}。每个结果必须是可观察事件，不得只复述主题。作者原纲：${renderChapterContract(contract)}`, { eid:e.evolution_id, chapter, chapterGuidance:true })
    try{candidate=JSON.parse(rawGuidance)}catch{candidate={chapter_guidance:rawGuidance}}
    const events = Array.isArray(candidate.events) && candidate.events.length
      ? candidate.events.map((item,index)=>({
          id:String(item.id || `chapter-${chapter}-event-${index+1}`),
          trigger:String(item.trigger || ''), want:String(item.want || ''), obstacle:String(item.obstacle || ''),
          choice:String(item.choice || ''), cost:String(item.cost || ''), observable_outcome:String(item.observable_outcome || ''),
          depends_on:Array.isArray(item.depends_on)?item.depends_on.map(String):[], status:'planned',
          author_source_quote:String(item.author_source_quote || ''), source_event_ids:[],
        }))
      : contract.required_events.map((item,index)=>({id:`chapter-${chapter}-event-${index+1}`,trigger:'',want:'',obstacle:'',choice:'',cost:'',observable_outcome:'',depends_on:index?[`chapter-${chapter}-event-${index}`]:[],status:'planned',author_source_quote:typeof item==='string'?item:JSON.stringify(item),source_event_ids:[]}))
    const plan = {chapter,source_hash:contract.source_hash,chapter_guidance:String(candidate.chapter_guidance||candidate.core_conflict||summary),core_conflict:String(candidate.core_conflict || summary),events,ending:String(candidate.ending || summary.match(/[^；。]*结束[在于][^；。]*/u)?.[0] || ''),planning_status:replay?(candidate.events?.length?'replay_ready':'replay_fallback'):(candidate.events?.length?'ready':'fallback')}
    const required=['id','trigger','want','obstacle','choice','cost','observable_outcome','depends_on','author_source_quote']
    for (const item of plan.events) for (const key of required) if (!Object.hasOwn(item,key)) item[key]=key==='depends_on'?[]:''
    for (const item of plan.events) if (!item.status) item.status='planned'
    const id=uid('plan')
    run('INSERT INTO chapter_causal_plans(plan_id,evolution_id,chapter,source_hash,content,created_at) VALUES(?,?,?,?,?,?)',id,e.evolution_id,chapter,contract.source_hash,JSON.stringify(plan),Date.now())
    if(!replay){
      const cached=one("SELECT content FROM work_memories WHERE evolution_id=? AND role='chief' AND kind='chapter_guidance' AND scope='chapter' AND subject=? AND content LIKE ? ORDER BY created_at DESC,rowid DESC LIMIT 1",e.evolution_id,String(chapter),`%${contract.source_hash}%`)
      if(!cached)run('INSERT INTO work_memories(id,evolution_id,role,kind,scope,subject,content,authority,created_at) VALUES(?,?,?,?,?,?,?,?,?)',uid('chief'),e.evolution_id,'chief','chapter_guidance','chapter',String(chapter),JSON.stringify({source_hash:contract.source_hash,text:plan.chapter_guidance}),'model',seconds())
    }
    if(replay){const nextReplay={...replay,chiefGuidance:plan.chapter_guidance};saveChapterReplay(e.evolution_id,nextReplay);replay.chiefGuidance=plan.chapter_guidance}
    return plan
  }
  function recordActualState(eid, sceneId = '') {
    const e=evo(eid), scenes=cards(eid), scene=scenes.find(item=>item.scene_id===sceneId)||scenes.at(-1)
    if(!scene)return null
    const actual=timeline(e).filter(event=>event.scene_id===scene.scene_id&&['dialogue','narration'].includes(event.type))
    const sourceIds=actual.map((event,index)=>`timeline:${event.scene_id}:${event.turn||index+1}`),joined=actual.map(event=>String(event.content||'')).join('\n')
    const snapshot={chapter:scene.chapter,scene_id:scene.scene_id,source_event_ids:sourceIds,time_place:{value:null,certainty:'unknown',source_event_ids:[]},characters:{},objects:{},transactions:{},known_facts:actual.slice(-12).map((event,index)=>({value:event.content,certainty:'observed',source_event_ids:[sourceIds[Math.max(0,sourceIds.length-12)+index]]})),unresolved:[]}
    const coreEvent=actual.find(event=>/我.{0,12}(?:拿着|把|揣|塞|装).{0,12}(?:半块|半枚|半边)核心/u.test(String(event.content||'')))
    if(coreEvent){const key=sourceIds[actual.indexOf(coreEvent)];snapshot.objects.core_holder={value:coreEvent.character||'held_by_actor',certainty:'observed',source_event_ids:[key]}}
    const unweighed=actual.find(event=>/(待秤|未过秤|明儿.{0,6}秤|还没有称重|没有称重)/u.test(String(event.content||'')))
    if(unweighed)snapshot.transactions.core={value:'unweighed',certainty:'observed',source_event_ids:[sourceIds[actual.indexOf(unweighed)]]}
    const plan=one('SELECT content FROM chapter_causal_plans WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,scene.chapter)
    if(plan){const causal=json(plan.content,{});snapshot.unresolved=(causal.events||[]).filter(item=>item.status!=='performed').map(item=>({event_id:item.id,status:'unresolved',author_source_quote:item.author_source_quote,source_event_ids:[]}))}
    run('INSERT INTO evolution_state_snapshots(snapshot_id,evolution_id,chapter,scene_id,content,source_event_ids,created_at) VALUES(?,?,?,?,?,?,?)',uid('state'),eid,scene.chapter,scene.scene_id,JSON.stringify(snapshot),JSON.stringify(sourceIds),Date.now())
    return snapshot
  }
  function performedState(eid) {
    const e = evo(eid), events = timeline(e), scenes=cards(eid), currentScene=scenes.find(scene=>scene.scene_id===e.current_scene_id)||scenes.at(-1)
    const actual = events.filter(event => ['dialogue','narration'].includes(event.type) && scenes.some(scene => scene.scene_id === event.scene_id && (scene.chapter<currentScene.chapter||(scene.chapter===currentScene.chapter&&scene.seq<=currentScene.seq))))
    const source_event_ids = actual.map((event,index) => `timeline:${event.scene_id}:${event.turn||index+1}`)
    const joined = actual.map(event => String(event.content || '')).join('\n')
    const objects = {}, transactions = {}
    const core = joined.match(/(?:半块|半枚|半边)核心.{0,25}?(?:袋|腰)/u)
    if (core) objects.core_holder = { value: '本人或在场者持有（所有权未推断）', certainty: 'stated', source_event_ids: source_event_ids.slice(-3) }
    if (/待秤|未过秤|明儿.{0,4}秤|还没有称重|没有称重/u.test(joined)) transactions.core = { value: 'unweighed', certainty: 'stated', source_event_ids: source_event_ids.slice(-3) }
    if (/三成|三之一/u.test(joined)) transactions.core_price = { value: 'three-tenths discussed; settlement unknown', certainty: 'stated', source_event_ids: source_event_ids.slice(-3) }
    const snapshot={
      chapter: currentScene?.chapter || 1,
      scene_id: currentScene?.scene_id || '',
      current_scene_status: currentScene?.status || 'unknown',
      source_event_ids,
      time_place: { value: null, certainty: 'unknown', source_event_ids: [] },
      characters: {}, objects, transactions,
      known_facts: actual.slice(-12).map((event, index) => ({ value: event.content, certainty: 'observed', source_event_ids: [source_event_ids[Math.max(0,actual.length-12)+index]] })),
      unresolved: [],
    }
    const plan=one('SELECT content FROM chapter_causal_plans WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,snapshot.chapter)
    const planContent=plan?json(plan.content,{}):null
    const usablePlan=planContent&&['ready','replay_ready'].includes(planContent.planning_status)?planContent:null
    if(usablePlan){snapshot.causal_plan={source_hash:usablePlan.source_hash,events:usablePlan.events||[],ending:usablePlan.ending||''};snapshot.unresolved=(usablePlan.events||[]).filter(item=>item.status!=='performed').map(item=>({event_id:item.id,status:'unresolved',author_source_quote:item.author_source_quote,source_event_ids:[]}))}
    return snapshot
  }
  function recordActualState(eid, sceneId = '', planOverride = null) {
    const e = evo(eid), snapshot = performedState(eid)
    if(planOverride&&['ready','replay_ready'].includes(planOverride.planning_status))snapshot.unresolved=(planOverride.events||[]).filter(item=>item.status!=='performed').map(item=>({event_id:item.id,status:'unresolved',author_source_quote:item.author_source_quote,source_event_ids:[]}))
    const scenes = cards(eid), scene = scenes.find(item => item.scene_id === sceneId) || scenes.at(-1)
    if (!scene) return snapshot
    const id = uid('state')
    const sourceIds = snapshot.source_event_ids
    const content = JSON.stringify(snapshot)
    run('INSERT INTO evolution_state_snapshots(snapshot_id,evolution_id,chapter,scene_id,content,source_event_ids,created_at) VALUES(?,?,?,?,?,?,?)', id, eid, scene.chapter, scene.scene_id, content, JSON.stringify(sourceIds), Date.now())
    return snapshot
  }
  async function ensureChapterGuidance(e, contract) {
    const eid = e.evolution_id, chapter = contract.chapter
    const replay = chapterReplays.get(eid)
    const plan=one('SELECT content FROM chapter_causal_plans WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,chapter)
    const planValue=plan?json(plan.content,{}):null
    if(planValue&&planValue.source_hash===contract.source_hash&&planValue.chapter_guidance){if(replay){const next={...replay,chiefGuidance:planValue.chapter_guidance};saveChapterReplay(eid,next);chapterReplays.set(eid,next)}return planValue.chapter_guidance}
    const cached = all("SELECT content FROM work_memories WHERE evolution_id=? AND role='chief' AND kind='chapter_guidance' AND scope='chapter' AND subject=? ORDER BY created_at DESC,rowid DESC", eid, String(chapter))
      .map(row => json(row.content, null))
      .find(value => value?.source_hash === contract.source_hash && typeof value.text === 'string' && value.text.trim())
    // Explicit chapter replay starts a fresh coordination; successful retries retain it.
    if (cached && (!replay || replay.chiefGuidance === cached.text)) return cached.text
    const history = visibleHistoryEvents(store, eid, { chapter, seq: contract.seq })
    const text = await call('chief',
      `你是本章总编。先为本章制定执行统筹，交给导演排场，不直接写正文，不审查放行。必须遵循作者最新保存的章节纲领与文风，不修改作者纲领，不把计划当已发生。输出简洁的本章核心冲突、人物动机、${scenesPerChapter()}场递进安排、承接前章与章末落点。\n${renderChapterContract(contract)}\n世界：${JSON.stringify(world(e).world)}\n前章已演事实（只能约束已发生事件，不得锁死下一场地点）：${JSON.stringify(history.slice(-20))}`,
      { eid, chapter, chapterGuidance: true })
    if (!text.trim()) throw fault(502, '总编未返回章节统筹，请重试')
    store.transaction(() => {
      run('INSERT INTO work_memories(id,evolution_id,role,kind,scope,subject,content,authority,created_at) VALUES(?,?,?,?,?,?,?,?,?)', uid('chief'), eid, 'chief', 'chapter_guidance', 'chapter', String(chapter), JSON.stringify({ source_hash: contract.source_hash, text }), 'model', seconds())
      if (replay) saveChapterReplay(eid, { ...replay, chiefGuidance: text })
    })
    if (replay) replay.chiefGuidance = text
    return text
  }
  async function createNextScene(e, previous) {
    const wc = world(e),
      names = wc.characters.map((c) => c.name)
    const replay = chapterReplays.get(e.evolution_id)
    const chapter = replay ? replay.chapter : previous
        ? previous.seq >= scenesPerChapter()
          ? previous.chapter + 1
          : previous.chapter
        : 1,
      seq = replay ? Math.max(1, previous.seq + 1) : previous && previous.seq < scenesPerChapter() ? previous.seq + 1 : 1
    const outline = wc.meta?.chapter_outline || []
    const contract = chapterContract(e, chapter, seq)
    const instructions = directorInstructions(store, e.evolution_id, chapter, cards(e.evolution_id).filter(s => s.chapter === chapter).map(s => s.scene_id))
    const history = visibleHistoryEvents(store, e.evolution_id, {chapter,seq})
    // Carry observable results, never the previous card's planned opening or exit.
    const actualTail = previous?.scene_id ? timeline(e)
      .filter(event => event.scene_id === previous.scene_id && ['dialogue', 'narration'].includes(event.type) && !event.visible_to?.length)
      .slice(-8).map(({ type, character, content }) => ({ type, character, content })) : []
    if (outline.length && chapter > Math.max(...outline.map(item => Number(item.chapter) || 0)) && !replay)
      throw fault(409, '全部章节已演完，请审阅成文')
    const causalPlan=await ensureChapterPlan(e,chapter)
    const chiefGuidance=causalPlan.chapter_guidance
    const previousState = one('SELECT content FROM evolution_state_snapshots WHERE evolution_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1', e.evolution_id)
    const data = await call(
      'director',
      `${renderChapterContract(contract)}\n本章总编统筹（不能覆盖作者原纲）：${chiefGuidance}\n本章因果事件链（均为计划，尚未发生）：${JSON.stringify(causalPlan)}\n上一场实际状态账本（仅来自已发生dialogue/narration；不从旧场卡推断）：${previousState?.content || 'unknown / 首场'}\n制定本章第${seq}场局面卡，只展开本场分配的目标，不能用旧场地点和修复意见替换当前章剧情。作者明确补充：${JSON.stringify(instructions)}\n世界：${JSON.stringify(wc.world)}\n人物（仅公开小传）：${JSON.stringify(wc.characters.map(({ name, identity, personality, goal }) => ({ name, identity, personality, goal })))}\n此前已发生事实摘要（不是下一场任务；scene_change只是开场布置，不证明计划已实现）：${JSON.stringify(history.filter(event => event.type !== 'scene_change').slice(-15))}\n上一场实际末尾观察（人物位置、姿态、持物、光源及怪物状态以这些已演事件为依据）：${JSON.stringify(actualTail)}。必须承接最新可观察状态，不得无因复位；若人物已经起身离开，不得又默认蹲回尸体。必要转场必须交代可观察过渡。上一场的planned exit、exit_condition、must_happen都是计划，不得按纲假定结果或当事实；未观察到的死活保持未知。\n只输出 JSON，包含 time_label,place,pov,present(从人物名单选择2至5人),wants,fears,wont_give,facts_locked,must_happen,forbidden,anchors,opening_state,exit_condition。必须有可验证的收束条件。不要写人物台词。`,
      { eid: e.evolution_id, chapter, json: true },
    )
    const present = [
      ...new Set((data.present || []).filter((x) => names.includes(x))),
    ].slice(0, 5)
    if (!present.length) throw fault(502, '导演局面卡没有有效在场人物')
    return writeSpec(e.evolution_id, {
      ...normalizeSceneContract(data, contract),
      source_card: JSON.stringify({ ...json(normalizeSceneContract(data, contract).source_card), chief_source_hash: contract.source_hash }),
      present,
      chapter,
      seq,
      status: 'pending',
    })
  }
  function sceneRecovery(eid, spec = current(evo(eid))) {
    if (!spec || ['done', 'closed'].includes(spec.status)) return null
    const events = timeline(evo(eid)).filter(e => e.scene_id === spec.scene_id)
    const review = events.findLast(e => e.type === 'scene_review')?.review
    const turns = events.filter(e => e.type === 'dialogue' || (e.type === 'narration' && Number.isInteger(e.turn))).length
    return {
      scene_id: spec.scene_id,
      turns,
      max_turns: 14,
      requires_replay: false,
      missing: review?.missing || [],
      unresolved: json(one('SELECT content FROM evolution_state_snapshots WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,spec.chapter)?.content||'{}',{}).unresolved||[],
    }
  }
  async function perform(eid) {
    const e = evo(eid),
      spec = await ensureScene(e),
      wc = world(e)
    const contract = chapterContract(e, spec.chapter, spec.seq)
    const causalPlan=await ensureChapterPlan(e,spec.chapter)
    const chiefGuidance=causalPlan.chapter_guidance
    checkpoint(e, spec)
    const instructions = directorInstructions(store,eid,spec.chapter,[spec.scene_id])
    if (instructions.length || json(spec.source_card).chief_source_hash !== contract.source_hash) {
      const staging = await call(
        'director',
        `本章总编统筹（不能覆盖作者原纲）：${chiefGuidance}。本章事件链（仅计划）：${JSON.stringify(causalPlan)}。当前实际状态（仅演出事实）：${one('SELECT content FROM evolution_state_snapshots WHERE evolution_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid)?.content || 'unknown'}。\n作者对本次演出的明确补充：${JSON.stringify(instructions)}。本章作者原纲最高优先，任何旧修复意见均不得取代原纲：${JSON.stringify((wc.meta?.chapter_outline||[]).find(item=>Number(item.chapter)===spec.chapter)||{})}。本次按原纲新排的局面：${JSON.stringify(spec)}。只补充调度，不修改原纲和本场目标。返回 JSON {opening_state,exit_condition,wants,fears,wont_give}，不要台词。`,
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
      spec.source_card = JSON.stringify({ ...json(normalizeSceneContract({}, contract).source_card), chief_source_hash: contract.source_hash })
      run(
        'UPDATE scene_specs SET opening_state=?,exit_condition=?,wants=?,fears=?,wont_give=?,source_card=? WHERE scene_id=?',
        spec.opening_state,
        spec.exit_condition,
        JSON.stringify(spec.wants),
        JSON.stringify(spec.fears),
        JSON.stringify(spec.wont_give),
        spec.source_card,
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
      (x) => x.scene_id === spec.scene_id && (x.type === 'dialogue' || (x.type === 'narration' && Number.isInteger(x.turn))),
    ).length
    const maxTurns = 14
    if (already >= maxTurns) {
      const result=store.transaction(()=>{const unresolved=(causalPlan.events||[]).filter(item=>item.status!=='performed').map(item=>({event_id:item.id,status:'unresolved',author_source_quote:item.author_source_quote,source_event_ids:[]}));const state=recordActualState(eid,spec.scene_id,{...causalPlan,events:unresolved});run("UPDATE scene_specs SET status='done',turn_count=? WHERE scene_id=?",already,spec.scene_id);run("UPDATE world_evolutions SET status='waiting_next_round' WHERE evolution_id=?",eid);return state?.unresolved?.length||0})
      emit(`evolution:${eid}`, 'scene_complete', { scene_id: spec.scene_id, turns: already, unresolved_count: result })
      return
    }
    for (let turn = already; turn < maxTurns; turn++) {
      if (controller.signal.aborted) throw fault(503, '插件已停止')
      const chapterBrief = (wc.meta?.chapter_outline || []).find(item => Number(item.chapter) === spec.chapter) || null
      const sourceCard = json(spec.source_card,{})
      const sceneFocus = sourceCard.scene_focus || []
      const scheduling = await call(
        'author',
        `决定下一拍由人物还是环境推进，仅调度，不能代写任何对白或动作。只输出 JSON {\"speaker\":\"人物模式须为在场人物名，环境模式可省略\",\"trigger\":\"触发这一拍的已发生事件\",\"mode\":\"dialogue或action或environment\"}，禁止 content 字段。environment由独立导演执行，只调度环境/非人物可观察变化，不能代写人物，不能直接判目标实现。当前是本场共 ${maxTurns} 拍中的第 ${turn + 1} 拍，每拍必须产生新的观察变化、动作后果或判断代价，避免同义复述。如果人物连续询问怪物死活、等待光源或反复再看看，应按需选择environment让已有刺激产生怪物反应、光源变化等可观察事件；约每3至4拍考虑一次，已有变化时不必机械插入。末拍必须安排已经发生的落点，不能以打算、准备、再看结束。本章纲领（作者最高约束，历史和旧卡不能取代；不是已发生事实）：${JSON.stringify(chapterBrief)}。本场按原纲分配的重点：${JSON.stringify(sceneFocus)}。本场有限拍数内必须向这些重点推进，允许行动和转场，不能反复争论旧表单或旧账目。局面：${JSON.stringify(sceneView(spec))}；本场必达事件（仅调度可见，不得把计划当事实）：${JSON.stringify(spec.must_happen)}；事实约束：${JSON.stringify(spec.facts_locked)}；在剩余 ${maxTurns - turn} 拍内安排能实际推进收束的行动，不重复空转，不把计划当完成。公开事件：${JSON.stringify(visibleEvents(timeline(evo(eid)), '__public__', spec.scene_id))}`,
        { eid, chapter: spec.chapter, json: true },
      )
      if (
        scheduling.content !== undefined ||
        (scheduling.mode !== 'environment' && !spec.present.includes(scheduling.speaker))
      )
        throw fault(502, '作者调度越权或指定了不在场人物')
      if(scheduling.natural_end){
        const performed=timeline(evo(eid)).filter(event=>event.scene_id===spec.scene_id&&['dialogue','narration'].includes(event.type))
        const refs=Array.isArray(scheduling.event_refs)?scheduling.event_refs:[]
        const valid=refs.length>0&&refs.every(ref=>{const m=String(ref).match(/^timeline:([^:]+):(\d+)$/u);return m&&m[1]===spec.scene_id&&performed.some(event=>Number(event.turn)===Number(m[2]))})
        if(valid){
          const finalState=store.transaction(()=>{const snapshot=recordActualState(eid,spec.scene_id,causalPlan);run("UPDATE scene_specs SET status='done',turn_count=? WHERE scene_id=?",turn,spec.scene_id);run("UPDATE world_evolutions SET status='waiting_next_round',pause_reason='' WHERE evolution_id=?",eid);return snapshot?.unresolved?.length||0})
          emit(`evolution:${eid}`,'scene_complete',{scene_id:spec.scene_id,turns:turn,unresolved_count:finalState,natural_end:true});emit(`evolution:${eid}`,'round_end',{round:e.current_round,status:'waiting_next_round'});return
        }
      }
      if (scheduling.mode === 'environment') {
        const environment = await call('director:environment',
          `执行本场第${turn + 1}/${maxTurns}拍环境行动。只输出 JSON {"content":"一段已经发生、在场人物可观察的环境或非人物行动"}。仅环境/非人物：怪物对已有刺激的反应、光源、声响、物件变化。不能代写人物的台词、动作、内心或决定；不能直接判定本场目标实现，不能把未演的死亡、胜利或离场写成事实。死活必须由可观察迹象表现，信息不足保持未知。不得引入新核心剧情，不按计划自动补结果。末拍只写已发生的落点。\n世界公开规则：${JSON.stringify(wc.world)}\n本场坐标：${JSON.stringify(actorSceneView(spec, '__environment__'))}\n本拍触发：${JSON.stringify(scheduling.trigger)}\n已演公开观察（scene_change仅开场坐标，不代表计划已实现）：${JSON.stringify(visibleHistoryEvents(store, eid, spec).filter(event => event.type !== 'scene_change').slice(-20))}`,
          { eid, chapter: spec.chapter, scope: `${eid}:${spec.scene_id}:director:environment`, json: true })
        if (typeof environment.content !== 'string' || !environment.content.trim())
          throw fault(502, '环境导演未给出有效可观察行动')
        append(eid, { type: 'narration', scene_id: spec.scene_id, content: environment.content, turn: turn + 1 })
        for (const witness of spec.present) {
          const memoryId = uid('mem')
          run('INSERT INTO story_memories(memory_id,evolution_id,character,chapter,scene_id,turn,kind,content,source,certainty,weight,tags,visible_to,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            memoryId, eid, witness, spec.chapter, spec.scene_id, turn + 1, 'observation', environment.content, 'witnessed', 'certain', 0.5, '[]', JSON.stringify([witness]), seconds())
          store.indexMemory(memoryId, environment.content)
        }
        continue
      }
      const name = scheduling.speaker,
        baseCharacter = wc.characters.find((c) => c.name === name),
        castRole = wc.meta?.cast_roles?.[name] || {},
        character = { ...baseCharacter, ...(castRole.gender ? { gender: castRole.gender } : {}), speech_style: castRole.speech_style || baseCharacter?.speech_style || '' }
      const memories = visibleStoryMemories(store,eid,spec,name)
      const recent = visibleHistoryEvents(store,eid,spec,name).filter(event=>event.scene_id===spec.scene_id)
      const previous = visibleHistoryEvents(store,eid,spec,name).filter(event=>event.scene_id!==spec.scene_id).slice(-20)
      const data = await call(
        'character',
        `你扮演 ${name}。只依据自己亲历和公开信息行动，不能知道别人的内心或幕后计划。\n本拍调度（只可回应可见或本人亲历的信息，不得因此知道幕后事实）：${JSON.stringify({ trigger: scheduling.trigger, mode: scheduling.mode })}\n本人资料：${JSON.stringify(character)}。显式gender为性别依据，称谓和代词必须遵守，不能按姓名猜测；speech_style是本人独有说话方式。OS必须写本拍的新判断或代价，不重复对白、不复述动作，不替别人决定死活。当前第${turn + 1}/${maxTurns}拍，必须带来新的可观察行动或信息，末拍落在已经发生的位置、持物或动作结果，不以打算或再看看结尾。\n本人记忆：${JSON.stringify(memories)}\n局面（动机仅含本人）：${JSON.stringify(actorSceneView(spec, name))}\n此前亲历的可见事实：${JSON.stringify(previous)}\n可见事件：${JSON.stringify(recent)}\n输出 JSON {"content":"一段真实可观察的台词或行动","os":"本人内心","emotion":"情绪"}。不要代替别人说话，不要总结或预告未发生的事实。`,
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

    }
    const finalState = store.transaction(() => {
      const unresolved=(causalPlan.events||[]).filter(item=>item.status!=='performed').map(item=>({event_id:item.id,status:'unresolved',author_source_quote:item.author_source_quote,source_event_ids:[]}))
      const actual = recordActualState(eid, spec.scene_id, {...causalPlan,events:unresolved})
      const unresolvedCount = actual?.unresolved?.length || 0
      run("UPDATE scene_specs SET status='done',turn_count=? WHERE scene_id=?", maxTurns, spec.scene_id)
      return unresolvedCount
    })
    emit(`evolution:${eid}`, 'scene_complete', { scene_id: spec.scene_id, turns: maxTurns, unresolved_count: finalState })
    run(
      "UPDATE world_evolutions SET status='waiting_next_round',pause_reason='' WHERE evolution_id=?",
      eid,
    )
    emit(`evolution:${eid}`, 'round_end', {
      round: e.current_round,
      status: 'waiting_next_round',
    })
  }
  function start(eid, userId, { advance = false } = {}) {
    evo(eid, userId)
    if (locks.has(eid) || running.has(eid)) throw fault(409, '本会话正在处理中')
    const models = json(one("SELECT value FROM app_settings WHERE scope='global' AND target_id='' AND key='models'")?.value, {})
    if (agent.available && !agent.available(models.work ?? null)) throw fault(503, 'DSH AI Agent 服务未就绪')
    const e = evo(eid)
    if (!['idle', 'paused', 'waiting_next_round'].includes(e.status)) throw fault(409, '当前状态不能开始新一轮')
    const active = current(e)
    if (advance && e.current_round > 0 && !chapterReplays.has(eid) && active && active.status === 'pending') {
      run("UPDATE scene_specs SET status='closed' WHERE evolution_id=? AND scene_id=?", eid, active.scene_id)
      append(eid, { type: 'scene_closed', scene_id: active.scene_id, content: '作者继续进入下一场；保留当前实际结果' })
      run('UPDATE world_evolutions SET current_scene_id=? WHERE evolution_id=?', '', eid)
    }

    run(
      "UPDATE world_evolutions SET status='running',current_round=current_round+1 WHERE evolution_id=?",
      eid,
    )
    running.add(eid)
    locks.add(eid)
    emit(`evolution:${eid}`, 'round_start', { round: e.current_round + 1 })
    Promise.resolve()
      .then(async () => {
        await perform(eid)
        const replay = chapterReplays.get(eid)
        if (replay && cards(eid).filter(s => s.chapter === replay.chapter && ['done','closed'].includes(s.status)).length >= scenesPerChapter()) {
          const next = cards(eid).find(s => s.chapter > replay.chapter && s.status === 'pending')
            || cards(eid).find(s => s.chapter === replay.restoreChapter && s.status === 'done')
          store.transaction(() => {
            if (next) run('UPDATE world_evolutions SET current_scene_id=? WHERE evolution_id=?', next.scene_id, eid)
            else if (replay.restoreSceneId) run('UPDATE world_evolutions SET current_scene_id=? WHERE evolution_id=?', replay.restoreSceneId, eid)
            run('DELETE FROM chapter_replays WHERE evolution_id=?', eid)
          })
          chapterReplays.delete(eid)
        }
      })
      .catch((error) => {
        run(
          "UPDATE world_evolutions SET status='waiting_next_round',pause_reason=? WHERE evolution_id=?",
          String(error.message),
          eid,
        )
        emit(`evolution:${eid}`, 'error', { data: { message: error.message } })
        emit(`evolution:${eid}`, 'round_end', {
          round: e.current_round + 1,
          status: 'error',
          error: error.message,
        })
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
      expected_scenes: scenesPerChapter(),
      scenes_per_chapter: scenesPerChapter(),
      recovery: sceneRecovery(eid),
      all_done: scenes.every((s) => s.status === 'done'),
      all_resolved: scenes.every((s) => ['done', 'closed'].includes(s.status)),
      pending_count: scenes.filter((s) => !['done', 'closed'].includes(s.status)).length,
      causal_plan: (()=>{const p=one('SELECT content FROM chapter_causal_plans WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,c);if(!p)return null;const q=json(p.content,{});return !['ready','replay_ready'].includes(q.planning_status)?null:q})(),
      actual_state: (()=>{const p=one('SELECT content FROM evolution_state_snapshots WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,c);return p?json(p.content,{}):null})(),
      review,
    }
  }
  async function reviewText() {
    return { skipped: true, status: 'unreviewed', reason: '作者选择的三道门审查流程已移除' }
  }
  async function editChapter(eid,{reviewId,userId}) {
    const e=evo(eid,userId), review=decodeReview(one('SELECT * FROM chapter_reviews WHERE review_id=? AND evolution_id=?',reviewId,eid))
    if(!review)throw fault(404,'章节初稿不存在')
    validateChapterReview(eid,review)
    const existing=one('SELECT editorial_status,editorial_text,editorial_issues,adopted_version,adopted_text FROM chapter_reviews WHERE review_id=?',reviewId)
    if(existing.editorial_status!=='legacy_unreviewed')return {...review,...existing,editorial_issues:json(existing.editorial_issues,[])}
    const reserved=run("UPDATE chapter_reviews SET editorial_status='pending' WHERE review_id=? AND editorial_status='legacy_unreviewed'",reviewId)
    if(!reserved.changes)return decodeReview(one('SELECT * FROM chapter_reviews WHERE review_id=?',reviewId))
    try{
      const contract=chapterContract(e,review.chapter,1),state=performedState(eid),cast=world(e).characters.map(c=>({name:c.name,identity:c.identity,personality:c.personality,speech_style:c.speech_style,goal:c.goal,gender:world(e).meta?.cast_roles?.[c.name]?.gender||''}))
      const result=await call('editor',`执行本章唯一一次编辑。只修文字重复、代词、人物声线/视角和基于事实的衔接，不新增或改变剧情事实，不把计划写成事实。缺失的关键事件、交易、时间、物件交接必须进入blocking_notes，不得补写成发生。返回JSON {editorial_text,issues:[{kind,note,blocking_note,source_event_ids}]}。原稿保持不变。人物及风格：${JSON.stringify(cast)}。作者章纲（非事实）：${JSON.stringify(contract.brief)}。实际状态：${JSON.stringify(state)}。原稿：${review.text}`,{eid,chapter:review.chapter,json:true})
      const editorialText=typeof result.editorial_text==='string'?result.editorial_text:''
      if(!editorialText.trim())throw fault(502,'编辑未返回修订候选')
      run("UPDATE chapter_reviews SET editorial_text=?,editorial_issues=?,editorial_status='ready' WHERE review_id=? AND editorial_status='pending'",editorialText,JSON.stringify(Array.isArray(result.issues)?result.issues:[]),reviewId)
    }catch(error){run("UPDATE chapter_reviews SET editorial_status='failed',editorial_issues=? WHERE review_id=? AND editorial_status='pending'",JSON.stringify([{kind:'editor_error',note:error.message,blocking_note:true}]),reviewId)}
    return decodeReview(one('SELECT * FROM chapter_reviews WHERE review_id=?',reviewId))
  }
  function adoptChapter(eid,{reviewId,version,userId}) {
    const e=evo(eid,userId),review=decodeReview(one('SELECT * FROM chapter_reviews WHERE review_id=? AND evolution_id=?',reviewId,eid))
    if(!review)throw fault(404,'章节初稿不存在')
    if(!['original','edited'].includes(version))throw fault(422,'采纳版本必须为original或edited')
    if(version==='edited'&&review.editorial_status!=='ready')throw fault(409,'编辑候选尚不可采纳')
    validateChapterReview(eid,review)
    const adoptedText=version==='edited'?review.editorial_text:review.text
    const adoptionNotes=JSON.stringify(review.editorial_issues||[])
    const target=review.novel_id===''&&!review.task_id?ensureNovelTarget(eid):null
    if(target){review.novel_id=target.novel.novel_id;review.task_id=target.task.task_id;run('UPDATE chapter_reviews SET novel_id=?,task_id=? WHERE review_id=?',review.novel_id,review.task_id,reviewId)}
    const priorAdoption=review.adopted_version
    if(priorAdoption&&priorAdoption!==version){
      const target=syncState(eid,review.chapter,review)
      if(target.state==='author_protected')throw fault(409,'章节文件已被作者修改，不能替换采纳版本')
      if(target.state==='chapter_synced'){
        const manifest=target.manifest,entry=manifest.chapters?.[String(review.chapter)],file=readFileSync(target.path,'utf8'),hash=createHash('sha256').update(file).digest('hex')
        if(entry?.sha256!==hash)throw fault(409,'章节文件已变化，保留作者正文不作覆盖')
        writeFileSync(target.path,`${adoptedText.startsWith('#')?'':`# 第${review.chapter}章\n\n`}${adoptedText.trim()}\n`,'utf8')
        entry.sha256=createHash('sha256').update(readFileSync(target.path,'utf8')).digest('hex');entry.updated_at=Date.now();writeFileSync(target.manifestPath,JSON.stringify(manifest,null,2),'utf8')
        const dir=join(store.taskDir(target.task_id),'chapters'),files=readdirSync(dir).filter(x=>/^ch_\d+\.md$/.test(x)).sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]))
        run('UPDATE novels SET content=? WHERE novel_id=?',renderContent(files.map(x=>({index:Number(x.match(/\d+/)[0]),content:readFileSync(join(dir,x),'utf8')}))),target.novel_id)
        run('UPDATE chapter_reviews SET adopted_version=?,adopted_text=? WHERE review_id=?',version,adoptedText,reviewId)
        return {decision:'pass',chapter:Number(chapter),review_id:reviewId,adopted_version:version,adopted_text:adoptedText,novel_sync:{novel_id:target.novel_id,task_id:target.task_id,synced:[{chapter:Number(chapter),path:target.path,review_id:reviewId}],skipped:[]}}
      }
    }
    const chosen={...review,text:adoptedText} 
    const novelSync=syncReview(eid,chosen)
    ensureNovelCharacters(store,novelSync.novel_id)
    run('UPDATE chapter_reviews SET adopted_version=?,adopted_text=?,decision=\'pass\',decided_at=? WHERE review_id=?',version,adoptedText,seconds(),reviewId)
    return {decision:'pass',chapter:review.chapter,review_id:reviewId,adopted_version:version,adopted_text:adoptedText,editorial_status:review.editorial_status,editorial_issues:adoptionNotes,novel_sync:novelSync}
  }
  function ensureNovelTarget(eid, { novelId } = {}) {
    const e = evo(eid)
    let novel = novelId ? store.getNovel(novelId) : one('SELECT n.* FROM novel_tasks t JOIN novels n ON n.novel_id=t.novel_id WHERE t.evolution_id=? AND n.evolution_id=? AND n.user_id=? AND n.world_id=? AND n.is_deleted=0 ORDER BY t.created_at DESC,t.rowid DESC LIMIT 1', eid, eid, e.user_id, e.world_id) || one('SELECT * FROM novels WHERE evolution_id=? AND user_id=? AND world_id=? AND is_deleted=0 ORDER BY created_at DESC,rowid DESC LIMIT 1', eid, e.user_id, e.world_id)
    if (novel && (novel.evolution_id !== eid || novel.user_id !== e.user_id || novel.world_id !== e.world_id))
      throw fault(409, '目标小说与演化会话不匹配')
    let task
    store.transaction(() => {
      if (!novel) {
        const wc = world(e), id = uid('novel')
        run('INSERT INTO novels(novel_id,user_id,world_id,evolution_id,title,content,world_snapshot,created_at) VALUES(?,?,?,?,?,?,?,?)', id, e.user_id, e.world_id, eid, wc.world.name, '', JSON.stringify(wc), Date.now())
        novel = store.getNovel(id)
      }
      task = one('SELECT * FROM novel_tasks WHERE novel_id=? AND evolution_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1', novel.novel_id, eid)
      if (!task) {
        const id = uid('task')
        run("INSERT INTO novel_tasks(task_id,novel_id,evolution_id,status,created_at,completed_at) VALUES(?,?,?,'completed',?,?)", id, novel.novel_id, eid, Date.now(), Date.now())
        task = one('SELECT * FROM novel_tasks WHERE task_id=?', id)
      }
    })
    // Legacy/manual content may predate task chapter files. Materialize it
    // without a sync manifest so adoption recognizes it as author-owned.
    if (novel.content.trim() && !store.chapterFiles(task.task_id).length) {
      splitContent(novel.content).forEach((content, index) => writeAtomic(join(store.taskDir(task.task_id), 'chapters', `ch_${index + 1}.md`), content))
    }
    return { novel, task }
  }
  async function compose(eid, { chapter, sceneId, novelId, style = '' }) {
    const e = evo(eid)
    let targetNovel = novelId ? store.getNovel(novelId) : one('SELECT n.* FROM novel_tasks t JOIN novels n ON n.novel_id=t.novel_id WHERE t.evolution_id=? AND n.evolution_id=? AND n.user_id=? AND n.world_id=? AND n.is_deleted=0 ORDER BY t.created_at DESC,t.rowid DESC LIMIT 1', eid, eid, e.user_id, e.world_id) || one('SELECT * FROM novels WHERE evolution_id=? AND user_id=? AND world_id=? AND is_deleted=0 ORDER BY created_at DESC,rowid DESC LIMIT 1', eid, e.user_id, e.world_id)
    if (targetNovel && (targetNovel.evolution_id !== eid || targetNovel.user_id !== e.user_id || targetNovel.world_id !== e.world_id))
      throw fault(409, '目标小说与演化会话不匹配')
    const specs = chapter
        ? cards(eid).filter((s) => s.chapter === Number(chapter))
        : [cards(eid).find((s) => s.scene_id === (sceneId || current(e)?.scene_id))].filter(Boolean)
    if (!specs.length) throw fault(404, '局面卡不存在')
    if (specs.some((s) => !['done', 'closed'].includes(s.status)))
      throw fault(409, '还有未完成场次，不能成文')
    let targetTask = null
    const c = specs[0].chapter,
      sourceHash = chapter ? chapterSource(eid, Number(chapter)).hash : null,
      ids = specs.map((s) => s.scene_id),
      events = timeline(e).filter(
        (x) =>
          ids.includes(x.scene_id) &&
          ['dialogue', 'narration', 'scene_change'].includes(x.type),
      )
    if (!events.some((x) => x.type === 'dialogue'))
      throw fault(409, '本场还没有对白')
    if (chapter) {
      const target = ensureNovelTarget(eid, { novelId: targetNovel?.novel_id })
      targetNovel = target.novel
      targetTask = target.task
    }
    const cast = world(e)
    const confirmedCast = cast.characters.map(character => ({ name: character.name, gender: cast.meta?.cast_roles?.[character.name]?.gender || '未确认', speech_style: character.speech_style }))
    const priorSaved = targetNovel
      ? store.readChapters(targetNovel.novel_id).filter(ch => ch.index < c).sort((a, b) => b.index - a.index)[0]
      : null
    const priorText = priorSaved?.content || one("SELECT COALESCE(NULLIF(adopted_text,''),text) AS text FROM chapter_reviews WHERE evolution_id=? AND chapter<? AND decision='pass' ORDER BY chapter DESC,created_at DESC,rowid DESC LIMIT 1", eid, c)?.text || ''
    const chapterBrief = (world(e).meta?.chapter_outline || []).find(item => Number(item.chapter) === c) || null
    const text = await call(
        'screenwriter',
        `把已经演完的事件写成可阅读的小说${chapter ? '整章' : '场次'}。只改写表达，不添加关键事件，不篡改既成事实。status=closed表示作者中止本场，must_happen和exit_condition只是未必达成的原计划，绝不能补写为已经发生，严格只采用已演事件。不写解释、评语或总结。人物已确认资料（代词严格服从已确认性别，不自行推断；保留各人speech_style）：${JSON.stringify(confirmedCast)}。场卡opening_state和后续场的起始状态只作定位，不可倒推补写未演因果；实际events是唯一发生事实。\n本章纲领（按此定位章节内容，但只能表现为已经演出的事实，不可自行补写未演事件）：${JSON.stringify(chapterBrief)}\n前章结尾（仅作叙述衔接，不重复、不改写前章事实）：${priorText.slice(-4000)}\n局面：${JSON.stringify(specs.map(sceneView))}\n已演事件：${JSON.stringify(events)}\n只输出正文。`,
        { eid, chapter: c, novelId: targetNovel?.novel_id, style },
      )
    const verdict = { skipped: true, status: 'unreviewed', reason: '作者选择的三道门审查流程已移除' },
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
        "INSERT INTO chapter_reviews(review_id,evolution_id,chapter,round,attempt,scene_ids,text,chars,turns,verdict,decision,created_at,novel_id,task_id,source_hash) VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?)",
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
        targetNovel?.novel_id || '',
        targetTask?.task_id || '',
        sourceHash,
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
      ...(chapter ? { chapter: c, scene_ids: ids, novel_id: targetNovel?.novel_id || '', task_id: targetTask?.task_id || '', source_hash: sourceHash } : { scene_id: ids[0] }),
    }
  }
  function chapterSource(eid, chapter) {
    const specs = cards(eid).filter(s => s.chapter === Number(chapter))
    const ids = specs.map(s => s.scene_id)
    const events = timeline(evo(eid)).filter(event => ids.includes(event.scene_id) && ['dialogue', 'narration', 'scene_change'].includes(event.type))
    return { ids, hash: createHash('sha256').update(JSON.stringify({ specs, events })).digest('hex') }
  }
  function validateChapterReview(eid, review) {
    const source = chapterSource(eid, review.chapter)
    if (JSON.stringify(review.scene_ids) !== JSON.stringify(source.ids) || (review.source_hash && review.source_hash !== source.hash))
      throw fault(409, '本章演出内容已变化，请重新成文')
  }
  function syncState(eid, chapter, review) {
    // NULL marks a legacy review; new reviews bind even an absent target as ''.
    const e = evo(eid)
    const bound = review && review.novel_id != null
    const task = bound
      ? review.task_id && one(
          'SELECT t.*,n.is_deleted FROM novel_tasks t JOIN novels n ON n.novel_id=t.novel_id WHERE t.task_id=? AND t.novel_id=? AND t.evolution_id=? AND n.evolution_id=? AND n.user_id=? AND n.world_id=? AND n.is_deleted=0',
          review.task_id, review.novel_id, eid, eid, e.user_id, e.world_id,
        )
      : one(
          'SELECT t.*,n.is_deleted FROM novel_tasks t JOIN novels n ON n.novel_id=t.novel_id WHERE t.evolution_id=? AND n.evolution_id=? AND n.user_id=? AND n.world_id=? AND n.is_deleted=0 ORDER BY t.created_at DESC,t.rowid DESC LIMIT 1',
          eid, eid, e.user_id, e.world_id,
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
    if (!chapterState(eid, review.chapter).all_resolved)
      throw fault(409, '章节仍有未结束场次，不能同步小说')
    validateChapterReview(eid, review)
    const s = syncState(eid, review.chapter, review)
    if (s.state === 'no_novel_task') throw fault(409, '章稿没有有效的目标小说任务，不能保存')
    if (s.state === 'chapter_synced') return { novel_id: s.novel_id, task_id: s.task_id, synced: [], skipped: [{ chapter: review.chapter, reason: 'already_synced' }] }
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
    const text = (review.adopted_text || review.text).trim(),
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
    if (!row || row.decision === 'reject')
      throw fault(409, '成文记录不存在或已撤回')

    if (chapter && !chapterState(eid, chapter).all_resolved)
      throw fault(409, '本章还有未完成场次')
    let novelSync = null
    if (chapter) {
      validateChapterReview(eid, row)
      // Only an explicitly empty binding may acquire a target. A named novel
      // with a missing task must never drift to a later novel or task.
      if (row.novel_id === '' && !row.task_id) {
        const target = ensureNovelTarget(eid)
        row.novel_id = target.novel.novel_id
        row.task_id = target.task.task_id
        run('UPDATE chapter_reviews SET novel_id=?,task_id=? WHERE review_id=?', row.novel_id, row.task_id, row.review_id)
      }
      novelSync = syncReview(eid, row)
      ensureNovelCharacters(store, novelSync.novel_id)
    }
    if (
      !chapter &&
      one('SELECT status FROM scene_specs WHERE evolution_id=? AND scene_id=?', eid, sceneId)?.status !== 'done'
    ) throw fault(409, '本场尚未完成')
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
      novel_sync: novelSync,
    }
  }
  function replayChapter(eid, { chapter, notes = '' }) {
    const c = Number(chapter)
    if (!Number.isInteger(c) || c < 1) throw fault(422, '章节必须是正整数')
    const e = evo(eid)
    if (locks.has(eid) || running.has(eid) || e.status === 'running') throw fault(409, '会话正在运行')
    const specs = cards(eid), affected = specs.filter(s => s.chapter === c)
    const outline = world(e).meta?.chapter_outline || []
    const brief = outline.find(item => Number(item.chapter) === c)
    if (!affected.length && !brief) throw fault(404, '本章还没有场次或章节纲领')
    const first = affected[0] || { scene_id: '', chapter: c, seq: 1 }, ids = new Set(affected.map(s => s.scene_id))
    if (affected.length && first.seq !== 1) throw fault(409, '本章缺少首场，不能重演')
    if (one("SELECT 1 FROM chapter_reviews WHERE evolution_id=? AND chapter=? AND decision='pass' LIMIT 1", eid, c) ||
        affected.some(s => one("SELECT 1 FROM scene_reviews WHERE evolution_id=? AND scene_id=? AND decision='pass' LIMIT 1", eid, s.scene_id)))
      throw fault(409, '已发布内容不能直接重演')
    const ck = first.scene_id ? one('SELECT * FROM scene_checkpoints WHERE evolution_id=? AND scene_id=? ORDER BY created_at,rowid LIMIT 1', eid, first.scene_id) : null
    const existingChapterSceneIds = specs.filter(s => s.chapter === c).map(s => s.scene_id)
    const events = timeline(e)
    const laterIds = new Set(specs.filter(s => s.chapter > c).map(s => s.scene_id))
    // Checkpoints contain global snapshots. Replacing them would erase later chapters' facts.
    const hasLaterHistory = events.some(x => laterIds.has(x.scene_id) || Number(x.chapter) > c) ||
      one('SELECT 1 FROM story_memories WHERE evolution_id=? AND chapter>? LIMIT 1', eid, c) ||
      specs.some(s => s.chapter > c && ['done', 'closed'].includes(s.status))
    const existingReplay = chapterReplays.get(eid)
    const prior = specs.find(s => s.scene_id === e.current_scene_id)
    const replay = { chapter: c, restoreSceneId: existingReplay?.restoreSceneId || (prior && prior.chapter !== c ? prior.scene_id : ''), restoreChapter: existingReplay?.restoreChapter || (prior && prior.chapter !== c ? prior.chapter : 0), chiefGuidance: '' }
    let deleted = 0
    store.transaction(() => {
      saveChapterReplay(eid, replay)
      run("UPDATE world_evolutions SET timeline=?,relationships=?,character_contexts=?,current_scene_id=?,current_round=?,status='waiting_next_round',pause_reason='' WHERE evolution_id=?",
        JSON.stringify(events.filter(x => !ids.has(x.scene_id) && Number(x.chapter) !== c)),
        !hasLaterHistory && ck ? ck.relationships : e.relationships,
        !hasLaterHistory && ck ? ck.character_contexts : e.character_contexts,
        first.scene_id || '', ck?.round ?? e.current_round, eid)
      deleted = run('DELETE FROM story_memories WHERE evolution_id=? AND (chapter=? OR scene_id IN (SELECT scene_id FROM scene_specs WHERE evolution_id=? AND chapter=?))', eid, c, eid, c).changes
      run('DELETE FROM story_memory_bm25 WHERE memory_id NOT IN (SELECT memory_id FROM story_memories)')
      // Existing cards are discarded after the old loop finishes; new cards are generated from the latest saved outline.
      // Do not retain stale scene requirements after a chapter brief edit.
      run("UPDATE scene_reviews SET decision='reject',notes=?,decided_at=? WHERE evolution_id=? AND decision='pending' AND scene_id IN (SELECT scene_id FROM scene_specs WHERE evolution_id=? AND chapter=?)", notes, seconds(), eid, eid, c)
      run("UPDATE chapter_reviews SET decision='reject',notes=?,decided_at=? WHERE evolution_id=? AND chapter=? AND decision='pending'", notes, seconds(), eid, c)
      // Rebuild every scene card from the edited chapter outline; keep other chapters intact.
      run('DELETE FROM scene_checkpoints WHERE evolution_id=? AND scene_id IN (SELECT scene_id FROM scene_specs WHERE evolution_id=? AND chapter=?)', eid, eid, c)
      for (const sceneId of existingChapterSceneIds)
        run('DELETE FROM scene_specs WHERE evolution_id=? AND scene_id=?', eid, sceneId)
    })
    chapterReplays.set(eid, replay)
    return { chapter: c, rolled_back_to: first.scene_id, memories_deleted: deleted }
  }
  function replayScene(eid, { sceneId, notes = '' }) {
    const e = evo(eid)
    if (e.status === 'running') throw fault(409, '演出过程中不能重演')
    const spec = cards(eid).find(s => s.scene_id === sceneId)
    if (!spec) throw fault(404, '场次不存在')
    if (current(e)?.scene_id !== sceneId) throw fault(409, '只能重演当前场次')
    if (one("SELECT 1 FROM scene_reviews WHERE evolution_id=? AND scene_id=? AND decision='pass' LIMIT 1", eid, sceneId) || one("SELECT 1 FROM chapter_reviews WHERE evolution_id=? AND chapter=? AND decision='pass' LIMIT 1", eid, spec.chapter)) throw fault(409, '已发布内容不能直接重演')
    const events = timeline(e), ck = one('SELECT * FROM scene_checkpoints WHERE evolution_id=? AND scene_id=? ORDER BY created_at,rowid LIMIT 1', eid, sceneId)
    const kept = events.filter(x => x.scene_id !== sceneId)
    const deleted = run('DELETE FROM story_memories WHERE evolution_id=? AND scene_id=?', eid, sceneId).changes
    run('DELETE FROM story_memory_bm25 WHERE memory_id NOT IN (SELECT memory_id FROM story_memories)')
    run("UPDATE world_evolutions SET timeline=?,relationships=?,character_contexts=?,current_scene_id=?,status='waiting_next_round',pause_reason='' WHERE evolution_id=?", JSON.stringify(kept), ck?.relationships || e.relationships, ck?.character_contexts || e.character_contexts, sceneId, eid)
    run("UPDATE scene_specs SET status='pending' WHERE evolution_id=? AND scene_id=?", eid, sceneId)
    run("UPDATE scene_reviews SET decision='reject',notes=?,decided_at=? WHERE evolution_id=? AND scene_id=? AND decision='pending'", notes, seconds(), eid, sceneId)
    run("UPDATE chapter_reviews SET decision='reject',notes=?,decided_at=? WHERE evolution_id=? AND chapter=? AND decision='pending'", notes, seconds(), eid, spec.chapter)
    return { scene_id: sceneId, rolled_back_to: sceneId, memories_deleted: deleted, notes }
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
    const guidance = String(notes || '').trim()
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
        guidance,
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
    const planVersions=all('SELECT chapter,source_hash,content FROM chapter_causal_plans WHERE evolution_id=? ORDER BY created_at,rowid',eid)
    return chapters.map((chapter) => {
      const s = chapterState(eid, chapter),
        r = s.review,
        target = syncState(eid, chapter, r)
      const action = !s.all_resolved
        ? 'not_ready'
        : target.state === 'author_protected'
          ? 'protected'
          : target.state === 'no_novel_task'
            ? 'no_target'
            : target.state === 'chapter_synced'
              ? 'synced'
              : r?.decision === 'pass'
                  ? 'sync_only'
                  : r?.decision === 'pending'
                    ? 'pass_and_sync'
                    : 'compose'
      const { manifest, manifestPath, path, ...publicTarget } = target
      return {
        chapter,
        title: s.title,
        causal_plan: planVersions.filter(p=>p.chapter===chapter).map(p=>({source_hash:p.source_hash,...json(p.content,{})})).at(-1)||null,
        scene_count: s.scenes.length,
        done_count: s.scenes.filter((x) => x.status === 'done').length,
        all_done: s.all_done,
        review: r
          ? {
              review_id: r.review_id,
              attempt: r.attempt,
              decision: r.decision,
              chars: r.chars,
              skipped: r.verdict?.skipped === true,
              status: r.editorial_status || 'legacy_unreviewed',
              adopted_version: r.adopted_version || '',
              unresolved: (()=>{const snap=one('SELECT content FROM evolution_state_snapshots WHERE evolution_id=? AND chapter=? ORDER BY created_at DESC,rowid DESC LIMIT 1',eid,chapter);return snap?json(snap.content,{}).unresolved||[]:[]})(),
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
    ensureNovelTarget,
    editChapter,
    adoptChapter,
    validateChapterReview,
    chapterState,
    ensureChapterPlan,
    recordActualState,
    performedState,
    pass,
    reject,
    replayScene,
    replayChapter,
    backfillCatalog,
    syncReview,
    syncState,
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
