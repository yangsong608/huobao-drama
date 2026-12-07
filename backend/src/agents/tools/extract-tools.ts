/**
 * 角色/场景提取 Agent 工具
 * 模块级单例 — episodeId + dramaId 通过 RequestContext 按请求注入
 *
 * 单 Agent 一步流程：
 * 1. 读取剧本内容
 * 2. 读取项目中已存在的角色/场景（用于去重）
 * 3. 提取角色/场景并智能去重后直接保存
 */
import { createTool } from '@mastra/core/tools'
import type { ToolExecutionContext } from '@mastra/core/tools'
import { z } from 'zod'
import { db, getInsertId, schema } from '../../db/index.js'
import { eq, and } from 'drizzle-orm'
import { now } from '../../utils/response.js'
import { logTaskProgress, logTaskSuccess } from '../../utils/task-logger.js'
import { getScriptSegmentKey } from '../context.js'
import { resolveAgentEpisodeScope } from '../episode-scope.js'
import { parseScriptSegments } from '../../services/script-segments.js'
import { writeCharacterModel3d } from '../../services/character-model3d-store.js'
import { enqueueCharacterImageIfMissing } from '../../services/character-asset-generation.js'
import { extendedAssetType } from '../../services/extended-assets.js'
import { recordAssetAmbiguity, resolvedAssetChoice, assetCategory } from '../../services/asset-resolution.js'
import { assetIdentityInput, assetIdentityPatch, extractedIdentityFields, newAssetIdentity, preserveAssetIdentity, stateKey } from '../../services/asset-state.js'
import { crewSourceHash, recordExtractionDelivery } from '../../services/crew-stage-state.js'

// 同一进程内的提取写入串行化：避免并发 Agent 在“读已有 → 插入”之间各自看不到对方而重复建资产。
// 跨进程写入仍依赖数据库与最终一致性检查，此处不伪装成分布式锁。
let assetWriteTail: Promise<void> = Promise.resolve()
function withAssetWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = assetWriteTail.then(fn, fn)
  assetWriteTail = run.then(() => undefined, () => undefined)
  return run
}

function mergeText(input: unknown, current: unknown): string | null {
  const value = typeof input === 'string' && input.trim() ? input : current
  return typeof value === 'string' ? value : null
}

function changedFields(existing: Record<string, any>, next: Record<string, any>): Record<string, any> {
  const patch: Record<string, any> = {}
  for (const [key, value] of Object.entries(next)) {
    if (existing[key] !== value) patch[key] = value
  }
  return patch
}

// ─── 关联辅助 ────────────────────────────────────────────────
async function linkCharToEpisode(episodeId: number, characterId: number) {
  const ts = now()
  const existing = await db.select().from(schema.episodeCharacters)
    .where(and(eq(schema.episodeCharacters.episodeId, episodeId), eq(schema.episodeCharacters.characterId, characterId)))

  if (!existing.length) {
    await db.insert(schema.episodeCharacters).values({ episodeId, characterId, createdAt: ts }).onConflictDoNothing()
  }
}

async function linkSceneToEpisode(episodeId: number, sceneId: number) {
  const ts = now()
  const existing = await db.select().from(schema.episodeScenes)
    .where(and(eq(schema.episodeScenes.episodeId, episodeId), eq(schema.episodeScenes.sceneId, sceneId)))

  if (!existing.length) {
    await db.insert(schema.episodeScenes).values({ episodeId, sceneId, createdAt: ts }).onConflictDoNothing()
  }
}

