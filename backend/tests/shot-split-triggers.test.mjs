/**
 * 拆镜触发条件回归测试
 *
 * 守住【镜头拆分规则】里必须拆镜的三条：
 * ①三人以上同时互动 ④情绪明显转折 ⑤特效开始或结束。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/shot-split-triggers.ts')).href
const beatPlanUrl = pathToFileURL(path.join(here, 'src/services/storyboard-beat-plan.ts')).href
const tmp = path.join(here, 'tests', `.tmp-split-${Date.now()}.ts`)

fs.writeFileSync(tmp, `
  import {
    needsMultiCastSplit,
    needsEmotionTurnSplit,
    needsVfxBoundarySplit,
    findSplitTrigger,
    sameEmotionFamily,
    MULTI_CAST_SPLIT_THRESHOLD,
  } from '${modUrl}';
  import { semanticBoundary } from '${beatPlanUrl}';

  const out = {
    threshold: MULTI_CAST_SPLIT_THRESHOLD,
    // ①三人以上
    cast2: needsMultiCastSplit(['陆昭', '郑铎']),
    cast3: needsMultiCastSplit(['陆昭', '郑铎', '沈砚']),
    cast4: needsMultiCastSplit(['陆昭', '郑铎', '沈砚', '黑衣人']),
    castDup: needsMultiCastSplit(['陆昭', '陆昭', '郑铎']),
    castEmpty: needsMultiCastSplit([]),
    // ④情绪转折
    emotionTurn: needsEmotionTurnSplit('他满脸愤怒', '他忽然恐惧起来'),
    emotionSame: needsEmotionTurnSplit('他很愤怒', '他暴怒起来'),
    emotionFamily: needsEmotionTurnSplit('他很愤怒', '他恨意翻涌'),
    emotionOneSide: needsEmotionTurnSplit('他站定', '他忽然害怕'),
    emotionNeutral: needsEmotionTurnSplit('他满脸愤怒', '他忽然笑了'),
    emotionSmile: needsEmotionTurnSplit('他微笑', '他很愤怒'),
    emotionNone: needsEmotionTurnSplit('他站定', '他抬手'),
    // ⑤特效起止
    vfxStart: needsVfxBoundarySplit('他站定', '火焰骤然亮起'),
    vfxEnd: needsVfxBoundarySplit('火焰翻涌', '火焰渐渐消散'),
    vfxBoth: needsVfxBoundarySplit('火焰亮起', '火焰消散'),
    vfxNone: needsVfxBoundarySplit('他站定', '他抬手'),
    // 组合优先级
    combined: findSplitTrigger({ castNames: ['甲','乙','丙'], previousText: '他很愤怒', nextText: '火焰亮起' }),
    // semanticBoundary 已接入情绪转折
    semEmotion: semanticBoundary(
      { subject: '陆昭', target: '', emotion: '愤怒', prop: '', camera: '', vocalAction: '' },
      { subject: '陆昭', target: '', emotion: '恐惧', prop: '', camera: '', vocalAction: '' },
    ),
    semEmotionSame: semanticBoundary(
      { subject: '陆昭', target: '', emotion: '愤怒', prop: '', camera: '', vocalAction: '' },
      { subject: '陆昭', target: '', emotion: '暴怒', prop: '', camera: '', vocalAction: '' },
    ),
    semNoEmotion: semanticBoundary(
      { subject: '陆昭', target: '', emotion: '', prop: '', camera: '', vocalAction: '' },
      { subject: '陆昭', target: '', emotion: '', prop: '', camera: '', vocalAction: '' },
    ),
    family: sameEmotionFamily('愤怒', '暴怒'),
    familyCross: sameEmotionFamily('愤怒', '恐惧'),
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

test('①三人以上同时互动必须拆镜', () => {
  assert.equal(r.threshold, 3, '阈值必须是 3（三人以上即拆）')
  assert.equal(r.cast2, null, '两人不拆')
  assert.equal(r.cast3?.rule, 'multi_cast', '三人必须拆')
  assert.equal(r.cast4?.rule, 'multi_cast', '四人必须拆')
  assert.match(r.cast3.evidence, /同框 3 人/)
  assert.equal(r.castDup, null, '同名去重后只算 2 人')
  assert.equal(r.castEmpty, null)
})

test('④情绪明显转折必须拆镜', () => {
  assert.equal(r.emotionTurn?.rule, 'emotion_turn')
  assert.match(r.emotionTurn.evidence, /愤怒.*恐惧/)
  assert.equal(r.emotionSame, null, '愤怒→暴怒属同族，不算转折')
  assert.equal(r.emotionFamily, null, '愤怒→恨意属同族，不算转折')
  assert.equal(r.emotionOneSide, null, '只有一方有情绪不算转折')
  assert.equal(r.emotionNone, null)
})

test('中性情绪词不误判为强情绪', () => {
  assert.equal(r.emotionNeutral, null, '「笑了」不是强情绪，不构成转折')
  assert.equal(r.emotionSmile, null, '「微笑」不是强情绪，不构成转折')
})

test('情绪同族归并', () => {
  assert.equal(r.family, true)
  assert.equal(r.familyCross, false)
})

test('⑤特效开始或结束必须拆镜', () => {
  assert.equal(r.vfxStart?.rule, 'vfx_boundary')
  assert.match(r.vfxStart.evidence, /特效开始/)
  assert.equal(r.vfxEnd?.rule, 'vfx_boundary')
  assert.match(r.vfxEnd.evidence, /特效结束/)
  assert.equal(r.vfxBoth?.rule, 'vfx_boundary', '出现→消散必须拆')
  assert.equal(r.vfxNone, null, '无特效不拆')
})

test('组合检查按 ①④⑤ 优先级返回', () => {
  assert.equal(r.combined?.rule, 'multi_cast', '三人同框优先级最高')
})

test('节拍语义层已接入情绪转折', () => {
  assert.equal(r.semEmotion, 'emotion_turn', '愤怒→恐惧应判为情绪转折边界')
  assert.equal(r.semEmotionSame, null, '愤怒→暴怒不应判为转折')
  assert.equal(r.semNoEmotion, null)
})

test('两处拆分器都引用了触发条件', () => {
  const planner = fs.readFileSync(path.join(here, 'src/services/storyboard-planner.ts'), 'utf8')
  const beatShot = fs.readFileSync(path.join(here, 'src/services/beat-shot-plan.ts'), 'utf8')
  for (const [name, src] of [['storyboard-planner', planner], ['beat-shot-plan', beatShot]]) {
    assert.match(src, /shot-split-triggers/, `${name} 应引用拆镜触发条件`)
    assert.match(src, /needsEmotionTurnSplit/, `${name} 应判断情绪转折`)
    assert.match(src, /needsVfxBoundarySplit/, `${name} 应判断特效起止`)
  }
  assert.match(planner, /subjects\.size >= MULTI_CAST_SPLIT_THRESHOLD/, 'planner 应按三人阈值拆镜')
  assert.match(beatShot, /needsMultiCastSplit/, 'beat-shot-plan 应判断三人同框')
})
