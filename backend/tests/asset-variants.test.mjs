/**
 * 资产包与分镜参考素材覆盖回归。
 *
 * 锁定六件事：
 * 1. 变体解析的**回退是硬规则**：未指定 / 变体不存在 / 变体已删 / 不属于该主体 / 图缺失，一律回退主资产且给出原因；
 * 2. 资产包只换「同一主体的哪张图」，不改变在场、道具与画外判定；
 * 3. 画外人物的**变体图同样被剔除**（否则模型会把他画进画面）；
 * 4. 落镜重建绑定不会抹掉人工覆盖（reference_overrides 不在落镜写入字段里）；
 * 5. 覆盖是整体替换语义，非法输入被拒且不落库；
 * 6. 主资产永远存在：删主资产被拒、设主资产会同步主体 image_url。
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
const variantsUrl = pathToFileURL(path.join(root, 'src/services/asset-variants.ts')).href
const resolveUrl = pathToFileURL(path.join(root, 'src/services/storyboard-reference-resolve.ts')).href
const applyUrl = pathToFileURL(path.join(root, 'src/services/storyboard-plan-apply.ts')).href

function runTs(script) {
  // .mts 后缀：临时目录没有 package.json，tsx 会按 CJS 处理，db/index.ts 的 top-level await 会失败。
  const tmp = path.join(os.tmpdir(), `asset-variants-${Date.now()}-${Math.random().toString(16).slice(2)}.mts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 }))
  } finally {
    fs.unlinkSync(tmp)
  }
}

/** 纯函数部分：不需要数据库，直接验解析与序列化口径。 */
const script = `
import { parseReferenceOverrides, serializeReferenceOverrides, parseAttributes, assetKey } from ${JSON.stringify(variantsUrl)}
import { validateReferenceOverrides } from ${JSON.stringify(resolveUrl)}

const out = {}

// 覆盖解析：脏输入必须退化成「无覆盖」，绝不抛错
out.emptyNull = parseReferenceOverrides(null)
out.emptyBad = parseReferenceOverrides('{not json')
out.emptyArray = parseReferenceOverrides('[1,2]')
out.parseOk = parseReferenceOverrides(JSON.stringify({
  variants: { 'character:12': 34, 'scene:5': 7, 'bogus:1': 2, 'character:13': 'x' },
  replacements: {
    'character:12': { kind: 'character', asset_id: 15 },
    'scene:5': { kind: 'weird', asset_id: 9 },
    'prop:3': { kind: 'prop', asset_id: 0 },
  },
  pinned: [
    { kind: 'character', asset_id: 12, variant_id: 34, url: 'a.png', name: '陈烬·童年' },
    { kind: 'weird', url: 'b.png' },
    { kind: 'prop', url: '' },
    null,
  ],
}))
out.serializeEmpty = serializeReferenceOverrides({ variants: {}, pinned: [] })
out.serializeRound = serializeReferenceOverrides(parseReferenceOverrides(JSON.stringify({ variants: { 'character:1': 2 }, pinned: [{ kind: 'custom', url: 'x.png' }] })))
out.attributes = parseAttributes('{"age":"童年","outfit":"冬装","empty":"","bad":1}')
out.attributesBad = parseAttributes('nope')
out.key = assetKey('character', 12)

// 校验：非法覆盖必须被拒
out.validateOk = validateReferenceOverrides(parseReferenceOverrides(JSON.stringify({ variants: { 'character:12': 34 }, pinned: [{ kind: 'custom', url: 'a.png' }] })))
out.validateBadKind = validateReferenceOverrides(parseReferenceOverrides(JSON.stringify({ variants: { 'bogus:1': 2 } })))
out.validateBadId = validateReferenceOverrides(parseReferenceOverrides(JSON.stringify({ variants: { 'character:0': 2 } })))
out.validateDupPinned = validateReferenceOverrides(parseReferenceOverrides(JSON.stringify({ pinned: [{ kind: 'custom', url: 'a.png' }, { kind: 'custom', url: 'a.png' }] })))
out.validateEmptyUrl = validateReferenceOverrides(parseReferenceOverrides(JSON.stringify({ pinned: [{ kind: 'custom', url: '' }] })))
out.validateBadReplacement = validateReferenceOverrides(parseReferenceOverrides(JSON.stringify({ replacements: {
  'bogus:1': { kind: 'character', asset_id: 2 },
  'character:3': { kind: 'weird', asset_id: 2 },
  'character:4': { kind: 'character', asset_id: 0 },
} })))
out.serializeReplacement = serializeReferenceOverrides({ variants: {}, pinned: [], replacements: { 'scene:8': { kind: 'scene', asset_id: 9 } } })

console.log(JSON.stringify(out))
`

const result = runTs(script)

test('覆盖解析对脏输入一律退化成无覆盖，不抛错', () => {
  for (const key of ['emptyNull', 'emptyBad', 'emptyArray']) {
    assert.deepEqual(result[key], { variants: {}, pinned: [], replacements: {} }, `${key} 应为空覆盖`)
  }
})

