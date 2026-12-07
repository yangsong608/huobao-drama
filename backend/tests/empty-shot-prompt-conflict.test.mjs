/**
 * 空镜提示词自相矛盾 + 重试熔断回归。
 *
 * 真实故障（ep14「庙会」/ S01-01）：
 * 该镜是空镜（castOnScreen=[]，castOffScreen=[9,8] 即吕小鱼/吕树），但 D1 段级方案的
 * 站位表是**段级**的，同段所有镜共用一份，里面写着「吕小鱼：画面近处／吕树：画面近处」。
 * 分镜层原样写进提示词的【画面调度·合同】，于是同一份稿子同时：
 *   - 要求「吕小鱼、吕树在画面近处」（正面描述）
 *   - 禁止「吕小鱼、吕树入画」（负面约束）
 * 模型照前者画，验收按后者判 fail，连续重生成 6 次（1074→1086）都是同一个结果。
 *
 * 三个缺陷：
 *   1. 空镜的纵深行没有剔除画外具名角色；
 *   2. 验收把合同正面要求的环境群众（远景行人）也算成「人物在场」违规；
 *   3. 重试计数没落库（createTask 白名单丢弃），MAX_AUTO_REGENERATE 形同虚设。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

const promptsModule = moduleUrl('src/services/video-prompts.ts')

test('空镜的纵深行必须剔除画外具名角色，保留道具与群众', () => {
  // 必须写成 .ts 文件执行：db/index.ts 用了 top-level await，tsx -e 走 CJS 会失败。
  // 直接用 ep14 的真实分镜（id 520 空镜 / 521 有画内人物）验证，不造假数据：
  // 剔除依据是 storyboard_characters 绑定关系，只有真实库里的行才对得上。
  const file = path.join(root, 'tmp', 'empty-shot-staging.ts')
  writeFileSync(file, `
import { ensureCameraContractLine } from ${JSON.stringify(promptsModule)}
import { db, schema } from ${JSON.stringify(moduleUrl('src/db/index.ts'))}
import { eq } from 'drizzle-orm'

const APP_DB = 'C:/Users/Administrator/AppData/Roaming/HuobaoDrama/data/huobao.sqlite3'
const rows = db.select().from(schema.storyboards)
  .where(eq(schema.storyboards.episodeId, 14)).all()
const empty = rows.find(row => row.id === 520)
const withCast = rows.find(row => row.id === 521)
if (!empty || !withCast) {
  console.log(JSON.stringify({ skipped: true }))
} else {
  console.log(JSON.stringify({
    skipped: false,
    emptyLine: ensureCameraContractLine('【画面调度】固定机位', empty),
    castLine: ensureCameraContractLine('【画面调度】固定机位', withCast),
    emptyStaging: empty.stagingJson,
    emptyCastOn: empty.castOnScreen,
    emptyCastOff: empty.castOffScreen,
  }))
}
`)
  const out = execFileSync(process.execPath, [tsxCli, file], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] })
  unlinkSync(file)
  const lines = out.trim().split('\n')
  const result = JSON.parse(lines[lines.length - 1])
  if (result.skipped) {
    // 打包应用的库不可用时（本测试跑在开发库上）跳过，不做假断言。
    console.log('skip: ep14 分镜不在当前库')
    return
  }
  const { emptyLine, castLine } = result

  assert.ok(!emptyLine.includes('吕小鱼'), `空镜纵深不得出现画外角色吕小鱼：${emptyLine}`)
  assert.ok(!emptyLine.includes('吕树'), `空镜纵深不得出现画外角色吕树：${emptyLine}`)
  assert.ok(emptyLine.includes('糖葫芦车'), '空镜必须保留道具主体的纵深')
  assert.ok(emptyLine.includes('路人年轻人'), '空镜必须保留远景群众')

  // 有画内人物的镜不能被误伤：纵深必须原样保留。
  assert.ok(castLine.includes('吕小鱼'), `有画内人物的镜必须保留纵深：${castLine}`)
  assert.ok(castLine.includes('吕树'), '有画内人物的镜必须保留纵深')
})

test('空镜剔除依据是本集全部角色名，不用 cast_off_screen 也不用绑定关系', () => {
  const source = readFileSync(path.join(root, 'src/services/video-prompts.ts'), 'utf-8')
  // 只看 ensureCameraContractLine 函数体：文件别处（参考图卫生）合法使用 storyboardCharacters。
  const start = source.indexOf('export function ensureCameraContractLine')
  assert.ok(start > 0, '必须能找到该函数')
  const body = source.slice(start, source.indexOf('\nexport function', start + 10))
  // 判据必须是「本集全部角色」：cast_off_screen 是落镜时从 screenLeft/screenRight 自由文本里
  // 「捞」出来的，捞不到的具名角色就不在里面——实测 ep14 S01-01 只捞到吕小鱼、吕树，
  // 段级站位表里的糖葫芦老板、路人年轻人同样不在画面内却留在纵深行，模型据此把人画进空镜。
  assert.doesNotMatch(body, /castOffScreenIds/, '不得再用 cast_off_screen：那张表可能不全')
  assert.match(body, /from\(schema\.characters\)/, '必须取本集角色名单（完备）')
  assert.match(body, /excludeNames: offScreenNames/, '必须把画外角色名传给纵深编译器')
  assert.doesNotMatch(body, /from\(schema\.storyboardCharacters\)/,
    '不得用绑定关系：空镜按设计不绑角色（ep14 S01-01 绑定为空），用它剔除不掉任何东西')
  // 屏幕左右与轴线同理：空镜里写「吕小鱼（近处偏左）」等于要求模型把她摆到画左。
  assert.match(body, /screenLeft: \[\], screenRight: \[\]/, '空镜不得写人物屏幕方位')
  assert.match(body, /空镜无人物关系轴线/, '空镜不得写人物关系轴线')
})

test('验收口径：空镜只禁具名角色，环境群众不算违规', () => {
  const acceptance = readFileSync(path.join(root, 'src/services/storyboard-acceptance.ts'), 'utf-8')
  assert.match(acceptance, /本镜为空镜：具名角色/, '合同描述必须区分空镜')
  assert.match(acceptance, /环境群众[\s\S]{0,80}不算「人物在场」违规/, '必须写明群众不算违规')
  assert.match(acceptance, /空镜（合同写明「本镜为空镜」）只判具名角色是否入画/, '判定规则必须同步')

  const preflight = readFileSync(path.join(root, 'src/services/storyboard-visual-preflight.ts'), 'utf-8')
  assert.match(preflight, /本镜为空镜：具名角色/, '视觉预检必须用同一口径')
})

test('重试计数必须落库（createTask 白名单不透传就会丢）', () => {
  const generation = readFileSync(path.join(root, 'src/services/generation.ts'), 'utf-8')
  assert.match(generation, /validation_auto_retry_count/, '单任务计数必须透传落库')
  assert.match(generation, /validation_prompt_retry_count/, '跨任务计数必须透传落库')
  assert.match(generation, /validation_auto_retry_count\?: number/, '类型必须声明')
  assert.match(generation, /validation_prompt_retry_count\?: number/, '类型必须声明')
  // 必须真的写进 createTask 的 params 对象里，而不是只在注释里提到。
  const createTaskAt = generation.indexOf("const id = await createTask('video'")
  const seedAt = generation.indexOf('seed: params.seed', createTaskAt)
  const retryAt = generation.indexOf('validation_auto_retry_count: params.validation_auto_retry_count', seedAt)
  assert.ok(createTaskAt > 0 && seedAt > createTaskAt && retryAt > seedAt,
    '计数必须写在 createTask 的 params 白名单里')
})

test('同一提示词反复不达标：不再自动重试，改为提示先修提示词', () => {
  const validation = readFileSync(path.join(root, 'src/services/post-generation-validation.ts'), 'utf-8')
  // 自动重试链已移除：旧实现按 promptHash 累计并自动重出，用户会拿到多个视频且反复计费。
  assert.doesNotMatch(validation, /MAX_AUTO_REGENERATE_PER_PROMPT/, '不应再有自动重试上限逻辑')
  assert.doesNotMatch(validation, /regenerate\s*:/, '不应注入重生成函数')
  assert.doesNotMatch(validation, /forceNew:\s*true/, '不应自己造重生成参数')
  // 冲突提示必须指向「修提示词」，否则用户只会反复点重生成。
  assert.match(validation, /多次不达标请先修正提示词或合同/, '提示语必须指向修正提示词')
})
