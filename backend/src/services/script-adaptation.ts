/** 剧本改编契约：approved D0 -> 剧本 -> 覆盖映射/问题/版本。 */
import { createHash } from 'node:crypto'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { scriptFormatIssues, validateFormattedScript } from './script-format.js'
import { resolveScriptStyle, validateScriptStyle } from './script-style-presets.js'
import { parseScriptSegments } from './script-segments.js'
import { getApprovedDirectorPlan, type DirectorPlanView } from './director-plan.js'

export interface ScriptAdaptationIssue {
  ruleId: string
  severity: 'error' | 'warning'
  message: string
  evidence: string
  action: string
}

export interface ScriptSceneCoverage {
  sceneKey: string
  segmentKey: string | null
  covered: boolean
  castMissing: string[]
}

export interface ScriptKeyCoverage {
  id: string
  label: string
  covered: boolean
}

export type ScriptFactKind = 'action' | 'reveal' | 'relationship' | 'dialogue'

export interface ScriptFactCoverage {
  id: string
  kind: ScriptFactKind
  label: string
  sourceEvidence: string
  mappedTo: Record<string, string>
  covered: boolean
  reason: string
}

export interface ScriptCoverage {
  scenes: ScriptSceneCoverage[]
  keyBeats: ScriptKeyCoverage[]
  keyShots: ScriptKeyCoverage[]
  facts: ScriptFactCoverage[]
  sceneCount: number
  coveredSceneCount: number
  keyBeatCount: number
  coveredKeyBeatCount: number
  keyShotCount: number
  coveredKeyShotCount: number
  factCount: number
  coveredFactCount: number
}

export interface ScriptAdaptation {
  coverage: ScriptCoverage
  issues: ScriptAdaptationIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
  d0PlanId: number
  d0PlanVersion: number
  d0Hash: string
  sourceHash: string | null
  scriptHash: string
}