// ─── 名字归一化（近名去重） ───────────────────────────────────
// 提取时同一角色/道具可能出现不同书写形式（如「林小雨」与「林小雨（主角）」、
// 「林小雨(女主)」、「林小雨 」）。归一化后做精确比较，命中即复用已有，不重复创建。
function normalizeName(name: string): string {
  return (name || '')
    .replace(/[（(][^（()）]*[）)]/g, '') // 去掉成对的中/英文括号内容（角色定位/别名）
    .replace(/[（(].*$/, '')              // 兜底：未闭合括号从首个括号截断
    .replace(/[·•・,，、。.!！?？:：;；\-—_|｜/／\\]/g, '') // 分隔标点：不同集提取的书写差异
    .replace(/[\s　]+/g, '')          // 去空白与全角空格
    .toLowerCase()
    .trim()
}

// 场景地点归一化：去掉间隔标点与括号字符，但保留括号内容
// （「火车站（候车厅）」与「火车站（站台）」仍不同，但「海边·码头」与「海边码头」相同）
function normalizeLocation(loc: string): string {
  return (loc || '')
    .replace(/[·•・,，、。.!！?？:：;；\-—_|｜/／\\]/g, '')
    .replace(/[（(）)【】\[\]]/g, '')
    .replace(/[\s　]+/g, '')
    .toLowerCase()
    .trim()
}

// 时段归并到视觉等价的标准桶：不同集提取「夜/夜晚/夜间」应命中同一场景
//（场景 = 地点 × 大时段，昼/夜视觉不同必须分开，桶内措辞差异归并）
function normalizeTimeOfDay(time: string): string {
  const t = (time || '').replace(/[\s　]/g, '')
  if (!t) return ''
  if (/黄昏|傍晚|日落|夕阳|擦黑/.test(t)) return '黄昏'
  if (/夜|晚|深夜|午夜|凌晨|黎明前/.test(t)) return '夜'
  if (/晨|清晨|早上|早晨|拂晓|黎明/.test(t)) return '晨'
  if (/昼|白天|白日|日间|午后|下午|中午|正午|晌午|日/.test(t)) return '昼'
  return t.toLowerCase()
}

type ToolContext = ToolExecutionContext | undefined
const extractionSources = new WeakMap<object, { content: string; script: string; segmentKeys: string[] }>()

function assertExtractionSource(context: ToolContext, episodeId: number) {
  const rc = context?.requestContext
  const frozen = rc && extractionSources.get(rc)
  if (!frozen) throw new Error('请先读取本次提取的剧本，不能保存无来源结果')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!episode || episode.deletedAt || frozen.content !== (episode.content || '') || frozen.script !== (episode.scriptContent || '')) throw new Error('提取期间原文或剧本已变化，旧结果未写入，请重新发起提取')
}

function recordDelivery(context: ToolContext, episodeId: number, fallbackTarget: string, result: unknown) {
  assertExtractionSource(context, episodeId)
  const rc = context?.requestContext
  const target = String(context?.requestContext?.get('extractionTarget') || fallbackTarget)
  if (fallbackTarget === 'props' ? !['props', 'animals', 'items', 'systems'].includes(target) : target !== fallbackTarget) return
  const segmentKey = getScriptSegmentKey(rc) || ''
  const coveredSegmentKeys = segmentKey
    ? [segmentKey]
    : (rc ? extractionSources.get(rc)?.segmentKeys : undefined) || ['all']
  const deliveryResult = result && typeof result === 'object' && !Array.isArray(result)
    ? { ...(result as Record<string, unknown>), coveredSegmentKeys }
    : { value: result, coveredSegmentKeys }
  recordExtractionDelivery(episodeId, target, segmentKey, crewSourceHash(episodeId), deliveryResult)
}

function requireIds(context: ToolContext): { episodeId: number; dramaId: number } | { error: string } {
  return resolveAgentEpisodeScope(context?.requestContext)
}

