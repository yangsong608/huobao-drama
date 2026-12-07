import Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import path from 'node:path'

const source = process.env.SCENE_SOURCE_DB || 'C:/Users/Administrator/AppData/Roaming/HuobaoDrama/data/huobao.sqlite3'
const output = path.resolve(process.env.SCENE_EVIDENCE_DIR || '../tmp/d1-scene-bindings')
await fs.mkdir(output, { recursive: true })
const copy = path.join(output, `snapshot-${Date.now()}.sqlite3`)
const original = new Database(source, { readonly: true })
await original.backup(copy)
original.close()
process.env.SQLITE_PATH = copy
process.env.HUOBAO_DATA_DIR = output
process.env.MYSQL_AUTO_IMPORT = 'false'
const { db, schema } = await import('../src/db/index.js')
const { eq } = await import('drizzle-orm')
const { segmentSceneIds, createV3ProductionJob } = await import('../src/services/storyboard-v3-production.js')
const { getApprovedDirectorPlan } = await import('../src/services/director-plan.js')
const { buildPlanDocumentForEpisode } = await import('../src/services/storyboard-plan-document.js')
const { repairGeneratedInsertCast } = await import('../src/services/repair-insert-cast.js')
const { repairGeneratedSceneReferences } = await import('../src/services/repair-scene-references.js')
const { evaluateStoryboardGenerationGate } = await import('../src/services/storyboard-generation-gate.js')
const episodeId = Number(process.env.SCENE_EPISODE_ID || 4)
if (process.env.SCENE_WITHOUT_MANUAL_BINDINGS === '1') {
  ;(db as any).$client.prepare('DELETE FROM app_settings WHERE key LIKE ?').run(`asset.binding.${episodeId}.%`)
}
const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()!
const script = String(episode.scriptContent || episode.content || '')
const director = getApprovedDirectorPlan(episodeId, 'production')
const report: any = { episodeId, originalReadOnly: true, withoutManualBindings: process.env.SCENE_WITHOUT_MANUAL_BINDINGS === '1', providerCalls: 0, directorId: director?.id,
  directorScenes: director?.document.plan.scenes, segments: [], plan: null }
try {
  const first = (db as any).$client.prepare('SELECT id FROM storyboards WHERE episode_id=? AND deleted_at IS NULL ORDER BY storyboard_number LIMIT 1').get(episodeId)
  if (first) report.gateBefore = await evaluateStoryboardGenerationGate(episodeId, first.id)
  report.sceneReferencesRepaired = repairGeneratedSceneReferences()
  report.sceneReferencesSecondPass = repairGeneratedSceneReferences()
  if (first) report.gateAfter = await evaluateStoryboardGenerationGate(episodeId, first.id)
  report.repaired = repairGeneratedInsertCast()
  report.repairSecondPass = repairGeneratedInsertCast()
  report.firstShot = (db as any).$client.prepare('SELECT id, cast_on_screen, cast_off_screen, angle, video_prompt FROM storyboards WHERE episode_id=? AND deleted_at IS NULL ORDER BY storyboard_number LIMIT 1').get(episodeId)
  for (const label of ['S01', 'S02', 'S03']) {
    try { report.segments.push({ label, sceneIds: segmentSceneIds(episodeId, label, script) }) }
    catch (error) { report.segments.push({ label, error: String(error) }) }
  }
  try {
    const { document } = await buildPlanDocumentForEpisode({ episodeId, options: { requireDirectorPlan: true } })
    report.plan = { scenes: document.layers.beatSheet.scenes.map(s => ({ label: s.label, sceneId: s.sceneId })),
      shotSceneIds: [...new Set(document.layers.shotPlan.shots.map(s => s.sceneId))] }
  } catch (error) { report.plan = { error: String(error) } }
  if (process.env.SCENE_APPLY_COPY === '1') {
    globalThis.fetch = async () => { throw new Error('External calls disabled for scene diagnosis') }
    try {
      report.apply = await createV3ProductionJob({ episodeId, dramaId: episode.dramaId, segmentKey: 'S01' })
      report.appliedScenes = (db as any).$client.prepare('SELECT DISTINCT scene_id FROM storyboards WHERE episode_id = ? AND segment_key = ? AND deleted_at IS NULL').all(episodeId, 'S01')
    } catch (error) { report.apply = { error: String(error) } }
  }
  await fs.writeFile(path.join(output, `${process.env.SCENE_EVIDENCE_NAME || 'result'}.json`), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ ...report, directorScenes: undefined }, null, 2))
} finally { (db as any).$client.close() }
