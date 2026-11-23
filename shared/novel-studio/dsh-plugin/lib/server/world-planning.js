import { normalizeAttitudes } from './attitudes.js'
// SPDX-License-Identifier: AGPL-3.0-or-later
// AI output boundary for the author-facing world planner. No storage or model I/O.
import { createHash } from 'node:crypto'
import { fault } from './engine.js'

const object = value => {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { throw fault(502,'AI 世界规划返回了无法解析的 JSON 字段') }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}
const array = value => {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { throw fault(502,'AI 世界规划返回了无法解析的 JSON 列表') }
  }
  return Array.isArray(value) ? value : []
}
const str = value => typeof value === 'string' ? value.trim() : ''
const empty = value => value === undefined || value === null || value === '' || Array.isArray(value) && value.length === 0 || value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0
const stableId = (prefix,value) => `${prefix}_${createHash('sha256').update(String(value)).digest('hex').slice(0,12)}`
// Author data wins at every populated field; AI may only fill blanks or append.
function fillBlanks(author, generated) {
  const result={...generated}
  for(const [key,value] of Object.entries(author || {})) {
    if(empty(value))continue
    result[key]=value && typeof value==='object' && !Array.isArray(value) ? fillBlanks(value,object(result[key])) : value
  }
  return result
}
function mergeEntries(author,generated,keyOf) {
  const rows=author.map(row=>({...row})),keys=new Map(rows.map((row,i)=>[keyOf(row),i]))
  for(const row of generated) {
    const key=keyOf(row)
    if(keys.has(key))rows[keys.get(key)]=fillBlanks(rows[keys.get(key)],row)
    else {keys.set(key,rows.length);rows.push(row)}
  }
  return rows
}
function readable(value) {
  if(typeof value==='string')return value.trim()
  if(Array.isArray(value))return value.map(readable).filter(Boolean).join('；')
  if(value && typeof value==='object')return Object.values(value).map(readable).filter(Boolean).join('；')
  return typeof value==='number' || typeof value==='boolean' ? String(value) : ''
}
function characters(value) {
  return array(value).map(object).filter(c=>str(c.name)).map(c=>({...c,attitudes:Object.fromEntries(Object.entries(normalizeAttitudes(c.attitudes)).map(([name,value])=>[name,readable(value)]).filter(([name,value])=>name&&value))}))
}
function outline(value) {
  return array(value).map(object).map((row,i)=>({...row,chapter:Number(row.chapter)||i+1,...(row.events!==undefined?{events:array(row.events).map(readable).filter(Boolean)}:{})})).filter(row=>Number.isInteger(row.chapter)&&row.chapter>0)
}
function worldMap(value) {
  const map=object(value)
  const places=array(map.places).map(object).filter(p=>str(p.name)).map((p,i)=>({...p,id:str(p.id)||stableId('place',p.name),name:str(p.name),x:Number.isFinite(Number(p.x))?Math.max(0,Math.min(100,Number(p.x))):20+(i%4)*20,y:Number.isFinite(Number(p.y))?Math.max(0,Math.min(100,Number(p.y))):20+Math.floor(i/4)*20,description:str(p.description)}))
  return {...map,regions:array(map.regions).map(object),places,routes:array(map.routes).map(object)}
}
function mergeMap(author,generated) {
  const before=worldMap(author),after=worldMap(generated)
  const aliases=new Map()
  const generatedPlaces=after.places.map(place=>{
    const known=before.places.find(old=>old.id===place.id || old.name===place.name)
    if(known){aliases.set(place.id,known.id);return {...place,id:known.id}}
    return place
  })
  const places=mergeEntries(before.places,generatedPlaces,p=>p.id || p.name),names=new Map(places.map(p=>[p.name,p.id]))
  const ids=new Set(places.map(p=>p.id))
  const routes=mergeEntries(before.routes,after.routes,r=>r.id || `${r.from}:${r.to}`)
    .map(r=>({...r,from:aliases.get(r.from)||names.get(r.from)||r.from,to:aliases.get(r.to)||names.get(r.to)||r.to}))
    .filter(r=>(!r.from || ids.has(r.from))&&(!r.to || ids.has(r.to)))
  return {...fillBlanks(before,after),regions:mergeEntries(before.regions,after.regions,r=>r.id || r.name),places,routes}
}
function events(value) {
  return array(value).map(object).filter(e=>str(e.title)||str(e.description)).map(e=>({...e,id:str(e.id)||stableId('event',`${e.chapter}:${e.title}:${e.time_label}`),chapter:Math.max(1,Number(e.chapter)||1),title:str(e.title),time_label:str(e.time_label),place_id:str(e.place_id),description:str(e.description)}))
}
const metaKeys=['pitch','style','storyline','chapter_outline','relations','factions','cast_roles','timeline','world_map','timeline_events','qa_world_map','qa_timeline']
function metadata(value,flat={}) {
  const meta={...object(value)}
  for(const key of metaKeys)if(meta[key]===undefined && flat[key]!==undefined)meta[key]=flat[key]
  for(const key of ['pitch','style','cast_roles'])if(meta[key]!==undefined)meta[key]=object(meta[key])
  for(const key of ['relations','factions','timeline','qa_world_map','qa_timeline'])if(meta[key]!==undefined)meta[key]=array(meta[key])
  if(meta.chapter_outline!==undefined)meta.chapter_outline=outline(meta.chapter_outline)
  if(meta.world_map!==undefined)meta.world_map=worldMap(meta.world_map)
  if(meta.timeline_events!==undefined)meta.timeline_events=events(meta.timeline_events)
  return meta
}
function flatten(value) {
  const raw=object(value),nested=object(raw.world)
  const output={...nested,...raw};delete output.world
  output.meta=metadata({...object(nested.meta),...object(raw.meta)},output)
  if(output.characters!==undefined)output.characters=characters(output.characters)
  if(output.rules!==undefined)output.rules=array(output.rules).map(readable).filter(Boolean)
  if(output.initial_event!==undefined)output.initial_event=object(output.initial_event)
  return output
}
function mergeMeta(author,generated) {
  const before=metadata(author),after=metadata(generated),merged=fillBlanks(before,after)
  if(before.chapter_outline!==undefined||after.chapter_outline!==undefined)merged.chapter_outline=mergeEntries(outline(before.chapter_outline),outline(after.chapter_outline),c=>c.chapter)
  if(before.world_map!==undefined||after.world_map!==undefined)merged.world_map=mergeMap(before.world_map,after.world_map)
  if(before.timeline_events!==undefined||after.timeline_events!==undefined) {
    const existing=events(before.timeline_events)
    const generated=events(after.timeline_events).map(event=>{const known=existing.find(old=>old.id===event.id || old.chapter===event.chapter && old.title===event.title);return known?{...event,id:known.id}:event})
    merged.timeline_events=mergeEntries(existing,generated,e=>e.id)
  }
  return merged
}
export const planningSections={
  world_map:'{world_map:{regions:[{id,name,description}],places:[{id,name,x:number,y:number,description}],routes:[{id,from,to,description}]}}',
  timeline:'{timeline_events:[{id,chapter:number,title,time_label,place_id,description}]}',
}
const questionScopes=new Set(['world','cast','relations','factions','story','world_map','timeline'])
export function worldPlanningInstructions(path,body) {
  if(path==='/api/worlds/ai/questions'&&!questionScopes.has(body.scope || 'world'))throw fault(422,'未知建世界提问范围')
  const scope=body.scope || body.section || 'world'
  return `\n本次规划范围 scope=${scope}。地图使用0到100百分比坐标，坐标只是作者审阅的示意，不推断未经给出的距离。world_map/timeline 只整理作者资料与回答中已有的地点、路径、时间、事件，以及 meta.chapter_outline 中明确的情节；不得凭空改变剧情，不得新增关键事件或改动已确定人物/章节/顺序。既有地图与时间线非空字段必须保留，只补空和追加有依据的节点。地点引用使用 world_map.places 的 id。缺少会改变剧情的关键信息时先提问，不自行决定。提问最多6条具体可回答的问题，避免重复已回答内容；地图问地点关系和交通限制，时间线问相对顺序、时长和章纲衔接。补全只返回当前分区的平铺 JSON，不包在 meta/world。`
}
export function normalizeWorldPlanning(path,body,value) {
  const response=flatten(value),draft=flatten(body.draft || body),meta=mergeMeta(draft.meta,response.meta)
  if(path==='/api/worlds/ai/questions') {
    if(!Array.isArray(object(value).questions))throw fault(502,'Agent 未返回有效问题列表')
    const seen=new Set()
    const questions=object(value).questions.map(object).filter(q=>str(q.question)).filter(q=>{const question=str(q.question);if(seen.has(question))return false;seen.add(question);return true}).slice(0,6).map((q,i)=>({id:str(q.id)||`q${i+1}`,question:str(q.question),hint:str(q.hint),...(Array.isArray(q.options)?{options:q.options.map(str).filter(Boolean).slice(0,8)}:{})}))
    return {questions}
  }
  const mergedCharacters=mergeEntries(characters(draft.characters),characters(response.characters),c=>c.name)
  if(path==='/api/worlds/complete-config') {
    if(!Array.isArray(response.characters)||!Array.isArray(response.rules)||!response.initial_event||typeof response.world_history!=='string')throw fault(502,'Agent 世界配置不完整')
    const merged=fillBlanks(draft,response)
    return {world_history:merged.world_history || '',rules:merged.rules || [],initial_event:merged.initial_event || {},characters:mergedCharacters,...(Object.keys(meta).length?{meta}:{})}
  }
  if(path==='/api/worlds/ai/import')return {...response,meta, ...(response.characters!==undefined?{characters:mergedCharacters}:{})}
  if(path==='/api/worlds/ai/fill') {
    const section=body.section
    if(section==='world_map')return {world_map:meta.world_map || mergeMap({},response.world_map)}
    if(section==='timeline')return {timeline_events:meta.timeline_events || events(response.timeline_events)}
    if(section==='story')return {...response,...Object.fromEntries(['storyline','chapter_outline'].filter(k=>meta[k]!==undefined).map(k=>[k,meta[k]]))}
    if(section==='characters')return {...response,characters:mergedCharacters,...(meta.cast_roles?{cast_roles:meta.cast_roles}:{})}
    return response
  }
  return response
}
