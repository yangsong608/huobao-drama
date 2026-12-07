/**
 * 架构级回归：动作门禁不得自锁。
 *
 * 事故形态：`storyboard.videos` 页面恢复开始后，分镜节点进入 recovering，
 * 状态机把该动作判为不可发起；动作随后创建视频任务时又被同一个门禁拦住，
 * 409 的文案还是“请先完成全部真实分镜的视频生成”，链路原地死锁且看不出真因。
 *
 * 约束：
 * - ready 只表达输入合同是否齐备，与占用无关；
 * - enabled = ready && 空闲，只给动作入口用；
 * - 占用期间子操作仍可按 ready 放行。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

const { withOccupancy, WORKFLOW_BUSY_REASON } = await import(
  pathToFileURL(path.join(root, 'src', 'services', 'workflow-action-gate.ts')).href
)

const make = (id, ready) => ({
  id,
  ready,
  enabled: ready,
  busy: false,
  reason: ready ? null : `${id} 输入未就绪`,
  invalidates: [],
  inputFingerprint: null,
})

test('空闲时 ready 直接决定能否发起', () => {
  const [row] = withOccupancy([make('storyboard.videos', true)], true)
  assert.equal(row.ready, true)
  assert.equal(row.enabled, true)
  assert.equal(row.busy, false)
  assert.equal(row.reason, null)
})

test('占用时输入已就绪的动作仍保持 ready，只收敛 enabled', () => {
  const [row] = withOccupancy([make('storyboard.videos', true)], false)
  assert.equal(row.ready, true, '子操作必须能继续按 ready 放行，否则动作自锁')
  assert.equal(row.enabled, false, '动作入口不能被并发重复发起')
  assert.equal(row.busy, true)
  assert.equal(row.reason, WORKFLOW_BUSY_REASON)
})

test('占用不会把输入缺项伪装成“正在执行”', () => {
  const [row] = withOccupancy([make('storyboard.videos', false)], false)
  assert.equal(row.ready, false)
  assert.equal(row.enabled, false)
  assert.equal(row.busy, false, '输入缺项不是占用')
  assert.equal(row.reason, 'storyboard.videos 输入未就绪', '必须保留真实缺项原因')
})

test('同一批动作里就绪与否各自收敛，互不污染', () => {
  const rows = withOccupancy([
    make('storyboard.mix', true),
    make('storyboard.export', false),
  ], false)
  assert.deepEqual(rows.map(row => [row.id, row.ready, row.enabled, row.busy]), [
    ['storyboard.mix', true, false, true],
    ['storyboard.export', false, false, false],
  ])
})
