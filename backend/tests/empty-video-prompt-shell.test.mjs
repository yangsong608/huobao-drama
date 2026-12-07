/**
 * 空壳视频提示词回归。
 *
 * 真实故障（ep14「庙会」/ S01-02、S01-03）：
 * 用户点开一个「还没有定稿」的镜头，分镜编辑器在提示词为空时会渲染出
 *   出场人物：无｜场景：未指定
 *   0-3.8秒：
 * 这份空壳长度非零（21 字），旧校验只判「非空」：
 *   1. 前端 emitPrompt() 无条件 scheduleAutoSave()，打开看一眼就 commit；
 *   2. 后端 manualEditStoryboard 收下并写成 status='approved' 的定稿；
 *   3. startVideoPromptBatch 用全库 approved 集合排除「已完成」的镜，
 *      于是这两镜被永久跳过——用户再点多少次「生成视频提示词」都不会碰它们。
 *
 * 修法：空壳必须当场拒收；批量生成只认「当前计划版本 + 有实质内容」的定稿。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

const sanitizeModule = moduleUrl('src/services/video-prompt-sanitize.ts')

function runTs(name, code) {
  const file = path.join(root, 'tmp', `empty-prompt-${name}.ts`)
  const wrapped = `import { hasSubstantiveVideoPrompt } from ${JSON.stringify(sanitizeModule)}\n${code}`
  execFileSync(process.execPath, [tsxCli, file], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
  return file
}

// ep14 库里真实落下的两条空壳（rev 45 / rev 46），原样照抄。
const REAL_SHELLS = [
  '出场人物：无｜场景：未指定\n0-3.8秒：',
  '出场人物：无｜场景：未指定\n0-13.8秒：',
]

test('真实空壳（ep14 rev 45/46）必须判为没有实质内容', () => {
  const out = execFileSync(process.execPath, [
    tsxCli, '-e',
    `import { hasSubstantiveVideoPrompt } from ${JSON.stringify(sanitizeModule)};
     const shells = ${JSON.stringify(REAL_SHELLS)};
     console.log(JSON.stringify(shells.map(hasSubstantiveVideoPrompt)))`,
  ], { encoding: 'utf-8' })
  assert.deepEqual(JSON.parse(out.trim()), [false, false],
    '空壳只有标签与空时间帧，不能算有内容')
})

test('有真实画面描述的提示词必须判为有实质内容', () => {
  const out = execFileSync(process.execPath, [
    tsxCli, '-e',
    `import { hasSubstantiveVideoPrompt } from ${JSON.stringify(sanitizeModule)};
     const cases = {
       aiBracket: '【信息头】S01-01｜wide eye_level static｜时长 2 秒\\n【画面调度】固定机位，远景\\n【时间帧】\\n0-2秒：晚霞铺开\\n【负面约束】不得出现字幕',
       manual: '出场人物：陆昭｜场景：沟沿\\n0-3秒：陆昭半跪抬眼',
       onlyCast: '出场人物：陆昭',
       onlyScene: '场景：沟沿',
       onlyTimeText: '0-3.8秒：陆昭抬眼',
       empty: '',
       blank: '   \\n  ',
       placeholderEn: 'Characters: None｜Scene: Unspecified\\n0-3s：',
       placeholderJa: '登場人物：なし｜シーン：未指定',
       sectionOnly: '【时间帧】',
     };
     console.log(JSON.stringify(Object.fromEntries(Object.entries(cases).map(([k, v]) => [k, hasSubstantiveVideoPrompt(v)]))))`,
  ], { encoding: 'utf-8' })
  const result = JSON.parse(out.trim())
  assert.equal(result.aiBracket, true, 'AI 方括号定稿必须算有内容')
  assert.equal(result.manual, true, '人工稿必须算有内容')
  assert.equal(result.onlyCast, true, '只写出场人物也算有内容')
  assert.equal(result.onlyScene, true, '只写场景也算有内容')
  assert.equal(result.onlyTimeText, true, '时间帧里有文字必须算有内容')
  assert.equal(result.empty, false)
  assert.equal(result.blank, false)
  assert.equal(result.placeholderEn, false, '英文占位值同样不算内容')
  assert.equal(result.placeholderJa, false, '日文占位值同样不算内容')
  assert.equal(result.sectionOnly, false, '只有分区标题不算内容')
})

test('人工修订拒收空壳，不写定稿', () => {
  const source = readFileSync(path.join(root, 'src/services/storyboard-manual-edit.ts'), 'utf-8')
  assert.match(source, /hasSubstantiveVideoPrompt/, '必须引入实质内容判定')
  assert.match(source, /if \(!hasSubstantiveVideoPrompt\(sanitized\)\) \{/, '空壳必须当场拦下')
  assert.match(source, /不能保存为定稿/, '报错文案要说明原因')
  // 拒收必须发生在写修订之前：判定在 insert 之前。
  const guardAt = source.indexOf('if (!hasSubstantiveVideoPrompt(sanitized))')
  const insertAt = source.indexOf('tx.insert(schema.videoPromptRevisions)')
  assert.ok(guardAt > 0 && insertAt > guardAt, '空壳判定必须早于写入修订')
})

test('批量生成不被空壳骗过，且只认当前计划版本的定稿', () => {
  const source = readFileSync(path.join(root, 'src/services/video-prompts.ts'), 'utf-8')
  assert.match(source, /hasSubstantiveVideoPrompt/, '必须引入实质内容判定')
  // 旧实现：全库 approved 的 storyboardId 集合，不分计划版本、也不看内容。
  assert.doesNotMatch(
    source,
    /const approvedIds = new Set\(db\.select\(\{ storyboardId: schema\.videoPromptRevisions\.storyboardId \}\)/,
    '不得再用「全库 approved 集合」判定已完成',
  )
  assert.match(source, /approved\.planId !== row\.planId \|\| approved\.planVersion !== row\.planVersion/,
    '定稿必须属于当前计划版本')
  assert.match(source, /approved\.planShotId !== row\.planUnitId/, '定稿必须属于当前计划镜')
  assert.match(source, /return hasSubstantiveVideoPrompt\(approved\.prompt\)/, '空壳不算已完成')
})

test('编辑器：无真实编辑不得自动保存，也不得 commit', () => {
  const source = readFileSync(path.join(root, '..', 'frontend', 'app', 'components', 'PromptSectionEditor.vue'), 'utf-8')
  assert.match(source, /if \(dirty\.value\) scheduleAutoSave\(\)/,
    'emitPrompt 只有在真实编辑后才允许排自动保存')
  assert.match(source, /function commitAll\(\) \{[\s\S]{0,200}?if \(!dirty\.value\) return/,
    'commitAll 必须二次校验 dirty')
  // 真实按钮操作必须先标记脏，否则会被二次兜底误挡。（源文件是 CRLF，用 \s* 兼容换行。）
  const buttonCommits = source.match(/[ \t]*markDirty\(\)\s*commitAll\(\)/g) || []
  assert.ok(buttonCommits.length >= 5, `按钮操作必须先 markDirty（当前 ${buttonCommits.length} 处）`)
})
