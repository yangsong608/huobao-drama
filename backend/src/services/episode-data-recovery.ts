import { createHash } from 'node:crypto'
import { and, eq, isNull, like } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { parseScriptSegments } from './script-segments.js'
import { buildEpisodeSegmentShotMap, backfillSegmentKeysFromScript } from './storyboard-segment-map.js'
import { assetCategory, bindShotAssetIdentity } from './asset-resolution.js'
import fs from 'node:fs'
import { getAbsolutePath } from '../utils/storage.js'

function mediaState(value: string | null) {
  if (!value) return 'absent'
  if (/^https?:\/\//i.test(value)) return 'remote_unchecked'
  if (!value.replace(/^\//, '').startsWith('static/') || value.replace(/\\/g, '/').split('/').includes('..')) return 'legacy_unknown'
  try { return fs.statSync(getAbsolutePath(value.replace(/^\//, ''))).isFile() ? 'local_present' : 'missing' }
  catch { return 'missing' }
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function episodeRecoveryState(episodeId: number) {
  return db.transaction(() => {
    const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
    if (!episode || episode.deletedAt) throw new Error('剧集不存在')
    const script = episode.scriptContent || ''
    const map = buildEpisodeSegmentShotMap(episodeId, script)
    const shots = db.select().from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId), isNull(schema.storyboards.deletedAt))).all()
    const lines = db.select().from(schema.storyboardLines).where(and(eq(schema.storyboardLines.episodeId, episodeId), isNull(schema.storyboardLines.deletedAt))).all()
    const rows = shots.map(shot => ({ id: shot.id, number: shot.storyboardNumber, title: shot.title, segmentKey: shot.segmentKey,
      inferred: map.byStoryboardId.get(shot.id)?.segment_key || null, source: map.byStoryboardId.get(shot.id)?.segment_source || null,
      protectedLines: lines.filter(line => line.storyboardId === shot.id && (line.locked || line.voiceLocked || line.source === 'manual')).map(line => line.id),
      sceneId: shot.sceneId,
      characterIds: db.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, shot.id)).all().map(link => link.characterId),
      propIds: db.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, shot.id)).all().map(link => link.propId),
      media: Object.entries({ firstFrame: shot.firstFrameImage, lastFrame: shot.lastFrameImage, video: shot.videoUrl, composedVideo: shot.composedVideoUrl, subtitle: shot.subtitleUrl }).map(([kind, value]) => ({ kind, state: mediaState(value) })),
      historicalSource: (() => { const record = db.select().from(schema.appSettings).where(eq(schema.appSettings.key, `episode.history-source.${episodeId}.${shot.id}`)).get(); return record ? JSON.parse(record.value) : null })(),
      token: digest({ shot, lines: lines.filter(line => line.storyboardId === shot.id) }) }))
    const archives = db.select().from(schema.appSettings).where(like(schema.appSettings.key, `episode.recovery.${episodeId}.%`)).all()
      .map(row => { const value = JSON.parse(row.value); return { key: row.key, storyboardId: value.shot?.id, note: value.input?.note, at: value.at } })
    const assets = {
      characters: db.select().from(schema.characters).where(eq(schema.characters.dramaId, episode.dramaId)).all().filter(row => !row.deletedAt).map(row => ({ id: row.id, name: row.name })),
      scenes: db.select().from(schema.scenes).where(eq(schema.scenes.dramaId, episode.dramaId)).all().filter(row => !row.deletedAt).map(row => ({ id: row.id, name: `${row.location} ${row.time || ''}` })),
      props: db.select().from(schema.props).where(eq(schema.props.dramaId, episode.dramaId)).all().filter(row => !row.deletedAt).map(row => ({ id: row.id, name: `${row.name} ${row.type || ''}` })),
    }
    return { episodeId, assets, segments: parseScriptSegments(script).map(row => ({ key: row.key, header: row.header })), rows, archives,
      classification: {
        proven: rows.filter(row => row.segmentKey || ['excerpt', 'persisted'].includes(row.source || '')).map(row => row.id),
        ambiguous: rows.filter(row => !row.segmentKey && row.source === 'inferred').map(row => row.id),
        missingSource: rows.filter(row => !row.segmentKey && !row.source).map(row => row.id),
        orphanLines: lines.filter(line => !shots.some(shot => shot.id === line.storyboardId)).map(line => line.id),
        missingMedia: rows.flatMap(row => row.media.filter(media => media.state === 'missing').map(media => ({ storyboardId: row.id, kind: media.kind }))),
        unknownMedia: rows.flatMap(row => row.media.filter(media => ['remote_unchecked', 'legacy_unknown'].includes(media.state)).map(media => ({ storyboardId: row.id, kind: media.kind, state: media.state }))),
      },
      token: digest({ episode, shots, lines, bindings: rows.map(row => [row.id, row.characterIds, row.propIds]) }), migratable: rows.filter(row => !row.segmentKey && ['excerpt', 'persisted'].includes(row.source || '')).length,
      ambiguous: rows.filter(row => !row.segmentKey && !['excerpt', 'persisted'].includes(row.source || '')).length }
  })
}
export function applyEpisodeRecovery(episodeId: number, raw: unknown) {
  const input = z.discriminatedUnion('command', [
    z.object({ command: z.literal('migrate'), token: z.string() }).strict(),
    z.object({ command: z.literal('restore'), token: z.string(), archiveKey: z.string(), note: z.string().trim().min(5).max(2000) }).strict(),
    z.object({ command: z.literal('mark-history'), token: z.string(), storyboardId: z.number().int().positive(), note: z.string().trim().min(5).max(2000) }).strict(),
    z.object({ command: z.literal('bind'), token: z.string(), storyboardId: z.number().int().positive(), segmentKey: z.string().min(1), note: z.string().trim().min(5).max(2000) }).strict(),
    z.object({ command: z.literal('rebind-asset'), token: z.string(), storyboardId: z.number().int().positive(), kind: z.enum(['characters', 'scenes', 'props']), fromId: z.number().int().positive().nullable(), toId: z.number().int().positive(), note: z.string().trim().min(5).max(2000) }).strict(),
    z.object({ command: z.literal('release'), token: z.string(), storyboardId: z.number().int().positive(), note: z.string().trim().min(5).max(2000),
      releaseLines: z.boolean() }).strict(),
  ]).parse(raw)
  return db.transaction(tx => {
    const state = episodeRecoveryState(episodeId)
    if (state.token !== input.token) throw new Error('输入或人工内容已变化，请刷新；尚未处理的内容保留')
    const episode = tx.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()!
    if (input.command === 'migrate') {
      const ts = new Date().toISOString()
      for (const row of state.rows.filter(row => !row.segmentKey && ['excerpt', 'persisted'].includes(row.source || ''))) {
        const shot = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, row.id)).get()
        const lines = tx.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.storyboardId, row.id)).all()
        tx.insert(schema.appSettings).values({ key: `episode.recovery.${episodeId}.${row.id}.${digest({ token: state.token, command: 'migrate' })}`,
          value: JSON.stringify({ input: { ...input, note: '唯一来源归属回填前归档' }, shot, lines, at: ts }), updatedAt: ts }).onConflictDoNothing().run()
      }
      return { ...backfillSegmentKeysFromScript(episodeId, episode.scriptContent || ''), state: episodeRecoveryState(episodeId) }
    }
    if (input.command === 'restore') {
      if (!input.archiveKey.startsWith(`episode.recovery.${episodeId}.`)) throw new Error('归档不属于本集')
      const record = tx.select().from(schema.appSettings).where(eq(schema.appSettings.key, input.archiveKey)).get()
      if (!record) throw new Error('归档不存在')
      const archived = JSON.parse(record.value)
      const current = state.rows.find(row => row.id === archived.shot?.id)
      if (!current) throw new Error('归档镜头已不在当前集，不能覆盖替代镜头')
      const ts = new Date().toISOString()
      tx.insert(schema.appSettings).values({ key: `episode.recovery.restore.${episodeId}.${Date.now()}`,
        value: JSON.stringify({ input, current: tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, current.id)).get(), at: ts }), updatedAt: ts }).run()
      tx.update(schema.storyboards).set({ segmentKey: archived.shot.segmentKey, updatedAt: ts }).where(eq(schema.storyboards.id, current.id)).run()
      tx.update(schema.storyboardSkeletons).set({ segmentKey: archived.shot.segmentKey }).where(and(eq(schema.storyboardSkeletons.episodeId, episodeId), eq(schema.storyboardSkeletons.storyboardId, current.id))).run()
      if (archived.input?.command === 'rebind-asset') {
        const currentBindings = tx.select().from(schema.appSettings).where(like(schema.appSettings.key, `asset.binding.${episodeId}.unit.%`)).all()
          .filter(binding => JSON.parse(binding.value).planUnitId === archived.shot.planUnitId)
        for (const binding of currentBindings) tx.delete(schema.appSettings).where(eq(schema.appSettings.key, binding.key)).run()
        for (const binding of archived.identityBindings || []) tx.insert(schema.appSettings).values(binding).run()
        if (archived.input.kind === 'scenes') {
          const asset = archived.shot.sceneId ? tx.select().from(schema.scenes).where(eq(schema.scenes.id, archived.shot.sceneId)).get() : null
          if (archived.shot.sceneId && (!asset || asset.deletedAt || asset.dramaId !== episode.dramaId)) throw new Error('归档场景已删除或归属变化，无法恢复')
          tx.update(schema.storyboards).set({ sceneId: archived.shot.sceneId }).where(eq(schema.storyboards.id, current.id)).run()
          tx.update(schema.storyboardSkeletons).set({ sceneId: archived.shot.sceneId }).where(and(eq(schema.storyboardSkeletons.episodeId, episodeId), eq(schema.storyboardSkeletons.storyboardId, current.id))).run()
        } else if (archived.input.kind === 'characters') {
          for (const link of archived.links || []) {
            const asset = tx.select().from(schema.characters).where(eq(schema.characters.id, link.characterId)).get()
            if (!asset || asset.deletedAt || asset.dramaId !== episode.dramaId) throw new Error('归档角色已删除或归属变化，无法恢复')
          }
          tx.delete(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, current.id)).run()
          for (const link of archived.links || []) tx.insert(schema.storyboardCharacters).values({ storyboardId: current.id, characterId: link.characterId }).run()
          for (const line of archived.lines || []) {
            const live = tx.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.id, line.id)).get()
            if (live && !live.deletedAt && live.episodeId === episodeId && live.storyboardId === current.id) tx.update(schema.storyboardLines).set({ characterId: line.characterId, updatedAt: ts }).where(eq(schema.storyboardLines.id, line.id)).run()
          }
        } else {
          for (const link of archived.links || []) {
            const asset = tx.select().from(schema.props).where(eq(schema.props.id, link.propId)).get()
            if (!asset || asset.deletedAt || asset.dramaId !== episode.dramaId) throw new Error('归档资产已删除或归属变化，无法恢复')
          }
          tx.delete(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, current.id)).run()
          for (const link of archived.links || []) tx.insert(schema.storyboardProps).values({ storyboardId: current.id, propId: link.propId }).run()
        }
        tx.update(schema.storyboardSkeletons).set({
          characterIds: JSON.stringify(tx.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, current.id)).all().map(link => link.characterId)),
          propIds: JSON.stringify(tx.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, current.id)).all().map(link => link.propId)),
        }).where(and(eq(schema.storyboardSkeletons.episodeId, episodeId), eq(schema.storyboardSkeletons.storyboardId, current.id))).run()
      }
      for (const line of archived.lines || []) {
        const live = tx.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.id, line.id)).get()
        if (live?.episodeId === episodeId && live.storyboardId === current.id && !live.deletedAt) tx.update(schema.storyboardLines)
          .set({ locked: line.locked, voiceLocked: line.voiceLocked, source: line.source, updatedAt: ts }).where(eq(schema.storyboardLines.id, line.id)).run()
      }
      return { state: episodeRecoveryState(episodeId) }
    }
    const row = state.rows.find(item => item.id === input.storyboardId)
    if (!row) throw new Error('分镜不属于本集')
    const shot = tx.select().from(schema.storyboards).where(eq(schema.storyboards.id, row.id)).get()!
    const ts = new Date().toISOString()
    const lines = tx.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.storyboardId, row.id)).all()
    const key = `episode.recovery.${episodeId}.${row.id}.${digest({ token: state.token, input })}`
    tx.insert(schema.appSettings).values({ key, value: JSON.stringify({ input, shot, lines, at: ts }), updatedAt: ts }).run()
    if (input.command === 'mark-history') {
      const historyKey = `episode.history-source.${episodeId}.${row.id}`
      tx.insert(schema.appSettings).values({ key: historyKey, value: JSON.stringify({ origin: 'historical_import_unknown', storyboardId: row.id, note: input.note, at: ts }), updatedAt: ts })
        .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: JSON.stringify({ origin: 'historical_import_unknown', storyboardId: row.id, note: input.note, at: ts }), updatedAt: ts } }).run()
    } else if (input.command === 'bind') {
      if (!state.segments.some(segment => segment.key === input.segmentKey)) throw new Error('目标段不属于当前剧本')
      tx.update(schema.storyboards).set({ segmentKey: input.segmentKey, updatedAt: ts }).where(eq(schema.storyboards.id, row.id)).run()
      tx.update(schema.storyboardSkeletons).set({ segmentKey: input.segmentKey }).where(and(eq(schema.storyboardSkeletons.episodeId, episodeId), eq(schema.storyboardSkeletons.storyboardId, row.id))).run()
    } else if (input.command === 'rebind-asset') {
      if (!state.assets[input.kind].some(asset => asset.id === input.toId)) throw new Error('目标资产不属于本项目或已删除')
      const links = input.kind === 'characters'
        ? tx.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, row.id)).all()
        : input.kind === 'props' ? tx.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id)).all() : []
      const identityBindings = tx.select().from(schema.appSettings).where(like(schema.appSettings.key, `asset.binding.${episodeId}.unit.%`)).all()
        .filter(binding => JSON.parse(binding.value).planUnitId === shot.planUnitId)
      tx.update(schema.appSettings).set({ value: JSON.stringify({ input, shot, lines, links, identityBindings, at: ts }), updatedAt: ts }).where(eq(schema.appSettings.key, key)).run()
      if (input.kind === 'scenes') {
        if ((shot.sceneId ?? null) !== input.fromId) throw new Error('原场景关联已变化')
        tx.update(schema.storyboards).set({ sceneId: input.toId, updatedAt: ts }).where(eq(schema.storyboards.id, row.id)).run()
        tx.update(schema.storyboardSkeletons).set({ sceneId: input.toId }).where(and(eq(schema.storyboardSkeletons.episodeId, episodeId), eq(schema.storyboardSkeletons.storyboardId, row.id))).run()
        tx.insert(schema.episodeScenes).values({ episodeId, sceneId: input.toId, createdAt: ts }).onConflictDoNothing().run()
      } else if (input.kind === 'characters') {
        if (input.fromId && !links.some(link => 'characterId' in link && link.characterId === input.fromId)) throw new Error('原角色关联已变化')
        if (input.fromId) tx.delete(schema.storyboardCharacters).where(and(eq(schema.storyboardCharacters.storyboardId, row.id), eq(schema.storyboardCharacters.characterId, input.fromId))).run()
        tx.insert(schema.storyboardCharacters).values({ storyboardId: row.id, characterId: input.toId }).onConflictDoNothing().run()
        tx.insert(schema.episodeCharacters).values({ episodeId, characterId: input.toId, createdAt: ts }).onConflictDoNothing().run()
        if (input.fromId) tx.update(schema.storyboardLines).set({ characterId: input.toId, updatedAt: ts }).where(and(eq(schema.storyboardLines.episodeId, episodeId), eq(schema.storyboardLines.storyboardId, row.id), eq(schema.storyboardLines.characterId, input.fromId), isNull(schema.storyboardLines.deletedAt))).run()
        const original = input.fromId ? tx.select().from(schema.characters).where(eq(schema.characters.id, input.fromId)).get() : null
        const target = tx.select().from(schema.characters).where(eq(schema.characters.id, input.toId)).get()!
        if (shot.planUnitId) bindShotAssetIdentity(episodeId, shot.planUnitId, 'characters', original?.name || target.name, input.toId, input.note)
      } else {
        const target = tx.select().from(schema.props).where(eq(schema.props.id, input.toId)).get()!
        const original = input.fromId ? tx.select().from(schema.props).where(eq(schema.props.id, input.fromId)).get() : null
        if (original && assetCategory(original.type || '') !== assetCategory(target.type || '')) throw new Error('跨类别实体不能直接替换，请分别确认身份')
        if (input.fromId && !links.some(link => 'propId' in link && link.propId === input.fromId)) throw new Error('原道具关联已变化')
        if (input.fromId) tx.delete(schema.storyboardProps).where(and(eq(schema.storyboardProps.storyboardId, row.id), eq(schema.storyboardProps.propId, input.fromId))).run()
        tx.insert(schema.storyboardProps).values({ storyboardId: row.id, propId: input.toId }).onConflictDoNothing().run()
        tx.insert(schema.episodeProps).values({ episodeId, propId: input.toId, createdAt: ts }).onConflictDoNothing().run()
        if (shot.planUnitId) bindShotAssetIdentity(episodeId, shot.planUnitId, assetCategory(target.type || ''), original?.name || target.name, input.toId, input.note)
      }
      tx.update(schema.storyboards).set({ updatedAt: ts }).where(eq(schema.storyboards.id, row.id)).run()
      tx.update(schema.storyboardSkeletons).set({
        characterIds: JSON.stringify(tx.select().from(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, row.id)).all().map(link => link.characterId)),
        propIds: JSON.stringify(tx.select().from(schema.storyboardProps).where(eq(schema.storyboardProps.storyboardId, row.id)).all().map(link => link.propId)),
      }).where(and(eq(schema.storyboardSkeletons.episodeId, episodeId), eq(schema.storyboardSkeletons.storyboardId, row.id))).run()
    } else {
      if (input.releaseLines) for (const lineId of row.protectedLines) tx.update(schema.storyboardLines).set({ locked: false, voiceLocked: false, source: 'manual_released', updatedAt: ts }).where(eq(schema.storyboardLines.id, lineId)).run()
    }
    return { archiveKey: key, state: episodeRecoveryState(episodeId) }
  }, { behavior: 'immediate' })
}