export interface ScriptAdaptationView {
  id: number
  episode_id: number
  drama_id: number
  version: number
  d0_plan_id: number
  d0_plan_version: number
  d0_hash: string
  source_hash: string | null
  script_hash: string
  coverage: ScriptCoverage
  issues: ScriptAdaptationIssue[]
  gate: { passed: boolean; errorCount: number; warningCount: number }
  status: string
  created_by: string | null
  approved_by: string | null
  approved_at: string | null
  approval_note: string | null
  created_at: string
  updated_at: string
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function scriptContentFingerprint(script: string): string {
  return sha256(String(script || '').trim())
}

function normalize(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s，。！？；：、,.!?;:"'“”‘’（）()【】\[\]△]/g, '')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function record(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function evidenceOf(item: any): string {
  const value = record(item)
  if (!value) return text(item)
  const refs = array(value.sourceRefs)
    .map(ref => text(record(ref)?.text))
    .filter(Boolean)
  if (refs.length) return refs.join(' ')
  return text(value.text || value.dialogueText || value.summary)
}

function containsEvidence(script: string, evidence: string): boolean {
  const source = normalize(evidence)
  if (!source) return false
  const haystack = normalize(script)
  if (haystack.includes(source)) return true
  // 剧本改编会改词序/标点，至少保留源文前 30 个非空白字符作为硬证据锚点。
  return source.length >= 8 && haystack.includes(source.slice(0, 30))
}

function factKindOf(item: Record<string, any>): ScriptFactKind {
  const raw = text(item.kind || item.type || item.category).toLowerCase()
  if (['reveal', 'information', 'info', 'information_reveal'].includes(raw)) return 'reveal'
  if (['relationship', 'relation', 'relationship_change'].includes(raw)) return 'relationship'
  if (['dialogue', 'line', 'speech'].includes(raw)) return 'dialogue'
  return 'action'
}

function targetOf(item: Record<string, any>): Record<string, string> {
  const target = record(item.target) || {}
  return {
    sceneKey: text(target.sceneKey || target.scene_key || item.sceneKey || item.scene_key),
    beatId: text(target.beatId || target.beat_id || item.beatId || item.beat_id),
    directorShotId: text(target.directorShotId || target.director_shot_id || item.directorShotId || item.director_shot_id),
  }
}

function targetExistsInPlan(target: Record<string, string>, plan: Record<string, any>): boolean {
  if (target.sceneKey) return array(plan.scenes).some(item => text(record(item)?.sceneKey) === target.sceneKey)
  if (target.beatId) return array(plan.keyBeats).some(item => text(record(item)?.beatId || record(item)?.id) === target.beatId)
  if (target.directorShotId) return array(plan.keyShots).some(item => text(record(item)?.directorShotId || record(item)?.shotId) === target.directorShotId)
  return false
}

function countGate(issues: ScriptAdaptationIssue[]) {
  const errorCount = issues.filter(issue => issue.severity === 'error').length
  const warningCount = issues.filter(issue => issue.severity === 'warning').length
  return { passed: errorCount === 0, errorCount, warningCount }
}

export function buildScriptAdaptation(
  script: string,
  d0: DirectorPlanView,
): ScriptAdaptation {
  const issues: ScriptAdaptationIssue[] = []
  const add = (ruleId: string, severity: 'error' | 'warning', message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity, message, evidence, action })
  }
  const source = String(script || '').trim()
  const formatErrors = validateFormattedScript(source)
  for (const issue of scriptFormatIssues(formatErrors)) {
    issues.push(issue)
  }
  // 风格档位：只有项目显式选择或题材命中预设时才校验；默认不注入，保持既有行为不变。
  const dramaStyle = db.select({
    genre: schema.dramas.genre,
    style: schema.dramas.style,
    metadata: schema.dramas.metadata,
  }).from(schema.dramas).where(eq(schema.dramas.id, d0.drama_id)).get()
  const styleResolved = resolveScriptStyle(dramaStyle || null)
  if (styleResolved.main) {
    issues.push(...validateScriptStyle(source, styleResolved))
  }
  const segments = parseScriptSegments(source)
  const plan = record(d0.document.plan) || {}
  const d0Scenes = array(plan.scenes)
  const sceneCoverage: ScriptSceneCoverage[] = []
  const usedSegments = new Set<string>()
  for (const [index, rawScene] of d0Scenes.entries()) {
    const scene = record(rawScene) || {}
    const sceneKey = text(scene.sceneKey)
    const exact = segments.find(segment => segment.key === sceneKey && !usedSegments.has(segment.key))
    const byLocation = !exact && segments.find(segment => {
      if (usedSegments.has(segment.key)) return false
      const location = text(scene.location)
      return Boolean(location && segment.text.includes(location))
    })
    const byOrder = !exact && !byLocation && segments.length === d0Scenes.length && !usedSegments.has(segments[index].key)
      ? segments[index]
      : null
    const segment = exact || byLocation || byOrder
    if (segment) usedSegments.add(segment.key)
    const castMissing = array(scene.cast)
      .map(text)
      .filter(Boolean)
      .filter(name => !normalize(source).includes(normalize(name)))
    sceneCoverage.push({
      sceneKey,
      segmentKey: segment?.key || null,
      covered: Boolean(segment?.body),
      castMissing,
    })
    if (!segment?.body) add('SC-SCENE', 'error', `D0 场次 ${sceneKey || index + 1} 没有对应剧本内容`, sceneKey || `第 ${index + 1} 场`, '补写该场或回到 D0 修改并重新批准')
    if (castMissing.length) add('SC-CAST', 'warning', `场次 ${sceneKey} 缺少 D0 人物：${castMissing.join('、')}`, sceneKey, '补回人物或说明合并/删除理由')
  }
  for (const segment of segments) {
    if (!usedSegments.has(segment.key)) {
      add('SC-EXTRA', 'warning', `剧本场次 ${segment.key} 没有对应 D0 场次`, segment.header, '合并回 D0 场次，或回到 D0 新增场次并重新批准')
    }
  }

  const knownCharacters = new Set(
  db.select({ name: schema.characters.name }).from(schema.characters)
    .where(and(eq(schema.characters.dramaId, d0.drama_id), isNull(schema.characters.deletedAt)))
    .all()
    .map(item => item.name),
)
for (const scene of d0Scenes) {
  for (const name of array(record(scene)?.cast).map(text).filter(Boolean)) knownCharacters.add(name)
}
const speakerRe = /^\s*(?:@)?([\u4e00-\u9fa5A-Za-z0-9·\-]{1,16})\s*(?:[（(][^）)]*[）)])?\s*[：:]/
for (const line of source.split(/\r?\n/)) {
  const speaker = text(line.match(speakerRe)?.[1])
  if (!speaker || speaker === '旁白' || speaker === '画外音') continue
  if (!knownCharacters.has(speaker)) {
    add('SC-ENTITY', 'warning', `剧本出现未建档说话人：${speaker}`, speaker, '先提取资产或确认是临时群演；批准时记录理由')
  }
}

