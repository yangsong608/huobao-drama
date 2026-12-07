/**
 * 机械扫描：validateDirectorPlan 的每个调用点都必须处理段级方案的节拍基准。
 *
 * 背景：ep13 落库成功却在界面上报「段级方案 S01 不属于本集任何剧本段」。
 * 根因是六个校验调用点里只有两个传了 segmentBeats——读取时实时重算那条路径漏了，
 * 于是界面拿到的 gates 是错的。这类漏网靠人 review 抓不住，必须机械扫描。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(path.join(root, 'src/services/director-plan.ts'), 'utf-8')

/** 取出每个 validateDirectorPlan(...) 调用的参数块（按括号配平切分）。 */
function callSites() {
  const sites = []
  let index = 0
  while (true) {
    const start = source.indexOf('validateDirectorPlan(', index)
    if (start < 0) break
    // 跳过函数定义本身
    if (source.slice(Math.max(0, start - 20), start).includes('function ')) {
      index = start + 1
      continue
    }
    let depth = 0
    let cursor = source.indexOf('(', start)
    const open = cursor
    for (; cursor < source.length; cursor += 1) {
      const char = source[cursor]
      if (char === '(') depth += 1
      else if (char === ')') {
        depth -= 1
        if (depth === 0) break
      }
    }
    sites.push({ start: open, text: source.slice(open, cursor + 1) })
    index = cursor + 1
  }
  return sites
}

test('每个校验调用点都通过统一入口给齐段级校验事实', () => {
  const sites = callSites()
  assert.ok(sites.length >= 5, `应至少 5 个调用点，实际 ${sites.length}`)
  // 五个调用点现在统一走 segmentValidationOptions()：它一次性给齐节拍 ID、节拍秒数与道具清单。
  // 过去各写一遍 `segmentBeats: ...`，新增的「单镜不超时长上限」「道具必须指向真实资产」两条门禁
  // 就只在部分路径上生效——门禁存在但永远不触发，比没有门禁更危险。
  const missing = sites.filter(site => !site.text.includes('segmentValidationOptions'))
  assert.deepEqual(missing.map(site => {
    const line = source.slice(0, site.start).split('\n').length
    return `第 ${line} 行`
  }), [], '这些调用点没有走 segmentValidationOptions：带 segmentPlans 的计划会被误判为「不属于本集任何剧本段」，或跳过时长/道具门禁')
})

test('段级校验的三类事实只在 segmentValidationOptions 一处组装', () => {
  const start = source.indexOf('function segmentValidationOptions(')
  assert.ok(start > 0, '必须有统一的组装入口')
  // 往后取到下一个顶层函数声明为止（返回类型里就有 `}`，不能按 `}` 切）。
  const body = source.slice(start, source.indexOf('\nfunction ', start + 1))
  assert.match(body, /segmentBeats: facts\.beats/, '必须给节拍 ID')
  assert.match(body, /segmentBeatSeconds: facts\.seconds/, '必须给节拍秒数（单镜时长上限门禁的输入）')
  assert.match(body, /segmentProps: facts\.props/, '必须给道具清单（道具真实性门禁的输入）')
  assert.match(body, /hasSegmentPlans\(plan\)/, '不带段级方案时不构建，省掉解析成本')
  // 组装入口之外不允许再各写各的：`segmentBeats:` 作为**对象字面量键**只应出现在这一处。
  // （`options.segmentBeats` 是读取、`segmentBeats?:` 是类型声明、注释里的示例，都不算传参。）
  const code = source.split('\n').filter(line => !line.trimStart().startsWith('*')).join('\n')
  const stray = (code.match(/(?<!options\.)segmentBeats: (?!facts\.beats)/g) || []).length
  assert.equal(stray, 0, '不得在别处单独传 segmentBeats')
})