test('覆盖解析保留合法项、丢弃非法项', () => {
  const parsed = result.parseOk
  // 解析层只做「值是合法正整数」过滤：非法变体 id（'x'）被丢弃。
  // 资产类型是否合法由 validateReferenceOverrides 把关（见下一条），两层职责分开。
  assert.equal(parsed.variants['character:12'], 34)
  assert.equal(parsed.variants['scene:5'], 7)
  assert.ok(!('character:13' in parsed.variants), '非法变体 id 必须被丢弃')
  // 未知 kind 解析层保留原样，但必须被校验层拒绝
  assert.equal(parsed.variants['bogus:1'], 2)
  // 钉图：未知 kind 退成 custom；空 url 与 null 保留给校验层拒绝（解析层不静默丢弃）
  assert.equal(parsed.pinned.length, 3)
  assert.equal(parsed.pinned[0].name, '陈烬·童年')
  assert.equal(parsed.pinned[0].variant_id, 34)
  assert.equal(parsed.pinned[1].kind, 'custom')
  assert.equal(parsed.pinned[1].url, 'b.png')
  assert.equal(parsed.pinned[2].url, '', '空 url 必须留到校验层拒绝，不能静默丢弃')
  // 替换素材：合法项正常解析，非法项保留给校验层拒绝（不能静默丢弃）
  assert.deepEqual(parsed.replacements['character:12'], { kind: 'character', asset_id: 15 })
  assert.deepEqual(parsed.replacements['scene:5'], { kind: 'weird', asset_id: 9 })
  assert.deepEqual(parsed.replacements['prop:3'], { kind: 'prop', asset_id: 0 })
})

test('替换素材写入序列化并接受校验', () => {
  assert.deepEqual(JSON.parse(result.serializeReplacement).replacements, {
    'scene:8': { kind: 'scene', asset_id: 9 },
  })
  assert.equal(result.validateBadReplacement.length, 3, '三类非法替换项各报一条')
  assert.ok(result.validateBadReplacement.some(message => message.includes('替换素材的原引用无效')))
  assert.ok(result.validateBadReplacement.some(message => message.includes('替换素材类型无效')))
  assert.ok(result.validateBadReplacement.some(message => message.includes('替换素材编号无效')))
})

test('空覆盖序列化为 null（不写脏 JSON）', () => {
  assert.equal(result.serializeEmpty, null)
  const round = JSON.parse(result.serializeRound)
  assert.deepEqual(round.variants, { 'character:1': 2 })
  assert.equal(round.pinned[0].url, 'x.png')
})

test('变体属性只保留非空字符串值', () => {
  assert.deepEqual(result.attributes, { age: '童年', outfit: '冬装' })
  assert.deepEqual(result.attributesBad, {})
  assert.equal(result.key, 'character:12')
})

test('非法覆盖被校验拒绝，合法覆盖通过', () => {
  assert.deepEqual(result.validateOk, [])
  assert.ok(result.validateBadKind.length > 0, '未知资产类型必须被拒')
  assert.ok(result.validateBadId.length > 0, '非法资产编号必须被拒')
  assert.ok(result.validateDupPinned.length > 0, '重复钉图必须被拒')
  assert.ok(result.validateEmptyUrl.length > 0, '空 url 钉图必须被拒')
})

test('落镜不会抹掉人工参考素材覆盖', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/storyboard-plan-apply.ts'), 'utf-8')
  // 覆盖列既不能出现在落镜 insert 的字段清单里，也不能被 update 清空。
  assert.ok(!/referenceOverrides\s*[:=]/.test(src), '落镜不得写入 reference_overrides（会抹掉人工覆盖）')
  assert.ok(!/reference_overrides/.test(src), '落镜不得触碰 reference_overrides 列')
})

test('落镜清空重建绑定时不影响覆盖列（覆盖与绑定解耦）', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/storyboard-plan-apply.ts'), 'utf-8')
  // 绑定重建仍然存在（保证计划重跑能刷新人物/道具），但覆盖列不在其中。
  assert.match(src, /delete\(schema\.storyboardCharacters\)/, '绑定重建逻辑不应被改动')
  assert.match(src, /delete\(schema\.storyboardProps\)/, '绑定重建逻辑不应被改动')
})

test('变体解析模块强制回退主资产', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/asset-variants.ts'), 'utf-8')
  // 回退分支必须存在，且覆盖「不存在 / 不属于该主体 / 图缺失」三种情况。
  assert.match(src, /所选变体已不存在或不属于该资产，已回退主资产/)
  assert.match(src, /没有图片，已回退主资产/)
  // 变体查询必须同时限定 kind + assetId + 未删除，防止串到别的资产。
  assert.match(src, /eq\(schema\.assetVariants\.assetKind, input\.kind\)/)
  assert.match(src, /eq\(schema\.assetVariants\.assetId, input\.assetId\)/)
  assert.match(src, /isNull\(schema\.assetVariants\.deletedAt\)/)
})

test('画外人物的变体图同样被剔除', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/video-reference-guide.ts'), 'utf-8')
  const fn = src.slice(src.indexOf('export async function filterOffscreenCharacterReferences'))
  assert.match(fn, /assetVariants/, '画外过滤必须查资产包变体')
  assert.match(fn, /eq\(schema\.assetVariants\.assetKind, 'character'\)/)
  assert.match(fn, /eq\(schema\.assetVariants\.assetId, row\.id\)/)
})

test('主资产不可删除，且设主资产会同步主体图片', () => {
  const src = fs.readFileSync(path.join(root, 'src/routes/assetVariants.ts'), 'utf-8')
  assert.match(src, /主资产不能移除/, '必须拒绝删除主资产')
  // 设为主资产时必须同步主体 image_url，否则未指定变体的镜头会继续用旧图。
  assert.match(src, /schema\.characters\)\.set\(\{ imageUrl: promoted\.imageUrl/)
  assert.match(src, /schema\.scenes\)\.set\(\{ imageUrl: promoted\.imageUrl/)
  assert.match(src, /schema\.props\)\.set\(\{ imageUrl: promoted\.imageUrl/)
})

test('手动新增的变体默认不是主资产', () => {
  const src = fs.readFileSync(path.join(root, 'src/routes/assetVariants.ts'), 'utf-8')
  const post = src.slice(src.indexOf("app.post('/:kind/:id'"), src.indexOf("app.put('/:kind/:id/:variantId'"))
  assert.match(post, /isPrimary: false/, '手动新增不得自动成为主资产')
})