const keyBeats = array(plan.keyBeats)
  const beatCoverage = keyBeats.map((raw, index) => {
    const beat = record(raw)
    const id = text(beat?.beatId || beat?.id) || `beat-${index + 1}`
    const evidence = evidenceOf(raw)
    const covered = containsEvidence(source, evidence)
    if (!covered) add('SC-BEAT', 'warning', `关键 Beat ${id} 没有找到可验证的剧本证据`, evidence || id, '补回关键 Beat，或回 D0 说明该 Beat 合并/删除')
    return { id, label: text(beat?.text) || id, covered }
  })

  const keyShots = array(plan.keyShots)
  const shotCoverage = keyShots.map((raw, index) => {
    const shot = record(raw)
    const id = text(shot?.directorShotId || shot?.shotId) || `shot-${index + 1}`
    const evidence = evidenceOf(raw)
    const covered = containsEvidence(source, evidence)
    if (!covered) add('SC-SHOT', 'warning', `关键镜头 ${id} 的前置动作/台词/道具没有找到剧本证据`, evidence || id, '补足关键镜头前置条件，或回 D0/D1 修改关键镜头')
    return { id, label: text(shot?.purpose) || id, covered }
  })

  const factCoverage: ScriptFactCoverage[] = []
  const derivations = array(plan.derivations)
  for (const [index, raw] of derivations.entries()) {
    const item = record(raw) || {}
    const id = text(item.id) || `derivation-${index + 1}`
    const evidence = evidenceOf(raw)
    const target = targetOf(item)
    const hasTarget = Boolean(target.sceneKey || target.beatId || target.directorShotId)
    const targetExists = hasTarget && targetExistsInPlan(target, plan)
    const covered = containsEvidence(source, evidence) && targetExists
    if (!containsEvidence(source, evidence)) {
      add('SC-FACT', 'warning', `关键事实 ${id} 没有找到可验证的剧本证据`, evidence || id, '补回该事实，或回 D0 说明合并/删除理由')
    }
    if (!hasTarget || !targetExists) {
      add('SC-FACT-TARGET', 'warning', `关键事实 ${id} 没有可定位的 D0/Beat/Shot 目标`, JSON.stringify(target), '把事实绑定到已批准的场次、Beat 或关键镜头')
    }
    factCoverage.push({
      id,
      kind: factKindOf(item),
      label: text(item.result || item.label || item.text) || id,
      sourceEvidence: evidence,
      mappedTo: Object.fromEntries(Object.entries(target).filter(([, value]) => value)),
      covered,
      reason: text(item.reason),
    })
  }

  let dialogueNo = 0
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(speakerRe)
    if (!match) continue
    const speaker = text(match[1])
    const content = line.slice(match[0].length).trim()
    if (!speaker || !content) continue
    dialogueNo += 1
    const segment = segments.find(item => item.text.includes(line.trim()))
    factCoverage.push({
      id: `dialogue-${dialogueNo}`,
      kind: 'dialogue',
      label: `${speaker}：${content.slice(0, 40)}`,
      sourceEvidence: content,
      mappedTo: segment ? { sceneKey: segment.key } : {},
      covered: Boolean(content),
      reason: '逐句对白',
    })
  }

  const coverage: ScriptCoverage = {
    scenes: sceneCoverage,
    keyBeats: beatCoverage,
    keyShots: shotCoverage,
    facts: factCoverage,
    sceneCount: sceneCoverage.length,
    coveredSceneCount: sceneCoverage.filter(item => item.covered).length,
    keyBeatCount: beatCoverage.length,
    coveredKeyBeatCount: beatCoverage.filter(item => item.covered).length,
    keyShotCount: shotCoverage.length,
    coveredKeyShotCount: shotCoverage.filter(item => item.covered).length,
    factCount: factCoverage.length,
    coveredFactCount: factCoverage.filter(item => item.covered).length,
  }
  return {
    coverage,
    issues,
    gate: countGate(issues),
    d0PlanId: d0.id,
    d0PlanVersion: d0.version,
    d0Hash: d0.plan_hash,
    sourceHash: d0.source_hash || null,
    scriptHash: scriptContentFingerprint(source),
  }
}