// 1. 读取剧本内容
const readScriptForExtraction = createTool({
  id: 'read_script_for_extraction',
  description: 'Read the formatted screenplay for character/scene extraction.',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const ep = db.select().from(schema.episodes)
      .where(eq(schema.episodes.id, episodeId)).get()
    if (!ep) return { error: 'Episode not found' }
    const rc = context?.requestContext
    if (!rc) return { error: '缺少请求上下文' }
    const frozen = extractionSources.get(rc) || {
      content: ep.content || '',
      script: ep.scriptContent || '',
      segmentKeys: [] as string[],
    }
    const content = frozen.script || frozen.content
    if (!content) return { error: 'Episode has no script content' }
    const segmentKey = getScriptSegmentKey(context?.requestContext)
    if (segmentKey) {
      const segment = parseScriptSegments(content).find(item => item.key === segmentKey)
      if (!segment) return { error: `剧本中不存在 ${segmentKey} 段` }
      extractionSources.set(rc, { ...frozen, segmentKeys: [segmentKey] })
      logTaskSuccess('ExtractTool', 'read-script', {
        episodeId,
        dramaId,
        segmentKey,
        scriptLength: segment.text.length,
      })
      return { script: segment.text, segment_key: segmentKey }
    }
    const segmentKeys = parseScriptSegments(content).map(segment => segment.key)
    extractionSources.set(rc, { ...frozen, segmentKeys: segmentKeys.length ? segmentKeys : ['all'] })
    logTaskSuccess('ExtractTool', 'read-script', { episodeId, dramaId, scriptLength: content.length })
    return { script: content }
  },
})

// 2. 读取项目中已存在的角色（用于去重判断）
const readExistingCharacters = createTool({
  id: 'read_existing_characters',
  description: 'Read all characters already existing in this drama project (for deduplication).',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const links = await db.select().from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId))
    const linkedIds = new Set(links.map(link => link.characterId))
    const chars = (await db.select().from(schema.characters)
      .where(eq(schema.characters.dramaId, dramaId)))
      .filter(c => !c.deletedAt)
    const visibleChars = chars.map(c => ({
      id: c.id,
      name: c.name,
      role: c.role || '',
      appearance: c.appearance || '',
      styling: c.styling || '',
      canonicalName: c.canonicalName || c.name, identityKey: c.identityKey, assetState: c.assetState,
      normalized_name: normalizeName(c.name), // 用于判断近名复用：括号定位/别名视为同名
    }))
    const payload = {
      count: visibleChars.length,
      characters: visibleChars,
      current_episode_characters: visibleChars.filter(c => linkedIds.has(c.id)),
    }
    logTaskSuccess('ExtractTool', 'read-characters', {
      episodeId,
      dramaId,
      projectCharacters: payload.count,
      episodeCharacters: payload.current_episode_characters.length,
    })
    return payload
  },
})

// 3. 读取项目中已存在的场景（用于去重判断）
const readExistingScenes = createTool({
  id: 'read_existing_scenes',
  description: 'Read all scenes already existing in this drama project (for deduplication).',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const links = await db.select().from(schema.episodeScenes)
      .where(eq(schema.episodeScenes.episodeId, episodeId))
    const linkedIds = new Set(links.map(link => link.sceneId))
    const scenes = (await db.select().from(schema.scenes)
      .where(eq(schema.scenes.dramaId, dramaId)))
      .filter(s => !s.deletedAt)
    const visibleScenes = scenes.map(s => ({
      id: s.id,
      location: s.location,
      time: s.time || '',
      prompt: s.prompt || '',
      lighting: s.lighting || '',
      canonicalName: s.canonicalName || s.location, identityKey: s.identityKey, assetState: s.assetState,
      normalized_location: normalizeLocation(s.location), // 用于判断近名复用（去标点/空白）
      normalized_time: normalizeTimeOfDay(s.time || ''),  // 时段标准桶（夜/昼/晨/黄昏）
    }))
    const payload = {
      count: visibleScenes.length,
      scenes: visibleScenes,
      current_episode_scenes: visibleScenes.filter(s => linkedIds.has(s.id)),
    }
    logTaskSuccess('ExtractTool', 'read-scenes', {
      episodeId,
      dramaId,
      projectScenes: payload.count,
      episodeScenes: payload.current_episode_scenes.length,
    })
    return payload
  },
})

