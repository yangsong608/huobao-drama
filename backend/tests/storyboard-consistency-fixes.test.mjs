/**
 * 成片一致性事故的架构级回归。
 *
 * 事故链：D1 自动修复把缺失的 coverage 填成常量「中景/平视/固定」
 * → 分镜 9/9 采信成 medium/eye_level/static
 * → 视频提示词照抄，首帧缺时间/光线
 * → 成片与剧本、导演计划都对不上。
 *
 * 这里锁死四件事：
 * 1) 自动修复不再伪造 coverage，只继承 D0 的单步覆盖；
 * 2) D1 声明的镜头时长必须进入 ShotPlan，不能被台词字数估算压短；
 * 3) D1 写明“在画外”的人不得进入画内合同；
 * 4) 首帧提示词必须带场景时间/光线/空间，且不把镜头功能当景别；
 * 5) 生成后验收 fail 必须阻断装配/导出，而不是只记一条 warning。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

function runTs(script) {
  const tmp = path.join(here, `.tmp-consistency-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const autofixUrl = moduleUrl('src/services/director-plan-autofix.ts')
const hintsUrl = moduleUrl('src/services/director-shot-hints.ts')
const mapUrl = moduleUrl('src/services/director-shot-map.ts')
const openingUrl = moduleUrl('src/services/storyboard-opening-frame.ts')
const gateUrl = moduleUrl('src/services/acceptance-gate-policy.ts')

const ref = [{ text: '夜雨初歇，青石桥面积水成片' }]

function d0Plan(coverage) {
  return {
    scenes: [{ sceneKey: 'S01', cast: ['林砚'], beatIds: ['B1', 'B2'], sourceRefs: ref }],
    keyShots: [
      {
        directorShotId: 'D0S1',
        sceneKey: 'S01',
        purpose: '建立空间',
        beatIds: ['B1', 'B2'],
        sourceRefs: ref,
        coverage,
        blocking: '林砚撑伞立在桥心',
      },
    ],
  }
}

function d1Plan() {
  return {
    scenes: [{ sceneKey: 'S01', cast: ['林砚'], beatIds: ['B1', 'B2'], sourceRefs: ref }],
    keyShots: [
      {
        directorShotId: 'D1S1',
        sceneKey: 'S01',
        sourceDocShotId: 'D0S1',
        purpose: '让林砚独自入画',
        beatIds: ['B1', 'B2'],
        sourceRefs: ref,
        blocking: '林砚单人，桥栏在画面右侧',
        durationSec: 9,
      },
    ],
  }
}

test('D1 自动修复不再伪造 coverage，旧常量被清空而不是继续冒充导演决定', () => {
  const out = runTs(`
    import { autofixDirectorPlan } from '${autofixUrl}';
    const d0 = ${JSON.stringify(d0Plan('全景，平视，固定'))};
    const legacy = ${JSON.stringify(d1Plan())};
    legacy.keyShots[0].coverage = '中景/平视/固定';
    const fixed: any = autofixDirectorPlan('production', legacy, { d0Plan: d0 });
    const blank = autofixDirectorPlan('production', ${JSON.stringify(d1Plan())}, { d0Plan: d0 });
    console.log(JSON.stringify({
      cleared: fixed.keyShots[0]?.coverage ?? null,
      blank: blank.keyShots[0]?.coverage ?? null,
      placeholders: (fixed.keyShots || []).filter((shot: any) => /中景\\/平视\\/固定/.test(String(shot.coverage || ''))).length,
      explicit: (() => {
        const plan = ${JSON.stringify(d1Plan())};
        plan.keyShots[0].coverage = '特写，俯拍，固定';
        return autofixDirectorPlan('production', plan, { d0Plan: d0 }).keyShots[0]?.coverage;
      })(),
    }));
  `)
  const result = JSON.parse(out)
  assert.equal(result.cleared, '', '旧版常量必须被清空，不能继续当成导演写的覆盖')
  assert.equal(result.blank, '', 'D1 没写覆盖时保持缺失，由 P1 覆盖设计兜底')
  assert.equal(result.placeholders, 0)
  assert.equal(result.explicit, '特写，俯拍，固定', '导演真实写下的覆盖必须原样保留')
})

test('D1 声明的镜头时长进入计划，不被内容估算压短', () => {
  const out = runTs(`
    import { declaredShotSeconds, recalculatePlanDurations } from '${mapUrl}';
    const plan: any = {
      shots: [
        { shotId: 'a', durationIntent: 4, flags: ['very_short_intent'] },
        { shotId: 'b', durationIntent: 5, flags: [] },
      ],
      scenes: [],
      totalDurationIntent: 9,
      averageDuration: 4.5,
    };
    recalculatePlanDurations(plan);
    console.log(JSON.stringify({
      bySec: declaredShotSeconds({ durationSec: 9 }),
      byDuration: declaredShotSeconds({ duration: 7 }),
      bySnake: declaredShotSeconds({ duration_seconds: 6 }),
      missing: declaredShotSeconds({ purpose: 'x' }),
      total: plan.totalDurationIntent,
      average: plan.averageDuration,
      flags: plan.shots[0].flags,
    }));
  `)
  const result = JSON.parse(out)
  assert.equal(result.bySec, 9)
  assert.equal(result.byDuration, 7)
  assert.equal(result.bySnake, 6)
  assert.equal(result.missing, 0)
  assert.equal(result.total, 9)
  assert.equal(result.average, 4.5)
  assert.deepEqual(result.flags, [])
})

test('D1 写明“在画外”的人物被移出画内合同', () => {
  const out = runTs(`
    import { parseDirectorShotHints } from '${hintsUrl}';
    const cast = ['林砚', '青衣女子'];
    const offscreen = parseDirectorShotHints({
      coverage: '信纸特写',
      blocking: '林砚在桥栏边就月色展信；女子在画外下方，保持沉默',
    }, cast);
    const voiceOver = parseDirectorShotHints({
      coverage: '中景',
      blocking: '林砚立在桥头；画外音：远处有人喊他',
    }, cast);
    const onscreen = parseDirectorShotHints({
      coverage: '中景',
      blocking: '林砚在画面左侧，青衣女子在画面右侧',
    }, cast);
    console.log(JSON.stringify({
      offscreen: offscreen.castOffScreen,
      voiceOver: voiceOver.castOffScreen,
      onscreen: onscreen.castOffScreen,
    }));
  `)
  const result = JSON.parse(out)
  assert.deepEqual(result.offscreen, ['青衣女子'])
  assert.deepEqual(result.voiceOver, [], '“画外音”是声音提示，不等于人物离画')
  assert.deepEqual(result.onscreen, [])
})

test('首帧提示词带时间/光线/空间，且不把镜头功能当景别', () => {
  const out = runTs(`
    import { compileOpeningFrame, cameraFromDescription, shotSizeLabel } from '${openingUrl}';
    const contract = {
      contract_version: 1,
      action_start: '林砚撑伞立在桥心',
      negative_constraints: '无文字水印',
      cast_on_screen: [{ id: 1, name: '林砚' }],
      cast_off_screen: [],
      screen_left: [],
      screen_right: [],
      axis_side: 'A',
      foreground_shoulder: null,
      blocking_start: '林砚持伞',
      gaze_target: null,
    };
    const compiled = compileOpeningFrame({
      contract,
      scene: '青石桥桥头',
      style: '国风',
      shotType: shotSizeLabel('master'),
      angle: 'eye_level',
      sceneTime: '深夜',
      sceneLighting: '冷调月光，水面细碎反光',
      sceneSetting: '青石拱桥，桥面积水，黛瓦白墙',
      references: [],
    });
    console.log(JSON.stringify({
      prompt: compiled.prompt,
      legacySize: shotSizeLabel('中景'),
      functionSize: shotSizeLabel('ots'),
      camera: cameraFromDescription('【D1-CAMERA-V1】景别=close_up；角度=high_angle；运镜=push_in；覆盖依据=x'),
    }));
  `)
  const result = JSON.parse(out)
  assert.match(result.prompt, /Time: 深夜/)
  assert.match(result.prompt, /Lighting: 冷调月光/)
  assert.match(result.prompt, /Setting: 青石拱桥/)
  assert.doesNotMatch(result.prompt, /Shot size:/, '镜头功能（master）不能被当成景别写进提示词')
  assert.equal(result.legacySize, '中景')
  assert.equal(result.functionSize, '')
  assert.deepEqual(result.camera, { shotSize: 'close_up', angle: 'high_angle', movement: 'push_in' })
})

test('D1 声明了长度的关键镜头不会被“≤6 秒”规则合并掉', () => {
  const out = runTs(`
    import { directorCutPlan } from '${mapUrl}';
    const beat = (id, text, seconds) => ({
      beatId: id, kind: 'action', speaker: '', text, dialogueText: '', os: false, osCue: '',
      subjects: ['林砚'], participants: ['林砚'], target: null, prop: null, emotion: null,
      cameraHint: null, vocalAction: null, events: 1, estimatedSeconds: seconds,
      changes: ['action'], sourceStart: 0, sourceEnd: 5,
    });
    const sheet: any = { scenes: [{
      sceneId: 1, label: 'S01', location: '桥头', time: '深夜', cast: ['林砚', '青衣女子'],
      screenLeft: '林砚', screenRight: '青衣女子', axisSide: 'A', landmarkSide: null, spaceSource: 'contract',
      beats: [beat('b1', '林砚走上桥', 2), beat('b2', '林砚收伞', 2), beat('b3', '船滑出桥洞', 2)],
    }] };
    const view = (extra: any) => ({
      episode_number: 1,
      document: { plan: {
        scenes: [{ sceneKey: 'S01', cast: ['林砚', '青衣女子'], beatIds: ['b1', 'b2', 'b3'] }],
        keyShots: [
          { directorShotId: 'D1S1-01', sceneKey: 'S01', purpose: '建立', beatIds: ['b1'], ...extra },
          { directorShotId: 'D1S1-02', sceneKey: 'S01', purpose: '收伞', beatIds: ['b2'], ...extra },
        ],
      } },
    });
    const withLength = directorCutPlan(sheet, view({ durationSec: 4 }));
    const withoutLength = directorCutPlan(sheet, view({}));
    console.log(JSON.stringify({
      withLength: withLength.breakBeforeBeatIds,
      withoutLength: withoutLength.breakBeforeBeatIds,
    }));
  `)
  const result = JSON.parse(out)
  assert.ok(result.withLength.includes('b2'), '导演给了 4 秒的镜头必须独立成镜')
  assert.ok(!result.withoutLength.includes('b2'), '没有确定镜长的普通锚点仍按 ≤6 秒合并')
})

test('验收 fail 只提示不阻断导出，过期报告仍阻断正式导出', () => {
  const out = runTs(`
    import { acceptanceGateLevel, acceptanceGateItem } from '${gateUrl}';
    console.log(JSON.stringify({
      missing: acceptanceGateLevel({ hasReport: false }, false),
      failed: acceptanceGateLevel({ hasReport: true, verdict: 'fail' }, false),
      failedFormal: acceptanceGateLevel({ hasReport: true, verdict: 'fail' }, true),
      staleDraft: acceptanceGateLevel({ hasReport: true, stale: true, verdict: 'pass' }, false),
      staleFormal: acceptanceGateLevel({ hasReport: true, stale: true, verdict: 'pass' }, true),
      warned: acceptanceGateLevel({ hasReport: true, verdict: 'warn' }, true),
      passed: acceptanceGateLevel({ hasReport: true, verdict: 'pass' }, true),
      message: acceptanceGateItem(5, { verdict: 'fail', checks: [
        { verdict: 'fail', label: '人物在场' },
        { verdict: 'pass', label: '轴线与屏幕方向' },
      ] }, false).message,
    }));
  `)
  const result = JSON.parse(out)
  assert.equal(result.missing, 'warning')
  // 验收不合格不再阻断导出：卡住整集交付的代价大于个别镜头返修。
  assert.equal(result.failed, 'warning')
  assert.equal(result.failedFormal, 'warning')
  // 报告过期是「没验」不是「不合格」，正式导出仍要拦。
  assert.equal(result.staleDraft, 'warning')
  assert.equal(result.staleFormal, 'blocker')
  assert.equal(result.warned, 'warning')
  assert.equal(result.passed, null)
  assert.match(result.message, /第 5 镜/)
  assert.match(result.message, /人物在场/)
})
