/**
 * 分镜人工修订入口。
 *
 * 旧的 PUT /storyboards/:id 直接改写分镜字段已下线，因为它绕过了正式视频提示
 * 修订与获批计划血缘。这里提供唯一允许的人工入口：用户（分镜导演）在分镜
 * 编辑器里改画面提示与时长，仍以正式修订的形式落库，可被后续岗位继续审定。
 */
import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import {
  assertActivePlanShotMapping,
  assertApprovedPlanPair,
  contractHash,
} from './production-contracts.js'
import { syncStoryboardContractSync } from './storyboard-contract.js'
import { removeSoundSection } from './storyboard-sound.js'
import { hasSubstantiveVideoPrompt, stripLegacyAudioInstruction } from './video-prompt-sanitize.js'
import { annotateAssetMentions } from './video-prompt-mentions.js'
import { collectShotAssetNames } from './video-prompt-shot-assets.js'

const manualEditSchema = z.object({
  video_prompt: z.string().trim().max(100000).optional(),
  duration: z.number().min(1).max(60).optional(),
  reason: z.string().trim().max(2000).optional(),
}).strict()

export interface ManualStoryboardEditResult {
  id: number
  video_prompt: string
  duration: number
  revision: number | null
  changed: boolean
}

export function manualEditStoryboard(storyboardId: number, raw: unknown): ManualStoryboardEditResult {
  const input = manualEditSchema.parse(raw)
  if (input.video_prompt === undefined && input.duration === undefined) {
    throw new Error('没有需要保存的修订内容')
  }
  return db.transaction((tx) => {
    const shot = tx.select().from(schema.storyboards)
      .where(and(eq(schema.storyboards.id, storyboardId), isNull(schema.storyboards.deletedAt)))
      .get()
    if (!shot) throw new Error('分镜不存在')
    if (!shot.planId || !shot.planVersion || !shot.planUnitId) {
      throw new Error('只能修订已绑定获批计划镜的分镜')
    }
    assertApprovedPlanPair(shot.planId, shot.planVersion)
    assertActivePlanShotMapping(shot.planId, shot.planVersion, shot.planUnitId, shot.id)

    const last = tx.select().from(schema.videoPromptRevisions)
      .where(eq(schema.videoPromptRevisions.storyboardId, shot.id))
      .orderBy(desc(schema.videoPromptRevisions.revision))
      .get()
    if (last?.status === 'candidate') {
      throw new Error('该镜已有待审核的视频提示候选，请先完成审核后再人工修订')
    }

    let duration = Number(shot.duration) || 0
    if (input.duration !== undefined) {
      duration = Math.round(input.duration * 10) / 10
      tx.update(schema.storyboards).set({ duration, updatedAt: now() })
        .where(eq(schema.storyboards.id, shot.id)).run()
    }

    let prompt = String(shot.videoPrompt || '')
    const approved = last?.status === 'approved' ? last : null
    if (approved) prompt = approved.prompt
    let revision = approved?.revision ?? null
    let changed = false

    if (input.video_prompt !== undefined) {
      const next = input.video_prompt.trim()
      const sanitized = removeSoundSection(stripLegacyAudioInstruction(next)).trim()
      if (!sanitized) throw new Error('视频提示不能为空，也不能只包含声音设计')
      // 空壳拒收：编辑器在「还没有定稿」时会渲染出「出场人物：无｜场景：未指定」+「0-3.8秒：」，
      // 长度非零但没有任何画面内容。收下它会写成 approved 定稿，批量生成随之把该镜当已完成
      // 永久跳过（ep14 S01-02 / S01-03 事故）。空壳必须当场报错，不能落库。
      if (!hasSubstantiveVideoPrompt(sanitized)) {
        throw new Error('视频提示没有实质画面内容（只有标签或空时间帧），不能保存为定稿')
      }
      // 历史提示里可能残留声音段；人工修订时按现行合同清理，不让用户被旧内容卡住。
      if (sanitized !== next) console.warn('[StoryboardManualEdit] 已清理旧声音段/音频模板')
      // @资产名 是参考图绑定标记，人工修订同样按本镜绑定资产补齐，避免定稿后参考图失去指认。
      const candidate = annotateAssetMentions(sanitized, collectShotAssetNames(shot.id)).trim()
      if (candidate !== prompt) {
        const at = now()
        if (approved) {
          tx.update(schema.videoPromptRevisions).set({ status: 'superseded' })
            .where(eq(schema.videoPromptRevisions.id, approved.id)).run()
        }
        const saved = tx.insert(schema.videoPromptRevisions).values({
          episodeId: shot.episodeId,
          storyboardId: shot.id,
          planId: shot.planId,
          planVersion: shot.planVersion,
          planShotId: shot.planUnitId,
          revision: (last?.revision || 0) + 1,
          prompt: candidate,
          promptHash: contractHash(candidate),
          status: 'approved',
          producer: 'human:storyboard_director',
          reviewer: 'storyboard_director',
          reviewNote: input.reason || '导演在分镜编辑器人工修订',
          createdAt: at,
          approvedAt: at,
        }).returning().get()
        prompt = saved.prompt
        revision = saved.revision
        changed = true
      }
    }
    if (input.duration !== undefined && Number(shot.duration) !== duration) changed = true

    if (changed) syncStoryboardContractSync(shot.id)
    return { id: shot.id, video_prompt: prompt, duration, revision, changed }
  }, { behavior: 'immediate' })
}