// 4. 智能保存角色（按名字去重，与现有数据合并）
const saveDedupCharacters = createTool({
  id: 'save_dedup_characters',
  description: 'Save extracted characters with deduplication. Existing characters (same name) are merged/updated; new ones are created. All are linked to the current episode.',
  inputSchema: z.object({
    characters: z.array(z.object({
      name: z.string(),
      role: z.string().optional(),
      description: z.string().optional(),
      appearance: z.string().optional(),
      styling: z.string().optional(),
      ...extractedIdentityFields,
    })),
    generate_assets: z.boolean().optional(),
  }),
  execute: async ({ characters, generate_assets }, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const ts = now()
    const results = { created: 0, merged: 0, ambiguous: 0 }
    const savedIds: number[] = []
    logTaskProgress('ExtractTool', 'save-characters-begin', {
      episodeId,
      dramaId,
      names: characters.map(char => char.name).join(','),
    })

    await withAssetWriteLock(async () => { db.transaction(tx => {
      assertExtractionSource(context, episodeId)
      for (const raw of characters) {
        const char = assetIdentityInput(raw, 'characters')
        const identity = assetIdentityPatch(char, 'characters')
        char.name = identity.canonicalName || char.name
        const charsInProject = tx.select().from(schema.characters)
          .where(eq(schema.characters.dramaId, dramaId)).all()
          .filter(c => !c.deletedAt)
        const normName = normalizeName(char.name)
        const matches = charsInProject.filter(c => (char.identityKey && c.identityKey === char.identityKey) || c.name === char.name || (normName && normalizeName(c.canonicalName || c.name) === normName))
        const choice = resolvedAssetChoice(episodeId, 'characters', char)
        if (choice?.command === 'dismiss') continue
        if (choice?.command === 'pending') { recordAssetAmbiguity(episodeId, 'characters', char, matches.map(row => row.id)); results.ambiguous++; continue }
        if (!choice && matches.length) { recordAssetAmbiguity(episodeId, 'characters', char, matches.map(row => row.id)); results.ambiguous++; continue }
        const exact = charsInProject.find(c => c.name === char.name)
        const existing = choice?.assetId ? charsInProject.find(c => c.id === choice.assetId) : exact || matches[0]
        const matchedViaNorm = !!existing && existing !== exact

        if (existing) {
          // 归一化命中：括号定位/别名等近名视作同一角色复用，避免重复创建
          if (matchedViaNorm) logTaskProgress('ExtractTool', 'save-characters-reuse', { episodeId, dramaId, extracted: char.name, reused: existing.name })
          // 只写真正变化的字段；重复提取不刷新 updatedAt，避免下游资产版本无谓失效。
          const patch = changedFields(existing, {
            ...preserveAssetIdentity(existing, char, 'characters'), identityKey: existing.identityKey || newAssetIdentity(dramaId, 'characters', existing),
            role: mergeText(existing.role, char.role),
            description: mergeText(existing.description, char.description) ?? existing.description,
            appearance: mergeText(existing.appearance, char.appearance) ?? existing.appearance,
            styling: mergeText(existing.styling, char.styling || char.description) ?? existing.styling,
          })
          if (Object.keys(patch).length) {
            tx.update(schema.characters).set({ ...patch, updatedAt: ts }).where(eq(schema.characters.id, existing.id)).run()
          }
          tx.insert(schema.episodeCharacters).values({ episodeId, characterId: existing.id, createdAt: ts }).onConflictDoNothing().run()
          savedIds.push(existing.id)
          results.merged++
        } else {
          // 新增角色
          const res = tx.insert(schema.characters).values({
            name: char.name,
            ...identity, identityKey: newAssetIdentity(dramaId, 'characters', char),
            role: char.role || '',
            description: char.description || '',
            appearance: char.appearance || '',
            styling: char.styling || char.description || '',
            dramaId,
            createdAt: ts,
            updatedAt: ts,
          }).run()
          const charId = Number(res.lastInsertRowid)
          tx.insert(schema.episodeCharacters).values({ episodeId, characterId: charId, createdAt: ts }).onConflictDoNothing().run()
          savedIds.push(charId)
          results.created++
        }
      }
    }, { behavior: 'immediate' }) })

    const assets = { models3d: 0, imagesStarted: 0, imagesSkipped: 0, errors: [] as string[] }
    if (generate_assets !== false) {
      await Promise.all(savedIds.map(async (characterId) => {
        const [row] = await db.select().from(schema.characters).where(eq(schema.characters.id, characterId))
        if (!row) return
        try {
          // 角色信息可能被合并更新，3D 白模随之重建，保证发型/服装颜色与最新妆造一致。
          await writeCharacterModel3d(row)
          assets.models3d++
        } catch (error) {
          assets.errors.push(`${row.name}: 3D 模型生成失败（${error instanceof Error ? error.message : '未知错误'}）`)
        }
        try {
          const image = await enqueueCharacterImageIfMissing(row, episodeId)
          if (image.started) assets.imagesStarted++
          else assets.imagesSkipped++
        } catch (error) {
          assets.errors.push(`${row.name}: 角色图生成未启动（${error instanceof Error ? error.message : '未知错误'}）`)
        }
      }))
    }

    const payload = {
      message: `角色保存完成：新增 ${results.created}，合并更新 ${results.merged}；3D 模型 ${assets.models3d}，图片排队 ${assets.imagesStarted}`,
      ...results,
      assets,
    }
    logTaskSuccess('ExtractTool', 'save-characters-complete', { episodeId, ...results, ...assets })
    recordDelivery(context, episodeId, 'characters', results)
    return payload
  },
})

