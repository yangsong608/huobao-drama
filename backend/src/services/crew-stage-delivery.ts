import { crewStageInput } from './crew-stage-input.js'
import { crewDigest, currentExtractionDeliveries, readCrewState, writeCrewState } from './crew-stage-state.js'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { assetCategory } from './asset-resolution.js'
import { extractScriptDialogueSegments } from './dialogue-integrity.js'
import { getApprovedDirectorPlan } from './director-plan.js'
import { scriptRewriteInputFingerprint } from './script-adaptation.js'
import { latestApprovedVideoPromptOrNull } from './production-contracts.js'
import { parseScriptSegments } from './script-segments.js'

export function crewStageDelivery(episodeId: number, stage: string) {
  const input = crewStageInput(episodeId)
  const missing: string[] = []
  const linked = (table: typeof schema.episodeCharacters | typeof schema.episodeScenes | typeof schema.episodeProps) => db.select().from(table).where(eq(table.episodeId, episodeId)).all()
  const chars = new Set(linked(schema.episodeCharacters).map(row => 'characterId' in row ? row.characterId : 0))
  const scenes = new Set(linked(schema.episodeScenes).map(row => 'sceneId' in row ? row.sceneId : 0))
  const props = new Set(linked(schema.episodeProps).map(row => 'propId' in row ? row.propId : 0))
  const assets = [...input.characters.filter(row => chars.has(row.id)), ...input.scenes.filter(row => scenes.has(row.id)), ...input.props.filter(row => props.has(row.id))]
  let artifact: unknown
  if (stage === 'rewrite') {
    artifact = input.episode.scriptContent
    if (!String(artifact || '').trim()) missing.push('格式化剧本尚未保存')
    const scriptReview = readCrewState(`crew.script.review.${episodeId}.${scriptRewriteInputFingerprint(episodeId)}`)
    if (scriptReview?.attempts?.at(-1)?.review?.verdict !== 'pass') missing.push('当前剧本独立文本复核待完成')
    const d0 = getApprovedDirectorPlan(episodeId, 'preproduction')
    if (!d0 || !readCrewState(`crew.director.review.${d0.id}`)?.qualityPassed) missing.push('当前导演剧本方案独立文本复核待完成')
  } else if (stage === 'extract') {
    const segmentKeys = parseScriptSegments(input.episode.scriptContent || input.episode.content || '').map(segment => segment.key)
    const extractionDeliveries = currentExtractionDeliveries(
      episodeId,
      ['characters', 'scenes', 'props', 'animals', 'items', 'systems'],
      segmentKeys,
    )
    artifact = extractionDeliveries
    for (const row of extractionDeliveries) {
      if (!row.complete) missing.push(`${row.target}尚有未提取场次：${row.missing.join('、')}`)
      const review = readCrewState(`crew.stage.review.${episodeId}.assets.${row.target}`)
      if (review && !review.textReviewPassed) missing.push(`${row.target}独立复核待完成`)
    }
  } else if (stage === 'voices') {
    const speakers = new Set(extractScriptDialogueSegments(input.episode.scriptContent || '').map(row => row.speaker))
    const required = input.characters.filter(row => chars.has(row.id) && speakers.has(row.name))
    artifact = input.voices
    for (const character of required) if (!input.voices.some(voice => voice.characterId === character.id)) missing.push(`${character.name}尚无音色方案`)
  } else if (stage === 'asset_images') {
    artifact = assets.map(row => ({ id: row.id, imageUrl: row.imageUrl, finalPrompt: row.finalPrompt }))
    for (const row of assets) if (!row.imageUrl && !('type' in row && assetCategory(row.type || '') === 'systems' && /纯声音|无实体/.test(row.description || ''))) missing.push(`${'name' in row ? row.name : row.location}参考图未保存`)
  } else if (['storyboards', 'video_prompts', 'storyboard_audit', 'videos'].includes(stage)) {
    artifact = input.shots
    if (!input.shots.length) missing.push('当前集尚无分镜')
    for (const shot of input.shots) {
      if (stage === 'video_prompts' && !latestApprovedVideoPromptOrNull(shot.id)) missing.push(`分镜#${shot.storyboardNumber}缺少已审定视频提示`)
      if (stage === 'videos' && !shot.videoUrl) missing.push(`分镜#${shot.storyboardNumber}视频未保存`)
      if (stage === 'storyboard_audit') {
        const review = readCrewState(`crew.shot.review.${shot.id}`)
        if (!review?.textReviewPassed) missing.push(`分镜#${shot.storyboardNumber}文本复核待完成`)
      }
    }
  } else if (stage === 'dub') {
    const lines = db.select().from(schema.storyboardLines).where(and(eq(schema.storyboardLines.episodeId, episodeId), isNull(schema.storyboardLines.deletedAt))).all()
    artifact = { lines, takes: input.takes }
    if (input.episode.autoDub && extractScriptDialogueSegments(input.episode.scriptContent || '').length && !lines.length) missing.push('配音台词行尚未保存')
    if (input.episode.autoDub) for (const line of lines) {
      if (!input.takes.some(take => take.lineId === line.id && take.isActive && take.status === 'ready')) missing.push(`台词#${line.id}尚无可用采用Take`)
    }
  }
  return { stage, artifactHash: crewDigest(artifact), completed: !missing.length, missing }
}

export function recordCrewStageDelivery(episodeId: number, stage: string, producer: string, executionError?: string) {
  const receipt = { episodeId, producer, ...crewStageDelivery(episodeId, stage), executionError, at: new Date().toISOString() }
  if (executionError) { receipt.completed = false; receipt.missing.push(executionError) }
  writeCrewState(`crew.delivery.${episodeId}.${stage}`, receipt)
  const key = `crew.dispatch.${episodeId}.${producer}`
  const dispatch = readCrewState(key)
  if (dispatch?.stage === stage) writeCrewState(key, { ...dispatch, status: receipt.completed ? 'delivered' : 'pending', receipt })
  return receipt
}