function adaptationView(row: typeof schema.scriptAdaptations.$inferSelect): ScriptAdaptationView {
  return {
    id: row.id,
    episode_id: row.episodeId,
    drama_id: row.dramaId,
    version: row.version,
    d0_plan_id: row.d0PlanId,
    d0_plan_version: row.d0PlanVersion,
    d0_hash: row.d0Hash,
    source_hash: row.sourceHash,
    script_hash: row.scriptHash,
    coverage: JSON.parse(row.coverageJson) as ScriptCoverage,
    issues: row.issuesJson ? JSON.parse(row.issuesJson) as ScriptAdaptationIssue[] : [],
    gate: {
      passed: (row.issuesJson ? (JSON.parse(row.issuesJson) as ScriptAdaptationIssue[]).every(issue => issue.severity !== 'error') : true),
      errorCount: row.issuesJson ? (JSON.parse(row.issuesJson) as ScriptAdaptationIssue[]).filter(issue => issue.severity === 'error').length : 0,
      warningCount: row.issuesJson ? (JSON.parse(row.issuesJson) as ScriptAdaptationIssue[]).filter(issue => issue.severity === 'warning').length : 0,
    },
    status: row.status,
    created_by: row.createdBy,
    approved_by: row.approvedBy,
    approved_at: row.approvedAt,
    approval_note: row.approvalNote,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export function getLatestScriptAdaptation(episodeId: number): ScriptAdaptationView | null {
  const row = db.select().from(schema.scriptAdaptations)
    .where(eq(schema.scriptAdaptations.episodeId, episodeId))
    .orderBy(desc(schema.scriptAdaptations.version), desc(schema.scriptAdaptations.id))
    .get()
  return row ? adaptationView(row) : null
}

export function getScriptAdaptation(id: number): ScriptAdaptationView | null {
  const row = db.select().from(schema.scriptAdaptations).where(eq(schema.scriptAdaptations.id, id)).get()
  return row ? adaptationView(row) : null
}

/** The only script version a downstream stage may consume. */
export function currentApprovedScriptAdaptation(episodeId: number): ScriptAdaptationView | null {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) return null
  const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
  const adaptation = getLatestScriptAdaptation(episodeId)
  if (!d0 || !adaptation || adaptation.status !== 'approved') return null
  if (adaptation.d0_plan_id !== d0.id || adaptation.d0_hash !== d0.plan_hash) return null
  if (adaptation.script_hash !== scriptContentFingerprint(episode.scriptContent || '')) return null
  return adaptation
}

export class ScriptVersionConflict extends Error {
  readonly status = 409
  readonly code = 'SCRIPT_VERSION_CONFLICT'
  constructor(public data: { current_version: number; current_script: string }) {
    super('此集剧本已在另一个窗口修改')
  }
}

export function scriptRewriteInputFingerprint(episodeId: number): string {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
  return sha256(JSON.stringify({ content: episode.content, script: episode.scriptContent,
    d0: d0 ? { id: d0.id, version: d0.version, hash: d0.plan_hash, source: d0.source_hash } : null }))
}

export function saveScriptForEpisode(input: {
  episodeId: number
  script: string
  createdBy?: string
  baseVersion?: number
  inputFingerprint?: string
}): { scriptContent: string; adaptation: ScriptAdaptationView } {
  const episodeId = Number(input.episodeId)
  return db.transaction(() => {
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt) throw new Error('剧集不存在')
  const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
  if (!d0 || d0.stale) throw new Error('剧本改编前必须先预览并批准当前输入的 D0 剧本导演预演')
  const script = String(input.script || '').trim()
  const adaptation = buildScriptAdaptation(script, d0)
  if (!adaptation.gate.passed) {
    const errors = adaptation.issues.filter(issue => issue.severity === 'error')
    throw Object.assign(new Error(`剧本改编存在结构错误，不能保存：${errors.map(issue => issue.message).join('；')}`), {
      code: 'SCRIPT_ADAPTATION_BLOCKED',
      status: 422,
      data: { issues: errors },
    })
  }
  const latest = db.select({ version: schema.scriptAdaptations.version })
    .from(schema.scriptAdaptations)
    .where(eq(schema.scriptAdaptations.episodeId, episodeId))
    .orderBy(desc(schema.scriptAdaptations.version))
    .get()
  const currentVersion = Number(latest?.version || 0)
  if (input.baseVersion !== undefined && Number(input.baseVersion) !== currentVersion) {
    throw new ScriptVersionConflict({
      current_version: currentVersion,
      current_script: String(episode.scriptContent || ''),
    })
  }
  const version = currentVersion + 1
  if (input.inputFingerprint !== undefined && scriptRewriteInputFingerprint(episodeId) !== input.inputFingerprint) {
    throw new Error('编剧输入依据已变化：原文、剧本或批准D0已更新，请重新发起改写')
  }
  const ts = now()
  db.transaction((tx) => {
    tx.update(schema.episodes)
      .set({ scriptContent: script, updatedAt: ts })
      .where(eq(schema.episodes.id, episodeId))
      .run()
    tx.insert(schema.scriptAdaptations).values({
      episodeId,
      dramaId: episode.dramaId,
      version,
      d0PlanId: d0.id,
      d0PlanVersion: d0.version,
      d0Hash: d0.plan_hash,
      sourceHash: d0.source_hash || null,
      scriptHash: adaptation.scriptHash,
      coverageJson: JSON.stringify(adaptation.coverage),
      issuesJson: JSON.stringify(adaptation.issues),
      status: 'draft',
      createdBy: input.createdBy || 'local-operator',
      createdAt: ts,
      updatedAt: ts,
    }).run()
  })
  const record = getLatestScriptAdaptation(episodeId)!
  return { scriptContent: script, adaptation: record }
  })
}