// 5. 智能保存场景（按地点+时间段去重，与现有数据合并）
const saveDedupScenes = createTool({
  id: 'save_dedup_scenes',
  description: 'Save extracted scenes with deduplication. Existing scenes (same location+time) are reused; new ones are created. All are linked to the current episode.',
  inputSchema: z.object({
    scenes: z.array(z.object({
      location: z.string(),
      time: z.string().optional(),
      prompt: z.string().optional(),
      description: z.string().optional(),
      lighting: z.string().optional(),
      ...extractedIdentityFields,
    })),
  }),
  execute: async ({ scenes }, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const ts = now()
    const results = { created: 0, reused: 0, ambiguous: 0 }
    logTaskProgress('ExtractTool', 'save-scenes-begin', {
      episodeId,
      dramaId,
      scenes: scenes.map(scene => `${scene.location}@${scene.time || ''}`).join(','),
    })

    await withAssetWriteLock(async () => { db.transaction(tx => {
      assertExtractionSource(context, episodeId)
      for (const raw of scenes) {
        const scene = assetIdentityInput(raw, 'scenes')
        const identity = assetIdentityPatch(scene, 'scenes')
        scene.location = identity.canonicalName || scene.location
        // 归一化匹配：地点去标点/空白，时段归并标准桶；措辞差异（夜/夜晚、海边·码头/海边码头）复用同一场景
        const scenesInProject = tx.select().from(schema.scenes)
          .where(eq(schema.scenes.dramaId, dramaId)).all()
          .filter(s => !s.deletedAt)
        const normLocation = normalizeLocation(scene.location)
        const normTime = normalizeTimeOfDay(scene.time || '')
        const matches = scenesInProject.filter(s => (scene.identityKey && s.identityKey === scene.identityKey) || (normalizeLocation(s.canonicalName || s.location) === normLocation && normalizeTimeOfDay(s.time || '') === normTime))
        const choice = resolvedAssetChoice(episodeId, 'scenes', scene)
        if (choice?.command === 'dismiss') continue
        if (choice?.command === 'pending') { recordAssetAmbiguity(episodeId, 'scenes', scene, matches.map(row => row.id)); results.ambiguous++; continue }
        if (!choice && matches.length) { recordAssetAmbiguity(episodeId, 'scenes', scene, matches.map(row => row.id)); results.ambiguous++; continue }
        const existing = choice?.assetId ? scenesInProject.find(s => s.id === choice.assetId) : matches[0]

        if (existing) {
          // 已存在完全匹配的场景：只补真正缺失/变化的描述与光影，重复提取不刷新 updatedAt。
          const patch = changedFields(existing, {
            ...preserveAssetIdentity(existing, scene, 'scenes'), identityKey: existing.identityKey || newAssetIdentity(dramaId, 'scenes', existing),
            prompt: mergeText(existing.prompt, scene.prompt || scene.description),
            lighting: mergeText(existing.lighting, scene.lighting) ?? existing.lighting,
          })
          if (Object.keys(patch).length) {
            tx.update(schema.scenes).set({ ...patch, updatedAt: ts }).where(eq(schema.scenes.id, existing.id)).run()
          }
          tx.insert(schema.episodeScenes).values({ episodeId, sceneId: existing.id, createdAt: ts }).onConflictDoNothing().run()
          results.reused++
        } else {
          const res = tx.insert(schema.scenes).values({
            dramaId,
            location: scene.location,
            ...identity, identityKey: newAssetIdentity(dramaId, 'scenes', scene),
            time: scene.time || '',
            prompt: scene.prompt || scene.description || scene.location,
            lighting: scene.lighting || '',
            createdAt: ts,
            updatedAt: ts,
          }).run()
          const sceneId = Number(res.lastInsertRowid)
          tx.insert(schema.episodeScenes).values({ episodeId, sceneId, createdAt: ts }).onConflictDoNothing().run()
          results.created++
        }
      }
    }, { behavior: 'immediate' }) })

    const payload = {
      message: `场景保存完成：新增 ${results.created}，复用已有 ${results.reused}`,
      ...results,
    }
    logTaskSuccess('ExtractTool', 'save-scenes-complete', { episodeId, ...results })
    recordDelivery(context, episodeId, 'scenes', results)
    return payload
  },
})

