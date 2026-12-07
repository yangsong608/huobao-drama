/**
 * 回归测试（方案第 11 节清单第 7 项）：成片校验能检出「pull_back 没发生」。
 *
 * 镜2 的历史问题：提示词写了后拉成全景，8 帧抽下来机位基本没动，没有任何环节发现。
 * 这里锁住验收 prompt 的判据与重生成触发条件，避免判据被改弱或漏挂。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const acceptanceSrc = fs.readFileSync(path.join(root, 'src/services/storyboard-acceptance.ts'), 'utf-8')

test('运镜判据写明「后拉但主体占比几乎不变 = fail」', () => {
  assert.ok(/后拉成全景.*首末帧主体占比与视野几乎不变\s*=\s*fail/.test(acceptanceSrc),
    '应有 pull_back 未发生的 fail 判据')
  assert.ok(/写「固定机位」却明显推近/.test(acceptanceSrc), '应有反向违规判据')
  assert.ok(/抽帧不足以判断\s*=\s*skipped/.test(acceptanceSrc), '证据不足应 skipped 而不是放行')
})

test('运镜与景别都进入检查项清单与顺序', () => {
  assert.ok(/camera_motion: '运镜'/.test(acceptanceSrc), '应有运镜检查项标签')
  assert.ok(/shot_size: '景别'/.test(acceptanceSrc), '应有景别检查项标签')
  assert.ok(acceptanceSrc.includes("'camera_motion'") && acceptanceSrc.includes('CHECK_ORDER'),
    '运镜应在 CHECK_ORDER 中')
  assert.ok(/accept_camera_motion/.test(acceptanceSrc), '应有运镜 issue code')
})

test('朝向是独立检查项，判据覆盖「背对威胁源」', () => {
  assert.ok(/facing: '人物朝向'/.test(acceptanceSrc), '应有朝向检查项标签')
  assert.ok(/背对正在逼近的威胁源/.test(acceptanceSrc), '判据应覆盖背对威胁源')
  assert.ok(/accept_facing/.test(acceptanceSrc), '应有朝向 issue code')
})

test('景别/运镜/朝向的期望值进入验收合同', () => {
  assert.ok(/景别：\$\{shotSizeLabel/.test(acceptanceSrc), '合同应注入景别期望')
  assert.ok(/运镜：\$\{movementLabel/.test(acceptanceSrc), '合同应注入运镜期望')
  assert.ok(/朝向依据：/.test(acceptanceSrc), '合同应注入朝向依据')
})

test('检查项上限不得截断新增项', () => {
  const orderMatch = acceptanceSrc.match(/const CHECK_ORDER = \[([^\]]*)\]/)
  const count = orderMatch ? orderMatch[1].split(',').filter(s => s.trim()).length : 0
  const limitMatch = acceptanceSrc.match(/value\.slice\(0,\s*(\d+)\)/)
  const limit = limitMatch ? Number(limitMatch[1]) : 0
  assert.ok(limit >= count, `检查项 ${count} 个，上限 ${limit} 会截断`)
})

test('景别/运镜 fail 计入重生成建议（不自动重出）', () => {
  const validationSrc = fs.readFileSync(path.join(root, 'src/services/post-generation-validation.ts'), 'utf-8')
  assert.ok(/shot_size/.test(validationSrc), '应识别景别失败')
  assert.ok(/camera_motion/.test(validationSrc), '应识别运镜失败')
  assert.ok(/acceptance_pending_review/.test(validationSrc), '应写待确认标记，由用户决定是否重出')
})
