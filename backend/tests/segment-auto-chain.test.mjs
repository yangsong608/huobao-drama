/**
 * D1 自动链路必须补齐段级拍摄方案的回归。
 *
 * 背景：新集走自动流程时，如果只产旧的 keyShots（关键镜头），分镜就只能回退启发式切分，
 * 用户看到的仍是「3 场 / 9 个关键节拍 / 8 个镜头」。段级方案不是可选增强，
 * 而是分镜划分的唯一依据（docs/说明.md 3.2），必须由自动链路产出。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => readFileSync(path.join(root, relative), 'utf-8')
const automation = read('src/services/director-plan-automation.ts')
const segment = read('src/services/director-segment-automation.ts')

test('自动链路在拿到已批准 D1 后补齐段级方案', () => {
  assert.match(automation, /ensureSegmentPlansForEpisode\(\{ episodeId \}\)/,
    'production 阶段必须自动补齐段级方案，不能只靠手动按钮')
  assert.match(automation, /if \(stage === 'production'\)/,
    '只在 D1 补齐；D0 不需要段级方案')
})

test('补齐后返回含 segmentPlans 的那一版 D1', () => {
  assert.match(automation, /getApprovedDirectorPlan\(episodeId, 'production'\)/,
    '补齐会落成新版本，调用方必须拿到含 segmentPlans 的版本')
})

test('D0 递归不经过外层，避免重复补齐', () => {
  assert.match(automation, /await ensureDirectorPlanCore\(episodeId, 'preproduction'\)/,
    'core 内的 D0 递归必须直连 core')
})

test('pending 只由外层管理，core 不再自己 set/delete', () => {
  const coreStart = automation.indexOf('function ensureDirectorPlanCore')
  assert.ok(coreStart > 0, '必须保留 core 函数')
  const coreBody = automation.slice(coreStart)
  assert.ok(!coreBody.includes('pending.set(key, task)'), 'core 不得自己登记 pending')
  assert.ok(!coreBody.includes('pending.delete(key)'), 'core 不得自己清理 pending')
})

test('自动补齐只处理还没有方案的段', () => {
  assert.match(segment, /missing = allLabels\.filter\(label => !covered\.has\(label\)\)/,
    '已有段级方案的段不重跑（每段两次 AI 调用）')
})

test('缺段自动补跑一轮，只补还缺的段', () => {
  // 回归 ep14：AI 输出不可用是偶发的，一轮失败就让整集没有段级方案。
  assert.match(segment, /for \(let round = 0; round < 2 && missing\.length; round \+= 1\)/,
    '必须对还缺的段再跑一轮')
  assert.match(segment, /segments: missing/, '第二轮只补还缺的段，不重跑已成功的段')
  assert.match(segment, /missing = allLabels\.filter\(label => !nowCovered\.has\(label\)\)/,
    '补跑后要按最新已批准版本重新算缺段')
})

test('段级调用前等导演链收尾，并按集串行', () => {
  // 回归 ep14：段级调用与 10 万字提示的 director.repair 并发，两段 1 秒内拿到空返回。
  assert.match(segment, /await waitForDirectorChainToSettle\(input\.episodeId\)/, '发起 AI 调用前必须等导演链静默')
  assert.match(segment, /const segmentProduction = new Map<number, Promise<unknown>>\(\)/, '同一集必须串行')
  // 自动链路与手动入口必须共用同一把锁，否则两者仍会并发。
  assert.match(segment, /async function withSegmentLock/, '必须有按集加锁的封装')
  assert.match(segment, /return withSegmentLock\(input\.episodeId, \(\) => produceSegmentPlansInternal\(input\)\)/,
    '手动入口必须走同一把锁')
  assert.match(segment, /return await withSegmentLock\(input\.episodeId, async \(\) => \{/,
    '自动链路必须走同一把锁')
  assert.match(segment, /produceSegmentPlansInternal\(\{/, '锁内直接走内部流程，避免重复加锁把自己锁死')
})

test('输出不可用时重试一次，并要求只输出 JSON', () => {
  assert.match(segment, /async function callRoleWithRetry/, '必须有重试封装')
  assert.match(segment, /stage: attempt === 0 \? input\.stage : `\$\{input\.stage\}\.retry`/, '重试要单独记一条任务')
  assert.match(segment, /这一次只输出一个 JSON 对象/, '重试时把输出要求写死')
  assert.match(segment, /RETRYABLE_OUTPUT_RE/, '只重试「没有可用 JSON」这一类')
})

test('解析失败必须带出模型原始返回', () => {
  // 回归 ep14：任务记录里只有一句「模型返回不含 JSON」，无法判断是空返回、拒答还是截断。
  const crew = read('src/services/crew-role-execution.ts')
  assert.match(crew, /模型原始返回/, '报错必须带出原始返回片段')
  assert.match(crew, /raw\.trim\(\)\.slice\(0, 200\)/, '片段要有长度上限')
})

test('自动补齐失败不阻断主链', () => {
  assert.match(segment, /export async function ensureSegmentPlansForEpisode/,
    '必须有独立的自动入口')
  // 整个函数体必须包在 try/catch 里：任何异常都转成回执，不往外抛。
  const start = segment.indexOf('export async function ensureSegmentPlansForEpisode')
  const body = segment.slice(start)
  assert.match(body, /try \{/, '必须有 try')
  assert.match(body, /catch \(error\)/, '必须捕获异常')
  assert.match(body, /return \{ produced: \[\], skipped: false, reason \}/, '异常时返回结果而不是抛出')
})

test('段级失败写回执，界面能看到是哪一段没产出', () => {
  assert.match(segment, /crew\.director\.segment\.\$\{input\.episodeId\}/, '必须写段级失败回执')
  assert.match(segment, /status: 'partial'/, '部分产出要留痕')
})

test('单段两岗调用有超时预算', () => {
  assert.match(segment, /SEGMENT_BUDGET_MS/, '必须给单段 AI 调用加预算')
  assert.match(segment, /withBudget\(/, '必须用超时包装')
})

test('剧本更新后段落候选读取时自愈，不抛无入口的过期错误', () => {
  const contracts = read('src/services/production-contracts.ts')
  const specialist = read('src/services/crew-specialist-automation.ts')
  const readFn = contracts.slice(contracts.indexOf('export function approvedSegmentCandidate'), contracts.indexOf('export function listApprovedSegmentCandidatesByEpisode'))
  assert.match(readFn, /sourceScriptHash !== currentSourceScriptHash\(episodeId\)\) return null/,
    '过期的段落候选必须视为「没有可用候选」，让调用方按当前剧本重生成')
  assert.ok(!readFn.includes('段落候选依据的剧本版本已过期'),
    '不能再把系统自己写入的 sourceScriptHash 差异当错误抛给用户')
  assert.match(specialist, /const existing = approvedSegmentCandidate\(/, '派工入口必须走这个自愈读取')
  assert.match(specialist, /if \(existing\) return existing/, '读到旧候选才复用，读到 null 就重新产出')
})

test('确实需要阻断的版本过期错误必须写出可执行上游', () => {
  const contracts = read('src/services/production-contracts.ts')
  assert.match(contracts, /计划专业需求依据的剧本已更新，请基于当前剧本重新生成分镜计划与逐镜专业稿后再合审（责任岗：分镜导演）/)
  assert.match(contracts, /逐镜专业描述引用的段落候选依据的剧本已更新，请重新生成分镜计划后再派工（责任岗：分镜导演）/)
  assert.ok(!contracts.includes('依据的剧本版本已过期'), '不允许留下没有行动指引的旧文案')
})

test('段落候选版本号按唯一键整体递增，跨剧本版本重跑不撞唯一键', () => {
  const contracts = read('src/services/production-contracts.ts')
  const create = contracts.slice(contracts.indexOf('export function createSpecialistSegmentCandidate'), contracts.indexOf('export function takeOverSpecialistSegmentCandidate'))
  const versionQuery = create.slice(create.indexOf('const lastAnyHash'), create.indexOf('const version ='))
  assert.match(versionQuery, /eq\(schema\.specialistSegmentCandidates\.needKey, input\.needKey\)/,
    '版本号必须按唯一键的 needKey 取最大值')
  assert.ok(!versionQuery.includes('sourceScriptHash'),
    '唯一键不含剧本哈希，版本号查询不能按哈希过滤，否则剧本更新后会重算出已占用的版本号')

  const takeover = contracts.slice(contracts.indexOf('export function takeOverSpecialistSegmentCandidate'), contracts.indexOf('export function reviewSpecialistTakeover'))
  const takeoverQuery = takeover.slice(takeover.indexOf('const lastAnyHash'), takeover.indexOf('return tx.insert'))
  assert.match(takeoverQuery, /eq\(schema\.specialistSegmentCandidates\.needKey, row\.needKey\)/)
  assert.ok(!takeoverQuery.includes('sourceScriptHash'), '接管写新版本时同样不能按哈希过滤')
})
