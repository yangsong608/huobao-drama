/**
 * 回归测试（修复方案阶段 5.1）：L3 成片验收必须校验景别与运镜——
 * 合同里要给出期望值（取 shot_size/movement 而非 shot_type），
 * 检查项与视觉 AI prompt 要包含 shot_size / camera_motion。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const src = fs.readFileSync(path.join(root, 'src/services/storyboard-acceptance.ts'), 'utf-8')

test('验收合同注入景别与运镜期望值，取 shot_size/movement 而非镜型', () => {
  assert.ok(src.includes('shotSizeLabel'), '应有景别中文映射')
  assert.ok(src.includes('movementLabel'), '应有运镜中文映射')
  assert.ok(/景别：\$\{shotSizeLabel\[row\.shotSize/.test(src), '景别期望值应取 row.shotSize')
  assert.ok(/运镜：\$\{movementLabel\[row\.movement/.test(src), '运镜期望值应取 row.movement')
  assert.ok(src.includes('后拉成全景'), '应告诉验收员 pull_back 的可画判据')
  assert.ok(src.includes('主体占画高比例'), '应告诉验收员景别判据是占画高比例')
})

test('验收检查项包含 shot_size 与 camera_motion', () => {
  assert.ok(src.includes("shot_size: '景别'"), 'CHECK_LABELS 应有景别')
  assert.ok(src.includes("camera_motion: '运镜'"), 'CHECK_LABELS 应有运镜')
  const orderMatch = src.match(/const CHECK_ORDER = \[([^\]]+)\]/)
  assert.ok(orderMatch, '应有 CHECK_ORDER')
  assert.ok(orderMatch[1].includes('shot_size'), 'CHECK_ORDER 应含景别')
  assert.ok(orderMatch[1].includes('camera_motion'), 'CHECK_ORDER 应含运镜')
  assert.ok(src.includes('identity|set|shot_size|camera_motion|facing|axis'), '视觉 AI prompt 的检查 key 应含新项（含朝向）')
  assert.ok(src.includes('accept_shot_size|accept_camera_motion|accept_facing'), 'issue code 应含新项（含朝向）')
})

test('验收 prompt 明确后拉未发生的判据（首末帧占比几乎不变=fail）', () => {
  assert.ok(/首末帧主体占比与视野几乎不变= fail/.test(src), '应有 pull_back 未发生的判据')
  assert.ok(/双人同框.*画面只有单人近景= fail/.test(src), '应有双人同框落到单人的判据')
})
