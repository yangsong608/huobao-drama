/**
 * 全局光影色调回归测试
 *
 * 守住两条规范：
 * 1. 【全局光影色调】先依据时间(日/夜)、场景(内/外)、天气选定一套，全片统一沿用；
 *    只写关键词，格式：色调；光线质感；光线方向；特殊光效。
 * 2. 【最高优先级规则 13】光影色调统一由全局光影色调控制，不在单个镜头内单独描述。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/global-look.ts')).href
const tmp = path.join(here, 'tests', `.tmp-look-${Date.now()}.ts`)

fs.writeFileSync(tmp, `
  import {
    TONE_WORDS, TEXTURE_WORDS, DIRECTION_WORDS, EFFECT_WORDS,
    recommendGlobalLook, normalizeGlobalLook, hasGlobalLook,
    formatGlobalLook, findPerShotLighting, GLOBAL_LOOK_RULES,
  } from '${modUrl}';

  const out = {
    tone: [...TONE_WORDS],
    texture: [...TEXTURE_WORDS],
    direction: [...DIRECTION_WORDS],
    effect: [...EFFECT_WORDS],
    // 推荐
    night: recommendGlobalLook({ time: '深夜', location: '桥心' }),
    dusk: recommendGlobalLook({ time: '黄昏', location: '山坡' }),
    dawn: recommendGlobalLook({ time: '清晨', location: '街' }),
    noon: recommendGlobalLook({ time: '正午', location: '广场' }),
    rain: recommendGlobalLook({ time: '正午', location: '街', weather: '大雨' }),
    indoor: recommendGlobalLook({ time: '未知', location: '屋内厅堂' }),
    outdoor: recommendGlobalLook({ time: '未知', location: '野外山坡' }),
    empty: recommendGlobalLook({}),
    // 归一化：词库外的值丢弃
    normalized: normalizeGlobalLook({ tone: '自定义红', texture: '柔光', direction: '顶光', effects: ['发丝光', '乱写', '发丝光'] }),
    normalizedEmpty: normalizeGlobalLook(null),
    normalizedPartial: normalizeGlobalLook({ tone: '暖金' }),
    // 格式化
    fmtFull: formatGlobalLook({ tone: '暖金', texture: '柔光', direction: '侧逆光', effects: ['发丝光', '空气感光尘'] }),
    fmtNoEffect: formatGlobalLook({ tone: '冷蓝', texture: '硬光', direction: '顶光', effects: [] }),
    fmtEmpty: formatGlobalLook({ tone: '', texture: '', direction: '', effects: [] }),
    has: hasGlobalLook({ tone: '暖金', texture: '柔光', direction: '', effects: [] }),
    hasNot: hasGlobalLook({ tone: '暖金', texture: '', direction: '', effects: [] }),
    // 逐镜光影拦截
    hit1: findPerShotLighting('光线从左侧打在他脸上'),
    hit2: findPerShotLighting('暖金光洒满整个画面'),
    hit3: findPerShotLighting('侧逆光从背后照来，勾勒出轮廓'),
    hit4: findPerShotLighting('色调偏冷，带着压迫感'),
    hit5: findPerShotLighting('发丝光勾勒出他的侧脸'),
    clean1: findPerShotLighting('他抬手把灯点亮'),
    clean2: findPerShotLighting('火光映在墙上'),
    clean3: findPerShotLighting('他站在窗前，窗外是夜色'),
    rules: [...GLOBAL_LOOK_RULES],
  };
  console.log(JSON.stringify(out));
`)

let r
try {
  const stdout = execFileSync(process.execPath, [tsxCli, tmp], { encoding: 'utf8' })
  r = JSON.parse(stdout.trim().split('\n').pop())
} finally {
  fs.unlinkSync(tmp)
}

test('词库与规范一致', () => {
  assert.deepEqual(r.tone, ['中性白', '冷白', '冷灰', '冷蓝', '暖金', '暖黄', '暖橙', '低饱和冷调', '低饱和暖调'])
  assert.deepEqual(r.texture, ['柔光', '硬光', '漫反射', '高反差硬光', '柔和散射'])
  assert.deepEqual(r.direction, ['侧逆光', '正侧光', '顶光', '底光', '蝴蝶光', '逆光剪影'])
  assert.deepEqual(r.effect, ['轮廓光', '发丝光', '边缘光', '空气感光尘', '眼神光'])
})

test('按时间/场景/天气推荐，全部落词库', () => {
  const all = [r.night, r.dusk, r.dawn, r.noon, r.rain, r.indoor, r.outdoor, r.empty]
  for (const look of all) {
    assert.ok(r.tone.includes(look.tone), `色调应在词库：${look.tone}`)
    assert.ok(r.texture.includes(look.texture), `质感应在词库：${look.texture}`)
    assert.ok(r.direction.includes(look.direction), `方向应在词库：${look.direction}`)
    for (const effect of look.effects) assert.ok(r.effect.includes(effect), `光效应在词库：${effect}`)
  }
})

test('时间与天气驱动不同推荐', () => {
  assert.equal(r.night.tone, '冷蓝', '深夜应偏冷')
  assert.equal(r.dusk.tone, '暖金', '黄昏应偏暖')
  assert.equal(r.dawn.tone, '低饱和冷调')
  assert.equal(r.rain.tone, '冷灰', '雨雪雾优先压过时间')
  assert.equal(r.indoor.texture, '柔光', '室内倾向柔光')
  assert.equal(r.outdoor.texture, '硬光', '室外倾向硬光')
})

test('词库外的值一律丢弃', () => {
  assert.equal(r.normalized.tone, '', '自定义色调应被丢弃')
  assert.equal(r.normalized.texture, '柔光')
  assert.equal(r.normalized.direction, '顶光')
  assert.deepEqual(r.normalized.effects, ['发丝光'], '乱写的光效丢弃、重复去重')
  assert.equal(r.normalizedEmpty.tone, '')
  assert.deepEqual(r.normalizedEmpty.effects, [])
  assert.equal(r.normalizedPartial.tone, '暖金')
})

test('输出格式：色调；光线质感；光线方向；特殊光效', () => {
  assert.equal(r.fmtFull, '【全局光影色调】：暖金；柔光；侧逆光；发丝光、空气感光尘')
  assert.equal(r.fmtNoEffect, '【全局光影色调】：冷蓝；硬光；顶光；无')
  assert.match(r.fmtEmpty, /未选定/)
})

test('至少选定色调与质感才算已选定', () => {
  assert.equal(r.has, true)
  assert.equal(r.hasNot, false)
})

test('检出逐镜单独描述光影色调', () => {
  for (const [name, hits] of [['hit1', r.hit1], ['hit2', r.hit2], ['hit3', r.hit3], ['hit4', r.hit4], ['hit5', r.hit5]]) {
    assert.ok(hits.length > 0, `${name} 应检出逐镜光影描述`)
  }
})

test('道具与场景名词不误判为光影描述', () => {
  assert.equal(r.clean1.length, 0, '「把灯点亮」是动作不是光影描述')
  assert.equal(r.clean2.length, 0, '「火光映在墙上」是场景元素')
  assert.equal(r.clean3.length, 0, '「窗外是夜色」是场景描述')
})

test('注入提示词的约束写明全片统一、不逐镜描述', () => {
  const joined = r.rules.join('\n')
  assert.match(joined, /全片光影色调统一由下方【全局光影色调】控制/)
  assert.match(joined, /不得在【画面调度】或时间帧里另写/)
  assert.match(joined, /不得写光线如何打在人物或物体上/)
})

test('提示词与审核已接入全局光影色调', () => {
  const prompts = fs.readFileSync(path.join(here, 'src/services/video-prompts.ts'), 'utf8')
  assert.match(prompts, /getDramaGlobalLook/)
  assert.match(prompts, /GLOBAL_LOOK_RULES/)
  assert.match(prompts, /formatGlobalLook/)

  const audit = fs.readFileSync(path.join(here, 'src/services/storyboard-audit-rules.ts'), 'utf8')
  assert.match(audit, /'shot_per_shot_lighting'/)
  assert.match(audit, /findPerShotLighting/)

  const background = fs.readFileSync(path.join(here, 'src/services/drama-background.ts'), 'utf8')
  assert.match(background, /export async function getDramaGlobalLook/)
  assert.match(background, /globalLook/)
})
