import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildBeatSheet } from '../src/services/beat-shot-plan.ts'
import {
  buildPlanDocument,
  renderPlanDocumentMarkdown,
  scriptFingerprint,
} from '../src/services/storyboard-plan-document.ts'

const CAST = ['阿青', '小满'].map(name => ({ name }))
const LONG = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在，你如果还是不吃，我就只能自己把它吃掉了，别怪我没有提醒你。

小满：你明知道我今天一直在等一个人，他如果来了看见我在这里吃面，会觉得我根本没有把这件事放在心上。`

const ONE_LONG = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面我从早上一直留到现在你如果还是不吃我就只能自己把它吃掉了别怪我没有提醒你这一碗面真的很贵你听清楚了吗我再说最后一遍真的真的你听见了没有。`

const FRAGMENT = `## S01 | 内景 · 面馆 | 夜

阿青：这碗面给你留了很久。

小满：我今天真的不想吃。

阿青：那你想吃点什么？

小满：我什么都不想吃。`

test('五层计划信封：P1→P2→P3→P4 全链通过并输出审核稿', () => {
  const sheet = buildBeatSheet({ script: LONG, characters: CAST })
  const document = buildPlanDocument(sheet)
  assert.equal(document.gates.p1.gate.passed, true)
  assert.equal(document.gates.p2?.passed, true)
  assert.equal(document.gates.p3?.gate.passed, true)
  assert.equal(document.gates.p4?.passed, true)
  assert.equal(document.gates.combined.passed, true)
  assert.equal(document.gates.combined.stoppedAt, null)
  assert.ok(document.layers.slices.length >= 1)
  assert.ok(document.layers.continuity)
  const markdown = renderPlanDocumentMarkdown(document)
  assert.match(markdown, /P1 分镜计划审核/)
  assert.match(markdown, /P2 剪辑计划审核/)
  assert.match(markdown, /生成切片（P3）/)
  assert.match(markdown, /连续性与统一门禁（P4）/)
  assert.match(markdown, /总体门禁/)
})

test('计划记录剧本指纹，剧本变更可判定过期', () => {
  assert.equal(scriptFingerprint('同一剧本'), scriptFingerprint('同一剧本'))
  assert.notEqual(scriptFingerprint('旧剧本'), scriptFingerprint('新剧本'))
})

test('五层计划信封：P1 失败停止后续层', () => {
  const sheet = buildBeatSheet({ script: FRAGMENT, characters: CAST })
  const document = buildPlanDocument(sheet, { p1: { shotTargetSeconds: 2, maxShotSeconds: 2 } })
  assert.equal(document.gates.p1.gate.passed, false)
  assert.equal(document.layers.editorialPlan, null)
  assert.equal(document.gates.p2, null)
  assert.equal(document.gates.p3, null)
  assert.equal(document.gates.p4, null)
  assert.equal(document.gates.combined.stoppedAt, 'p1')
})

test('五层计划信封：P2 失败停止在剪辑层', () => {
  const sheet = buildBeatSheet({ script: LONG, characters: CAST })
  const document = buildPlanDocument(sheet, {
    p1: { shotTargetSeconds: 8 },
    p2: {
      sixSecondMaxShare: 1,
      singleBeatMaxShare: 0,
      singleLineMaxShare: 1,
      minAverageDuration: 0,
      maxConsecutiveSixSecondShots: 99,
    },
  })
  assert.equal(document.gates.p1.gate.passed, true)
  assert.equal(document.gates.p2?.passed, false)
  assert.equal(document.gates.p3, null)
  assert.equal(document.gates.combined.stoppedAt, 'p2')
})

test('五层计划信封：P3 切片超段数停止', () => {
  const sheet = buildBeatSheet({ script: ONE_LONG, characters: CAST })
  const document = buildPlanDocument(sheet, {
    p2: {
      sixSecondMaxShare: 1,
      singleBeatMaxShare: 1,
      singleLineMaxShare: 1,
      minAverageDuration: 0,
      maxConsecutiveSixSecondShots: 99,
    },
    profile: {
      provider: 'minimax',
      model: 'MiniMax-H3',
      resolution: '720p',
      capabilityOptions: { localShim: true },
      maxSlicesPerShot: 1,
    },
  })
  assert.equal(document.gates.p1.gate.passed, true)
  assert.equal(document.gates.p2?.passed, true)
  assert.equal(document.gates.p3?.gate.passed, false)
  assert.equal(document.gates.combined.stoppedAt, 'p3')
  assert.equal(document.gates.p4, null)
})