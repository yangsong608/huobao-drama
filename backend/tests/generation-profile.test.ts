import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveGenerationProfile,
  sliceEditorialShots,
  validateGenerationSlices,
} from '../src/services/generation-profile.ts'
import type { EditorialPlan } from '../src/services/editorial-plan.ts'

function planWithDurations(durations: number[]): EditorialPlan {
  let cursor = 0
  const shots = durations.map((duration, index) => {
    const shot = {
      shotId: `S01-0${index + 1}`,
      startSeconds: cursor,
      endSeconds: cursor + duration,
      durationSeconds: duration,
      function: 'master',
    }
    cursor += duration
    return shot
  })
  return { shots } as unknown as EditorialPlan
}

test('P3 解析模型能力并按分辨率收紧上限', () => {
  const h3 = resolveGenerationProfile({ provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' })
  assert.equal(h3.minSeconds, 4)
  assert.equal(h3.maxSeconds, 15)
  const local = resolveGenerationProfile({
    provider: 'minimax',
    model: 'MiniMax-H3',
    resolution: '720p',
    capabilityOptions: { localShim: true },
  })
  assert.equal(local.maxSeconds, 8)
  const wan = resolveGenerationProfile({ provider: 'aliyun', model: 'wan2.5-i2v', resolution: '720p' })
  assert.equal(wan.minSeconds, 5)
  assert.equal(wan.maxSeconds, 10)
})

test('P3 长镜按模型上限切片并保持同镜', () => {
  const plan = planWithDurations([26])
  const h3 = resolveGenerationProfile({ provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' })
  const slices = sliceEditorialShots(plan, h3)
  assert.deepEqual(slices.map(slice => slice.timelineSeconds), [15, 11])
  assert.ok(slices.every(slice => slice.shotId === 'S01-01'))
  assert.ok(slices.every(slice => slice.generationSeconds >= 4 && slice.generationSeconds <= 15))
  assert.equal(slices[1].seam, 'seamless')

  const local = resolveGenerationProfile({
    provider: 'minimax',
    model: 'MiniMax-H3',
    resolution: '720p',
    capabilityOptions: { localShim: true },
  })
  const localSlices = sliceEditorialShots(plan, local)
  assert.deepEqual(localSlices.map(slice => slice.timelineSeconds), [8, 8, 6, 4])
})

test('P3 低于模型最小时长时生成更长、剪辑裁短', () => {
  const plan = planWithDurations([2])
  const h3 = resolveGenerationProfile({ provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' })
  const slices = sliceEditorialShots(plan, h3)
  assert.equal(slices.length, 1)
  assert.equal(slices[0].timelineSeconds, 2)
  assert.equal(slices[0].generationSeconds, 4)
  assert.equal(slices[0].trimSeconds, 2)
})

test('P3 短镜能力差异：Wan 3.0 单段、Seedance 1.x 多段', () => {
  const plan = planWithDurations([26])
  const wan = resolveGenerationProfile({ provider: 'aliyun', model: 'wan3.0-video', resolution: '720p' })
  assert.equal(sliceEditorialShots(plan, wan).length, 1)
  const seedance = resolveGenerationProfile({ provider: 'volcengine', model: 'doubao-seedance-1-0-pro', resolution: '720p' })
  assert.deepEqual(sliceEditorialShots(plan, seedance).map(slice => slice.timelineSeconds), [12, 12, 2])
})

test('P3 切片校验覆盖全部镜头与时间线', () => {
  const plan = planWithDurations([26, 2])
  const h3 = resolveGenerationProfile({ provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' })
  const slices = sliceEditorialShots(plan, h3)
  const result = validateGenerationSlices(plan, slices, h3)
  assert.equal(result.gate.passed, true, result.issues.map(issue => issue.message).join('；'))
})

test('P3 切片校验阻断缺段、越界和非无缝接缝', () => {
  const plan = planWithDurations([26])
  const h3 = resolveGenerationProfile({ provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' })
  const broken = sliceEditorialShots(plan, h3).slice(0, 1)
  const result = validateGenerationSlices(plan, broken, h3)
  assert.equal(result.gate.passed, false)
  assert.ok(result.issues.some(issue => issue.ruleId === 'P3-SLC-06'))
  const slices = sliceEditorialShots(plan, h3)
  slices[1].seam = 'none'
  assert.ok(validateGenerationSlices(plan, slices, h3).issues.some(issue => issue.ruleId === 'P3-SLC-07'))
})