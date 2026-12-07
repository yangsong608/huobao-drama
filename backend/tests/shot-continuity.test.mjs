/**
 * 延续镜判定回归。
 *
 * 只有「同场、同机位、同主体、同一说话人/动作连续、中间没有切点」的相邻镜，
 * 才值得把上一镜末帧接成本镜首帧。正反打、插入、换场、快切都是切镜——
 * 这类镜如果硬接上一镜画面，会把两个视点糊成一个。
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
const moduleUrl = relative => pathToFileURL(path.join(root, relative)).href
const continuityUrl = moduleUrl('src/services/shot-continuity.ts')

function runTs(script) {
  const tmp = path.join(here, `.tmp-continuity-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const baseShot = {
  sceneId: 1,
  sceneLabel: 'S01',
  function: 'ots',
  flags: [],
  camera: { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'static' },
  axisSide: 'A',
  subject: '陆昭',
  speaker: '陆昭',
  blockingStart: '陆昭把枪口抬高半寸。',
  blockingEnd: '陆昭说完这一句。',
}

test('同场同机位同主体同说话人且无切点 → 需要首帧', () => {
  const out = runTs(`
    import { explainShotFirstFrameDecision } from '${continuityUrl}';
    const shots = ${JSON.stringify([
      { ...baseShot, shotId: 'S01-05' },
      { ...baseShot, shotId: 'S01-06' },
    ])};
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S01-06')));
  `)
  const decision = JSON.parse(out)
  assert.equal(decision.required, true)
  assert.match(decision.reason, /同机位|同一说话人/)
})

test('正反打（主体切换）→ 不需要首帧，理由点名主体变化', () => {
  const out = runTs(`
    import { explainShotFirstFrameDecision } from '${continuityUrl}';
    const shots = ${JSON.stringify([
      { ...baseShot, shotId: 'S01-03', subject: '郑铎', speaker: '郑铎' },
      { ...baseShot, shotId: 'S01-04', subject: '陆昭', speaker: '陆昭' },
    ])};
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S01-04')));
  `)
  const decision = JSON.parse(out)
  assert.equal(decision.required, false)
  assert.match(decision.reason, /主体切换|正反打/)
})

test('上一镜是本场建立镜，不等于本镜也是 → 同机位同主体仍需要首帧', () => {
  const out = runTs(`
    import { explainShotFirstFrameDecision } from '${continuityUrl}';
    const shots = ${JSON.stringify([
      { ...baseShot, shotId: 'S02-01', flags: ['scene_opening'] },
      { ...baseShot, shotId: 'S02-02' },
    ])};
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S02-02')));
  `)
  const decision = JSON.parse(out)
  assert.equal(decision.required, true)
})

test('建立镜之后换功能换机位 → 理由必须点名功能/机位，不能说成本场建立镜', () => {
  const out = runTs(`
    import { explainShotFirstFrameDecision } from '${continuityUrl}';
    const shots = ${JSON.stringify([
      {
        ...baseShot, shotId: 'S01-01', flags: ['scene_opening'], function: 'master', subject: '陆昭', speaker: '陆昭',
        camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
      },
      {
        ...baseShot, shotId: 'S01-02', function: 'ots', subject: '郑铎', speaker: '郑铎', requiredCutEnd: true,
        camera: { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'static' },
      },
    ])};
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S01-02')));
  `)
  const decision = JSON.parse(out)
  assert.equal(decision.required, false)
  assert.match(decision.reason, /镜头功能变化/)
  assert.match(decision.reason, /机位/)
  assert.doesNotMatch(decision.reason, /本场建立镜/)
})

test('换场、硬切起幅、快切都不需要首帧', () => {
  const out = runTs(`
    import { explainShotFirstFrameDecision } from '${continuityUrl}';
    const same = ${JSON.stringify(baseShot)};
    const scene = explainShotFirstFrameDecision([
      { ...same, shotId: 'S02-01', sceneLabel: 'S02', sceneId: 2 },
      { ...same, shotId: 'S03-01', sceneLabel: 'S03', sceneId: 3 },
    ], 'S03-01');
    const cut = explainShotFirstFrameDecision([
      { ...same, shotId: 'S02-07' },
      { ...same, shotId: 'S02-08', requiredCutStart: true },
    ], 'S02-08');
    const fast = explainShotFirstFrameDecision([
      { ...same, shotId: 'S02-09' },
      { ...same, shotId: 'S02-10', flags: ['fast_action_cut'] },
    ], 'S02-10');
    console.log(JSON.stringify({ scene, cut, fast }));
  `)
  const result = JSON.parse(out)
  assert.equal(result.scene.required, false)
  assert.match(result.scene.reason, /换场/)
  assert.equal(result.cut.required, false)
  assert.match(result.cut.reason, /硬切/)
  assert.equal(result.fast.required, false)
  assert.match(result.fast.reason, /快切/)
})

test('同机位但动作不连续 → 按独立镜头处理', () => {
  const out = runTs(`
    import { explainShotFirstFrameDecision } from '${continuityUrl}';
    const shots = [
      { ...${JSON.stringify(baseShot)}, shotId: 'S03-01', speaker: null, blockingEnd: '灯柱下有人直起腰。' },
      { ...${JSON.stringify(baseShot)}, shotId: 'S03-02', speaker: null, blockingStart: '远处传来一声闷响。' },
    ];
    console.log(JSON.stringify(explainShotFirstFrameDecision(shots, 'S03-02')));
  `)
  const decision = JSON.parse(out)
  assert.equal(decision.required, false)
  assert.match(decision.reason, /独立镜头/)
})
