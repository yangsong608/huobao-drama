/**
 * 回归测试（方案第 11 节清单第 4 项）：零 D1 映射的镜头，景别仍然落库。
 *
 * 方案 2.2 删掉了 directorShotIds 门控 —— 景别是 P1 的事实，不是 D1 的恩赐。
 * 这里锁住该行为，避免有人为了「没有 D1 就不写机位」把门控加回来。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const applySrc = fs.readFileSync(path.join(root, 'src/services/storyboard-plan-apply.ts'), 'utf-8')

test('景别/角度/运镜无条件写进 D1-CAMERA 合同段', () => {
  assert.ok(applySrc.includes('【D1-CAMERA-V1】'), '应仍写入 D1-CAMERA 段')
  assert.ok(applySrc.includes('景别=${shot.camera.shotSize}'), '景别必须写进合同段')
  assert.ok(applySrc.includes('角度=${shot.camera.angle}'), '角度必须写进合同段')
  assert.ok(applySrc.includes('运镜=${shot.camera.movement}'), '运镜必须写进合同段')
})

test('directorShotIds 门控只作用于 coverageReason，不包住机位字段', () => {
  // 只看「以 directorShotIds?.length 作为条件」的表达式行；落库 JSON 那一行不是门控。
  const gatedLines = applySrc
    .split('\n')
    .filter(line => /directorShotIds\?\.length\s*(&&|\?)/.test(line))
  assert.ok(gatedLines.length > 0, 'coverageReason 应仍受 D1 门控')
  for (const line of gatedLines) {
    assert.ok(!/景别=|角度=|运镜=/.test(line), `机位字段不得被门控：${line.trim()}`)
    assert.ok(/coverageReason/.test(line), `门控只应作用于 coverageReason：${line.trim()}`)
  }
})

test('落库 values 写入 shotSize 独立列', () => {
  assert.ok(/shotSize:\s*shot\.camera\.shotSize/.test(applySrc), '应把 camera.shotSize 写入 shot_size 列')
})

test('schema、建表 DDL 与迁移都提供 shot_size 列', () => {
  const schema = fs.readFileSync(path.join(root, 'src/db/schema.ts'), 'utf-8')
  const ddl = fs.readFileSync(path.join(root, 'src/db/ddl/core.ts'), 'utf-8')
  const mig = fs.readFileSync(path.join(root, 'src/db/migrations/column-migrations.ts'), 'utf-8')
  assert.ok(/shotSize:\s*text\('shot_size'\)/.test(schema), 'schema 应有 shotSize → shot_size')
  assert.ok(/shot_size TEXT/.test(ddl), '建表 DDL 应有 shot_size')
  assert.ok(mig.includes('shot_size'), '迁移应补 shot_size 列')
})