test('判断「是否带段级方案」统一走 hasSegmentPlans，不再各写各的', () => {
  assert.match(source, /function hasSegmentPlans\(plan: unknown\): boolean/, '必须有统一的判断函数')
  // 调用点不允许再手写判断：必须走 hasSegmentPlans()。
  // （校验函数内部那次 planHasSegments 是唯一允许的直接判断，它就在函数体里。）
  const callSiteText = callSites().map(site => site.text).join('\n')
  assert.ok(!callSiteText.includes('Array.isArray'), '调用点不得手写 segmentPlans 判断——那正是漏网的来源')
  // 五个调用点已收敛进 segmentValidationOptions 一处判断，所以不再要求「5 处调用」。
  // 关键不变式是：判断只有这一个函数，调用点一个都不手写。
  const definitions = (source.match(/function hasSegmentPlans\(/g) || []).length
  assert.equal(definitions, 1, '判断函数只能有一处定义')
  const uses = source.match(/hasSegmentPlans\(/g) || []
  assert.ok(uses.length >= 2, `应有 1 处定义 + 至少 1 处调用（已收敛），实际 ${uses.length} 处`)
})

test('审批与创建用同一口径校验段级方案', () => {
  const approveStart = source.indexOf('export function approveDirectorPlan')
  const approveBody = source.slice(approveStart, approveStart + 2500)
  assert.match(approveBody, /segmentValidationOptions\(view\.episode_id, view\.document\.plan\)/,
    '审批必须走统一入口取本集段级基准（节拍 ID + 秒数 + 道具清单）')
})

test('单段失败不拖死全批：产出的段必须落库', () => {
  // 回归：ep13 的 S03 一次「模型返回不含 JSON」，S01/S02 的 29 镜成果全部不落库。
  // 三段互相拖累 = 白跑两段的钱，用户重做也拿不到任何东西。
  const automation = readFileSync(path.join(root, 'src/services/director-segment-automation.ts'), 'utf-8')
  assert.match(automation, /if \(!produced\.length\) \{/, '只有一段都没产出时才不落库')
  // 落库判定只看「有没有产出」与「产出的段自身合不合格」，不能看「有没有 error」。
  const produceStart = automation.indexOf('export async function produceSegmentPlansForEpisode')
  const produceBody = automation.slice(produceStart, automation.indexOf('async function beatSheetSegmentLabels'))
  assert.ok(!produceBody.includes('if (errors.length) {'),
    'produceSegmentPlansForEpisode 不得因为有 error 就整批不落库')
  assert.match(produceBody, /if \(!produced\.length\)/, '只有一段都没产出才不落库')
})

test('缺段不阻止已产出的段生效', () => {
  // 缺段是待补的工作，不是这份计划内容有错。拦住它等于让已产出的段作废。
  const automation = readFileSync(path.join(root, 'src/services/director-segment-automation.ts'), 'utf-8')
  assert.match(automation, /issue\.ruleId !== 'D1-SEG-MISSING'/, '落库判定必须排除缺段')
  assert.match(automation, /issue\.ruleId !== 'D1-SEG-MISSING'\)/, '采用判定必须排除缺段')
  // 审批侧同样要放行，否则 gate.errorCount > 0 永远采用不了。
  assert.match(source, /!\(hasSegments && issue\.ruleId === 'D1-SEG-MISSING'\)/,
    '审批必须放行段级方案的缺段')
})

test('重做 D1 时兜底版不得丢弃已产出的段级方案（只丢契约不合格的）', () => {
  // 回归一：重做时 AI 未交付，兜底版从 D0 重建，把 42 镜段级方案抹成 0。
  // 回归二（ep14 v12）：兜底版无条件继承上一版段级方案，而那份是契约升级前的，
  // 缺 kind/propsOnScreen/shotFunction/cutType → 新门禁必然判 9 个 error → 永不采用 → 死循环。
  // 所以继承要过契约体检：合格的原样沿用，不合格的丢掉并留痕。
  const fallback = readFileSync(path.join(root, 'src/services/director-plan-fallback.ts'), 'utf-8')
  assert.match(fallback, /inheritedSegmentLabels/, '兜底版必须继承段级方案并留痕')
  assert.match(fallback, /auditSegmentPlanContract\(/, '继承前必须做契约体检')
  assert.match(fallback, /plan\.segmentPlans = audit\.compatible/, '只有通过体检的段才写进新计划')
  assert.match(fallback, /droppedSegmentPlans/, '丢掉的段必须留痕，说明是哪一段、缺什么')
  assert.match(fallback, /validLabels\.has\(/, '剧本改过的段不继承，避免留下过期方案')
})

test('不合格的段只丢自己，不连累已产出的段', () => {
  // 回归 ep14：S01/S02 的导演岗返回不含 JSON、S03 两岗都成功，却因为「本次有 error」
  // 把 S03 一起丢掉——三段互相拖累，等于白跑两段的钱。
  // 现在的口径：内容错误只剔除那一段，其它合格的段照常落库；剔除前先带条目自修一次。
  const automation = readFileSync(path.join(root, 'src/services/director-segment-automation.ts'), 'utf-8')
  assert.match(automation, /const ownErrorsOf = \(value: ProduceSegmentPlanResult\)/, '必须逐段判定自身是否合格')
  assert.match(automation, /const ownErrors = ownErrorsOf\(result\)/, '剔除前要取这一段自己的错误')
  assert.match(automation, /ruleId: 'D1-SEG-REJECTED'/, '被剔除的段要留痕，说明是哪一段、为什么')
  assert.match(automation, /action: '按提示修正后重做该段'/, '剔除后要给出可执行的下一步')
  assert.match(automation, /repairRequirements/, '自修一次必须把门禁条目写回任务书')
  assert.ok(!/if \(blockingIssues\.length\)/.test(automation), '不得再有「整批不落库」的闸门')
})

test('单段失败只记 issue，不中断其它段', () => {
  const automation = readFileSync(path.join(root, 'src/services/director-segment-automation.ts'), 'utf-8')
  const start = automation.indexOf('const attempt = (repairRequirements')
  assert.ok(start > 0, '必须能找到单段尝试入口')
  const body = automation.slice(start, start + 1200)
  assert.match(body, /ruleId: 'D1-SEG-FAILED'/, '失败必须记成 issue')
  assert.match(body, /return null/, '失败只让这一段返回空')
  assert.match(body, /if \(!result\) continue/, '失败后继续下一段，不得 return')
})
