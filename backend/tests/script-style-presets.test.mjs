/**
 * 剧本风格档位（主风格 + 可叠加小风格）与风格校验回归。
 *
 * 锁定五件事：
 * 1. 主风格只有喜剧/逆袭/悬疑/恐怖四种，小风格可叠加且上限 3 种；
 * 2. 默认不注入（项目未选择时行为不变），存量 genre 不因风格重排而改变；
 * 3. 不规定画幅：字段与文案都不出现横屏/竖屏；
 * 4. 风格校验只产出 warning，能识别单元缺失、单句超长、单元超预算、开场无对白、无动作行；
 * 5. D0 注入骨架层（不含台词硬指标），D1 不注入；所有初稿改写入口都注入。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const presetsUrl = pathToFileURL(path.join(root, 'src/services/script-style-presets.ts')).href
const formatUrl = pathToFileURL(path.join(root, 'src/services/script-format.ts')).href

function runTs(script) {
  // 临时脚本放系统临时目录，避免在 tests/ 里堆积 .tmp-* 残留。
  const tmp = path.join(os.tmpdir(), `script-style-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }))
  } finally {
    fs.unlinkSync(tmp)
  }
}

const good = `## S01 | 内景 · 窄屋 | 夜

### U01 | 功能：立欲望 | 情绪：馋 → 算计

△ 暖黄灯下，玻璃罩里的糖葫芦泛亮。
吕小鱼（笃定）：吕树，我要吃糖葫芦，夹核桃的那种。
△ 吕树低头看她，喉结动了一下。

### U02 | 功能：反击 | 情绪：得意 → 挂不住

吕小鱼（平静）：你昨天才说学费绰绰有余！
△ 吕树的脸当时就黑了。
吕树（咬牙）：少看点爱情肥皂剧行不行？
`

const noUnit = good.replace(/### U0\d \| [^\n]*\n/g, '')
const longLine = good.replace('吕树，我要吃糖葫芦，夹核桃的那种。', '吕树，我要吃糖葫芦，夹核桃的那种，要最大最亮的那一串，签子上的果子一颗都不能少，少一颗我今天就不走了。')
const overBudget = good.replace('少看点爱情肥皂剧行不行？', '少看点爱情肥皂剧行不行？你昨天到底是怎么跟我说的，学费绰绰有余是不是你自己亲口说的，现在又来赖账，你今天必须把这话给我说清楚。')
const noDialogueFirstUnit = good.replace('吕小鱼（笃定）：吕树，我要吃糖葫芦，夹核桃的那种。', '△ 吕小鱼拽住吕树的衣袖。')
const noAction = `## S01 | 内景 · 窄屋 | 夜

### U01 | 功能：立欲望 | 情绪：馋

吕小鱼（笃定）：吕树，我要吃糖葫芦。
吕树（咬牙）：不行。
`
const unitWithSeconds = good.replace('### U01 | 功能：立欲望', '### U01 | 0-15秒 | 功能：立欲望')

const script = `
  import { SCRIPT_MAIN_STYLES, SCRIPT_SUB_STYLES, MAX_SUB_STYLES, getScriptSubStyle, readScriptStyleSelection, resolveScriptStyle, renderScriptStyleBrief, renderScriptStyleSkeleton, validateScriptStyle } from ${JSON.stringify(presetsUrl)}
  import { validateFormattedScript } from ${JSON.stringify(formatUrl)}

  const pick = (main, subs = []) => resolveScriptStyle({ metadata: JSON.stringify({ scriptStyleMain: main, scriptStyleSubs: subs }) })
  const comeback = pick('comeback')
  const rules = (text, resolved) => validateScriptStyle(text, resolved).map(issue => issue.ruleId)
  const subIdsOf = (genre) => resolveScriptStyle({ genre }).subs.map(item => item.id)
  // 同一关键词不得同时属于两个小风格，否则一个题材会自动叠加两个小风格。
  const keywordOwner = new Map()
  const duplicatedKeywords = []
  for (const item of SCRIPT_SUB_STYLES) {
    for (const keyword of item.genreKeywords) {
      if (keywordOwner.has(keyword)) duplicatedKeywords.push(\`\${keyword}：\${keywordOwner.get(keyword)}/\${item.id}\`)
      else keywordOwner.set(keyword, item.id)
    }
  }
  const out = {
    mainIds: SCRIPT_MAIN_STYLES.map(item => item.id),
    subIds: SCRIPT_SUB_STYLES.map(item => item.id),
    maxSubs: MAX_SUB_STYLES,
    newSubLabels: ['transmigration', 'deduction', 'apocalypse', 'wasteland', 'interstellar', 'expedition'].map(id => getScriptSubStyle(id)?.label || null),
    mysteryIsMainNotSub: { main: SCRIPT_MAIN_STYLES.some(item => item.id === 'mystery'), sub: SCRIPT_SUB_STYLES.some(item => item.id === 'mystery' || item.label === '悬疑') },
    duplicatedKeywords,
    genreApocalypse: subIdsOf('恐怖末世'),
    genreWasteland: subIdsOf('逆袭废土'),
    genreInterstellar: subIdsOf('恐怖科幻星际'),
    genreTransmigration: subIdsOf('逆袭穿越'),
    genreDeduction: subIdsOf('悬疑推理'),
    genreExpedition: subIdsOf('喜剧探险'),
    explicitNewSubs: pick('comedy', ['apocalypse', 'wasteland', 'interstellar']).subs.map(item => item.id),
    briefWithNewSubs: renderScriptStyleBrief(pick('horror', ['apocalypse', 'wasteland'])),
    aspectKeys: SCRIPT_MAIN_STYLES.map(item => Object.keys(item).filter(key => /aspect/i.test(key)).join(',')),
    aspectText: JSON.stringify(SCRIPT_MAIN_STYLES) + JSON.stringify(SCRIPT_SUB_STYLES),
    comeback: { maxCharsPerLine: comeback.main?.maxCharsPerLine, charsPerSecond: comeback.main?.charsPerSecond, hookBeats: comeback.main?.hookBeats, unitSeconds: comeback.main?.unitSeconds },
    legacyIds: ['vertical_shuang', 'horizontal_suspense', 'short_15s', 'healing_daily'].map(id => resolveScriptStyle({ metadata: JSON.stringify({ scriptStylePreset: id }) }).main?.id || null),
    existingGenres: ['宋史·市井商战', '异世、穿越、流浪', '古风', '武侠'].map(genre => resolveScriptStyle({ genre }).main?.id || null),
    stackedSubs: pick('mystery', ['rebirth', 'ancient']).subs.map(item => item.id),
    unknownSubsDropped: pick('comedy', ['rebirth', '不存在', 'family']).subs.map(item => item.id),
    overLimitSubs: pick('comedy', ['rebirth', 'family', 'scifi', 'wuxia']).subs.length,
    newFieldWins: resolveScriptStyle({ metadata: JSON.stringify({ scriptStylePreset: 'vertical_shuang', scriptStyleMain: 'horror' }) }).main?.id || null,
    inferred: resolveScriptStyle({ genre: '悬疑推理' }).inferred,
    noneOff: resolveScriptStyle({ genre: '悬疑', metadata: JSON.stringify({ scriptStyleMain: 'none' }) }).main?.id || null,
    emptyNull: [resolveScriptStyle({})?.main?.id || null, resolveScriptStyle(null)?.main?.id || null],
    selectionExplicit: readScriptStyleSelection(JSON.stringify({ scriptStyleMain: 'comedy', scriptStyleSubs: ['rebirth'] })),
    selectionNone: readScriptStyleSelection(JSON.stringify({ scriptStyleMain: 'none' })),
    selectionEmpty: readScriptStyleSelection(null),
    selectionLegacy: readScriptStyleSelection(JSON.stringify({ scriptStylePreset: 'vertical_shuang' })),
    brief: renderScriptStyleBrief(comeback),
    skeleton: renderScriptStyleSkeleton(pick('horror', ['scifi'])),
    skeletonEmpty: renderScriptStyleSkeleton(pick('none')),
    good: rules(${JSON.stringify(good)}, comeback),
    nonUnitOk: rules(${JSON.stringify(noUnit)}, comeback),
    noUnit: rules(${JSON.stringify(noUnit)}, pick('comedy', ['unit_15s'])),
    longLine: rules(${JSON.stringify(longLine)}, comeback),
    overBudget: rules(${JSON.stringify(overBudget)}, pick('comeback', ['unit_15s'])),
    noDialogueFirstUnit: rules(${JSON.stringify(noDialogueFirstUnit)}, pick('comeback', ['unit_15s'])),
    noAction: rules(${JSON.stringify(noAction)}, comeback),
    unitSubRequiresHeader: rules(${JSON.stringify(noUnit)}, pick('comedy', ['unit_15s'])),
    severities: validateScriptStyle(${JSON.stringify(noUnit)}, pick('comedy', ['unit_15s'])).map(issue => issue.severity),
    formatGood: validateFormattedScript(${JSON.stringify(good)}),
    formatUnitSeconds: validateFormattedScript(${JSON.stringify(unitWithSeconds)}),
  }
  console.log(JSON.stringify(out))
`

const result = runTs(script)

test('主风格只有四种：喜剧、逆袭、悬疑、恐怖', () => {
  assert.deepEqual(result.mainIds, ['comedy', 'comeback', 'mystery', 'horror'])
})

test('小风格可叠加，上限 3 种', () => {
  assert.equal(result.maxSubs, 3)
  assert.ok(result.subIds.includes('rebirth'))
  assert.ok(result.subIds.includes('unit_15s'))
  assert.deepEqual(result.stackedSubs, ['rebirth', 'ancient'])
  assert.equal(result.overLimitSubs, 3)
})

test('补齐题材外壳：穿越、推理、末世、废土、星际、探险都在小风格里', () => {
  assert.deepEqual(result.newSubLabels, ['穿越', '推理', '末世', '废土', '星际', '探险'])
  assert.deepEqual(result.explicitNewSubs, ['apocalypse', 'wasteland', 'interstellar'])
})

test('悬疑是主风格，不是小风格（不重复建档）', () => {
  assert.equal(result.mysteryIsMainNotSub.main, true)
  assert.equal(result.mysteryIsMainNotSub.sub, false)
})

test('同一题材关键词只归属一个小风格，避免一个题材自动叠加两项', () => {
  assert.deepEqual(result.duplicatedKeywords, [])
})

test('题材关键词推断：末世/废土/星际/穿越/推理/探险各自落到对应小风格', () => {
  assert.deepEqual(result.genreApocalypse, ['apocalypse'])
  assert.deepEqual(result.genreWasteland, ['wasteland'])
  assert.deepEqual(result.genreInterstellar, ['scifi', 'interstellar'])
  // 穿越已从「重生」拆出：穿越题材不再被当成重生
  assert.deepEqual(result.genreTransmigration, ['transmigration'])
  assert.ok(!result.genreTransmigration.includes('rebirth'))
  assert.deepEqual(result.genreDeduction, ['deduction'])
  assert.deepEqual(result.genreExpedition, ['expedition'])
})

test('新小风格会进注入段落', () => {
  assert.match(result.briefWithNewSubs, /叠加小风格：末世、废土/)
  assert.match(result.briefWithNewSubs, /物资与时间必须可计数/)
  assert.match(result.briefWithNewSubs, /冲突用交易条款表达/)
})

test('未知小风格 id 被丢弃，不猜测', () => {
  assert.deepEqual(result.unknownSubsDropped, ['rebirth', 'family'])
})

test('旧预设 id 仍能解析为主风格（存量 metadata 兼容）', () => {
  assert.deepEqual(result.legacyIds, ['comeback', 'mystery', 'comeback', 'comedy'])
  assert.equal(result.selectionLegacy.main, 'vertical_shuang')
})

test('新字段优先于旧字段', () => {
  assert.equal(result.newFieldWins, 'horror')
})

test('存量项目的 genre 不因风格重排而改变行为', () => {
  assert.deepEqual(result.existingGenres, [null, null, null, null])
})

test('不规定画幅：字段与文案都不出现横屏/竖屏', () => {
  assert.ok(result.aspectKeys.every(key => key === ''), `残留画幅字段：${result.aspectKeys.filter(Boolean).join(',')}`)
  assert.ok(!/9:16|16:9/.test(result.aspectText), '风格数据里出现了画幅比例')
  assert.ok(!/9:16|16:9/.test(result.brief), '注入段落里出现了画幅比例')
  assert.match(result.brief, /不要为横屏或竖屏改变写法/)
  assert.match(result.skeleton, /不要为横屏或竖屏改变写法/)
})

test('默认不注入：none 与空值都不产出段落', () => {
  assert.equal(result.noneOff, null)
  assert.deepEqual(result.emptyNull, [null, null])
  assert.equal(result.skeletonEmpty, '')
  assert.equal(result.inferred, true)
})

test('显式选择可读出三态', () => {
  assert.deepEqual(result.selectionExplicit, { main: 'comedy', subs: ['rebirth'] })
  assert.deepEqual(result.selectionNone, { main: 'none', subs: [] })
  assert.deepEqual(result.selectionEmpty, { main: null, subs: [] })
})

test('D0 骨架层只给叙事约束，不含台词硬指标', () => {
  assert.match(result.skeleton, /本集叙事风格档位/)
  assert.match(result.skeleton, /冲突形态/)
  assert.match(result.skeleton, /集尾落点/)
  assert.match(result.skeleton, /降级路径/)
  assert.ok(!/单句台词不超过|字\/秒折算/.test(result.skeleton), '骨架层不应出现台词字数与语速')
})

test('剧本层段落含台词硬指标与优先级', () => {
  assert.match(result.brief, /本集剧本风格档位/)
  assert.match(result.brief, /单句台词不超过 35 字/)
  assert.match(result.brief, /原文文风与逐字对白 > 风格档位/)
  assert.match(result.brief, /降级路径/)
})

test('合规剧本不产生风格问题', () => {
  assert.deepEqual(result.good, [])
})

test('非单元制主风格不要求单元行；叠加 15 秒单元小风格后强制要求', () => {
  // 逆袭为非单元制：没有单元行不算问题
  assert.deepEqual(result.nonUnitOk, [])
  // 叠加 15 秒单元小风格后，缺单元行必须报错
  assert.ok(result.noUnit.includes('SC-STYLE-UNIT-MISSING'))
  assert.ok(result.unitSubRequiresHeader.includes('SC-STYLE-UNIT-MISSING'))
})

test('缺单元行、单句超长、单元超预算、开场无对白、无动作行都能被识别', () => {
  assert.ok(result.longLine.includes('SC-STYLE-LINE-LEN'))
  assert.ok(result.overBudget.includes('SC-STYLE-UNIT-BUDGET'))
  assert.ok(result.noDialogueFirstUnit.includes('SC-STYLE-HOOK'))
  assert.ok(result.noAction.includes('SC-STYLE-ACTION'))
})

test('风格校验只产出 warning，不阻断保存', () => {
  assert.ok(result.severities.length > 0)
  assert.ok(result.severities.every(severity => severity === 'warning'))
})

test('单元行是合法剧本行，但带秒数区间的单元头被格式门禁拒绝', () => {
  assert.deepEqual(result.formatGood, [])
  assert.ok(result.formatUnitSeconds.some(message => message.includes('单元头写了秒数区间')))
})

test('所有初稿改写入口都注入风格段落（防止自动流水线漏注入）', () => {
  const read = (rel) => fs.readFileSync(path.join(root, 'src', rel), 'utf8')
  const agent = read('routes/agent.ts')
  const automation = read('services/automation.ts')
  for (const [name, source] of [['routes/agent.ts', agent], ['services/automation.ts', automation]]) {
    assert.match(source, /resolveScriptStyle/, `${name} 未解析风格档位`)
    assert.match(source, /renderScriptStyleBrief/, `${name} 未渲染风格段落`)
  }
  const inputLine = automation.split('\n').find(line => line.includes("renderPipelineRule('rewrite')"))
  assert.ok(inputLine, '未找到自动流水线初稿 input 构造')
  assert.match(inputLine, /styleBlock/, '自动流水线初稿 input 未拼接风格段落')
  const crew = read('services/crew-script-automation.ts')
  assert.match(crew, /scriptStyleBriefFor\(episodeId\)/)
  const crewStyleUses = crew.split('\n').filter(line => line.includes('styleBrief') || line.includes('StyleBrief'))
  assert.ok(crewStyleUses.length >= 4, `返修/接管注入点不足：${crewStyleUses.length}`)
})

test('D0 导演预演注入骨架层风格，且 D1 不注入', () => {
  const tools = fs.readFileSync(path.join(root, 'src/agents/tools/director-plan-tools.ts'), 'utf8')
  assert.match(tools, /resolveScriptStyle/, 'D0 未解析风格档位')
  assert.match(tools, /renderScriptStyleSkeleton/, 'D0 未渲染骨架层段落')
  assert.match(tools, /narrative_style/, 'D0 依据未携带风格段落')
  const guardLine = tools.split('\n').find(line => line.includes('resolveScriptStyle(drama)'))
  assert.ok(guardLine, '未找到 D0 风格守卫')
  assert.match(guardLine, /preproduction/, '风格注入未限定在 D0 阶段')
  const automation = fs.readFileSync(path.join(root, 'src/services/director-plan-automation.ts'), 'utf8')
  assert.match(automation, /narrative_style/, 'D0 任务说明未提示遵守风格段落')
})