// 6. 读取项目中已存在的道具（用于去重判断）
const readExistingProps = createTool({
  id: 'read_existing_props',
  description: 'Read all props already existing in this drama project (for deduplication).',
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const links = await db.select().from(schema.episodeProps)
      .where(eq(schema.episodeProps.episodeId, episodeId))
    const linkedIds = new Set(links.map(link => link.propId))
    const props = (await db.select().from(schema.props)
      .where(eq(schema.props.dramaId, dramaId)))
      .filter(p => !p.deletedAt)
    const visibleProps = props.map(p => ({
      id: p.id,
      name: p.name,
      type: p.type || '',
      description: p.description || '',
      canonicalName: p.canonicalName || p.name, identityKey: p.identityKey, assetState: p.assetState,
      normalized_name: normalizeName(p.name), // 用于判断近名复用：括号定位/别名视为同名
    }))
    const payload = {
      count: visibleProps.length,
      props: visibleProps,
      current_episode_props: visibleProps.filter(p => linkedIds.has(p.id)),
    }
    logTaskSuccess('ExtractTool', 'read-props', {
      episodeId,
      dramaId,
      projectProps: payload.count,
      episodeProps: payload.current_episode_props.length,
    })
    return payload
  },
})

// 7. 智能保存道具（按名字去重，与现有数据合并）
const saveDedupProps = createTool({
  id: 'save_dedup_props',
  description: 'Save extracted props with deduplication. Existing props (same name) are merged/updated; new ones are created. All are linked to the current episode.',
  inputSchema: z.object({
    props: z.array(z.object({
      name: z.string(),
      type: z.string().optional(),
      description: z.string().optional(),
      ...extractedIdentityFields,
    })),
  }),
  execute: async ({ props }, context) => {
    const ids = requireIds(context)
    if ('error' in ids) return ids
    const { episodeId, dramaId } = ids
    const ts = now()
    const results = { created: 0, merged: 0, ambiguous: 0 }
    const ambiguousNames: string[] = []
    logTaskProgress('ExtractTool', 'save-props-begin', {
      episodeId,
      dramaId,
      names: props.map(prop => prop.name).join(','),
    })

    await withAssetWriteLock(async () => {
      for (const raw of props) {
        const targetKind = assetCategory(extendedAssetType(String(context?.requestContext?.get('extractionTarget' as never) || ''), raw.type || ''))
        const prop = assetIdentityInput(raw, targetKind)
        const identity = assetIdentityPatch(prop, targetKind)
        prop.name = identity.canonicalName || prop.name
        const target = String(context?.requestContext?.get('extractionTarget' as never) || '')
        prop.type = extendedAssetType(target, prop.type || '')
        // 读-判-写放在同一事务内；并发进程仍以单进程写锁 + 事务兜底，不伪装分布式锁。
        db.transaction((tx) => {
          assertExtractionSource(context, episodeId)
          const propsInProject = tx.select().from(schema.props)
            .where(eq(schema.props.dramaId, dramaId))
            .all()
            .filter(p => !p.deletedAt && assetCategory(p.type || '') === assetCategory(prop.type || ''))
          const category = assetCategory(prop.type || '')
          const choice = resolvedAssetChoice(episodeId, category, prop)
          if (choice?.command === 'dismiss') return
          const normName = normalizeName(prop.name)
          const exactMatches = propsInProject.filter(p => (prop.identityKey && p.identityKey === prop.identityKey) || p.name === prop.name)
          const normMatches = normName
            ? propsInProject.filter(p => p.name && normalizeName(p.name) === normName)
            : []
          if (choice?.command === 'pending') {
            results.ambiguous++; ambiguousNames.push(prop.name)
            recordAssetAmbiguity(episodeId, category, prop, [...exactMatches, ...normMatches].map(row => row.id))
            return
          }
          if (!choice && exactMatches.length) {
            results.ambiguous++
            ambiguousNames.push(prop.name)
            recordAssetAmbiguity(episodeId, category, prop, exactMatches.map(row => row.id))
            return
          }
          // 归一化后仍命中多个既有身份：无法证明是同一资产，禁止静默合并到第一个。
          if (!choice && !exactMatches.length && normMatches.length) {
            results.ambiguous++
            ambiguousNames.push(prop.name)
            recordAssetAmbiguity(episodeId, category, prop, normMatches.map(row => row.id))
            return
          }
          const existing = choice?.assetId ? propsInProject.find(row => row.id === choice.assetId) : exactMatches[0] || normMatches[0]

          if (existing) {
            // 归一化命中：括号定位/别名等近名视作同一道具复用
            if (existing !== exactMatches[0]) logTaskProgress('ExtractTool', 'save-props-reuse', { episodeId, dramaId, extracted: prop.name, reused: existing.name })
            // 已存在：保留 ID 与已有扩展类别；只有描述真的变化才让最终提示词失效。
            const nextDescription = mergeText(existing.description, prop.description)
            const descriptionChanged = nextDescription !== existing.description
            const patch = changedFields(existing, {
              ...preserveAssetIdentity(existing, prop, category), identityKey: existing.identityKey || newAssetIdentity(dramaId, category, existing),
              type: /^(动物|物品|系统)(\/|$)/.test(existing.type || '') ? existing.type : mergeText(prop.type, existing.type),
              description: nextDescription,
              finalPrompt: descriptionChanged ? null : existing.finalPrompt ?? null,
            })
            if (Object.keys(patch).length) {
              tx.update(schema.props).set({ ...patch, updatedAt: ts }).where(eq(schema.props.id, existing.id)).run()
            }
            tx.insert(schema.episodeProps).values({ episodeId, propId: existing.id, createdAt: ts }).onConflictDoNothing().run()
            results.merged++
          } else {
            const res = tx.insert(schema.props).values({
              name: prop.name,
              ...identity, identityKey: newAssetIdentity(dramaId, category, prop),
              type: prop.type || '',
              description: prop.description || '',
              dramaId,
              createdAt: ts,
              updatedAt: ts,
            }).run()
            const propId = getInsertId(res)
            tx.insert(schema.episodeProps).values({ episodeId, propId, createdAt: ts }).onConflictDoNothing().run()
            results.created++
          }
        }, { behavior: 'immediate' })
      }
    })

    const payload = {
      message: `道具保存完成：新增 ${results.created}，合并更新 ${results.merged}`
        + (results.ambiguous ? `，未合并歧义 ${results.ambiguous}（${ambiguousNames.join('、')}）` : ''),
      ...results,
      ...(ambiguousNames.length ? { ambiguous_names: ambiguousNames } : {}),
    }
    logTaskSuccess('ExtractTool', 'save-props-complete', { episodeId, ...results })
    recordDelivery(context, episodeId, 'props', results)
    return payload
  },
})

export const extractTools = {
  readScriptForExtraction,
  readExistingCharacters,
  readExistingScenes,
  readExistingProps,
  saveDedupCharacters,
  saveDedupScenes,
  saveDedupProps,
}