export function approveScriptAdaptation(
  id: number,
  input: { approvedBy?: string; note?: string } = {},
): ScriptAdaptationView {
  const view = getScriptAdaptation(id)
  if (!view) throw new Error('剧本改编记录不存在')
  if (view.status === 'approved') throw new Error('剧本改编记录已经批准')
  if (view.status === 'superseded') throw new Error('剧本改编记录已被新版本替代')
  if (view.issues.some(issue => issue.severity === 'error')) throw new Error('剧本改编仍有结构错误，不能批准')
  const warnings = view.issues.filter(issue => issue.severity === 'warning')
  const note = String(input.note || '').trim()
  if (warnings.length && !note) throw new Error('剧本改编有警告，批准时必须填写例外理由')
  const ts = now()
  db.transaction((tx) => {
    tx.update(schema.scriptAdaptations)
      .set({ status: 'superseded', updatedAt: ts })
      .where(and(
        eq(schema.scriptAdaptations.episodeId, view.episode_id),
        eq(schema.scriptAdaptations.status, 'approved'),
      ))
      .run()
    tx.update(schema.scriptAdaptations)
      .set({
        status: 'approved',
        approvedBy: input.approvedBy || 'local-operator',
        approvedAt: ts,
        approvalNote: note || null,
        updatedAt: ts,
      })
      .where(eq(schema.scriptAdaptations.id, id))
      .run()
  })
  return getScriptAdaptation(id)!
}
