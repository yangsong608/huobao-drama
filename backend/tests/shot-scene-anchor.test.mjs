/**
 * 镜间承接上下文回归。
 *
 * 病根：提示词只喂「当前镜头」的事实，同场切镜时摄影不知道上一镜的
 * 空间、光位、人物站位，于是按新场重建一遍，出片和上一镜毫无关系。
 *
 * 这里锁住三件事：
 * 1. 同场非首镜必须拿到本场建立镜的空间与人物调度原文；
 * 2. 上一镜有成片时说“末帧已作为参考图”，没成片时说“按文字承接、不得重构现场”；
 * 3. 换场不能偷偷承接上一镜的地物。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const serviceUrl = pathToFileURL(path.join(root, 'src/services/shot-scene-anchor.ts')).href

const SCENE_ONE_ANCHOR = '落日把碎石坡的影子拉成一条斜的；坡脚一块断水泥板横在碎石间'
const SCENE_ONE_VISUAL = '固定机位平视中景，光源为画面右后侧低角度落日'
const SCENE_TWO_ANCHOR = '码头木栈道尽头，雨把木板泡得发亮'

function runFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-anchor-'))
  const dbFile = path.join(dir, 'huobao.sqlite3')
  const script = path.join(root, '.tmp-anchor-fixture.ts')
  fs.writeFileSync(script, `
import { db, schema } from './src/db/index.js'
import { buildShotContinuityBrief } from '${serviceUrl}'

const s = schema.storyboards
const r = schema.videoPromptRevisions

db.insert(s).values([
  { id: 9001, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', episodeId: 900, sceneId: 1, storyboardNumber: 1, planUnitId: 'S01-01', segmentKey: 'S01',
    shotType: 'master', angle: 'eye_level', movement: 'static', axisSide: 'A',
    blockingStart: ${JSON.stringify(SCENE_ONE_ANCHOR)},
    blockingEnd: '郑铎把望远镜搁在桩顶上，人往桩身一靠。' },
  { id: 9002, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', episodeId: 900, sceneId: 1, storyboardNumber: 2, planUnitId: 'S01-02', segmentKey: 'S01',
    shotType: 'ots', angle: 'over_shoulder', movement: 'static', axisSide: 'A', foregroundShoulder: '陆昭',
    blockingStart: '郑铎说完“你倒替我把主意拿了。”' },
  { id: 9003, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', episodeId: 900, sceneId: 1, storyboardNumber: 3, planUnitId: 'S01-03', segmentKey: 'S01',
    shotType: 'ots', angle: 'over_shoulder', movement: 'static', axisSide: 'A', foregroundShoulder: '郑铎',
    videoUrl: 'static/projects/1/videos/task-903.mp4' },
  { id: 9005, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', episodeId: 900, sceneId: 1, storyboardNumber: 5, planUnitId: 'S01-04', segmentKey: 'S01',
    shotType: 'close_up', angle: 'eye_level', movement: 'static', axisSide: 'A',
    blockingStart: '郑铎的手在桩顶上摸到望远镜。' },
  { id: 9004, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', episodeId: 900, sceneId: 2, storyboardNumber: 6, planUnitId: 'S02-01', segmentKey: 'S02',
    shotType: 'master', angle: 'eye_level', movement: 'static', axisSide: 'A',
    blockingStart: ${JSON.stringify(SCENE_TWO_ANCHOR)} },
  // 上一镜 9004 的 segmentKey 是 S02，本镜故意写成 S01：地点名相同但 sceneId 不同，
  // 必须判换场。否则提示词会要求承接上一镜空间，末帧参考却判不同场，前后打架。
  { id: 9006, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', episodeId: 900, sceneId: 3, storyboardNumber: 7, planUnitId: 'S03-01', segmentKey: 'S02',
    shotType: 'master', angle: 'eye_level', movement: 'static', axisSide: 'A',
    blockingStart: '另一处同名地点，换场。' },
]).run()

db.insert(r).values([
  { id: 7001, episodeId: 900, storyboardId: 9001, planId: 1, planVersion: 1, planShotId: 'S01-01', revision: 1,
    status: 'approved', producer: 'photography', promptHash: 'h1', createdAt: '2026-12-03T00:00:00.000Z',
    prompt: '【信息头】S01-01｜master eye_level static｜时长 12 秒｜轴线 A｜画面内：@郑铎、@陆昭｜道具：@裂背兽、@望远镜、@弹袋\\n【画面调度】${SCENE_ONE_VISUAL}；碎石坡影子自坡面向画面左前斜伸；画面左为@郑铎，靠在坡后三十步的标记桩桩身上；画面右为@陆昭，半跪于坡脚断水泥板后；坡上@裂背兽 位于两人之间的坡面纵深。\\n【时间帧】0-12秒：空间建立。\\n【负面约束】无' },
  { id: 7002, episodeId: 900, storyboardId: 9002, planId: 1, planVersion: 1, planShotId: 'S01-02', revision: 1,
    status: 'approved', producer: 'photography', promptHash: 'h2', createdAt: '2026-12-03T00:00:00.000Z',
    prompt: '【信息头】S01-02｜中近景 over_shoulder 固定｜时长 11 秒｜轴线 A｜画面内：@郑铎、@陆昭｜道具：无\\n【画面调度】固定机位过肩，机位置于@陆昭 右肩后方。\\n【时间帧】0-11秒：对白。\\n【负面约束】无' },
  { id: 7003, episodeId: 900, storyboardId: 9003, planId: 1, planVersion: 1, planShotId: 'S01-03', revision: 1,
    status: 'approved', producer: 'photography', promptHash: 'h3', createdAt: '2026-12-03T00:00:00.000Z',
    prompt: '【信息头】S01-03｜中近景 over_shoulder 固定｜时长 9 秒｜轴线 A｜画面内：@郑铎、@陆昭｜道具：@望远镜\\n【画面调度】反打，机位置于@郑铎 右肩后方。\\n【时间帧】0-9秒：对白。\\n【负面约束】无' },
]).run()

const out = {}
for (const id of [9001, 9002, 9003, 9005, 9004, 9006]) out[id] = await buildShotContinuityBrief(id)
console.log(JSON.stringify(out))
process.exit(0)
`, 'utf-8')
  try {
    const raw = execFileSync(process.execPath, [tsxCli, script], {
      cwd: root,
      encoding: 'utf-8',
      timeout: 120000,
      env: { ...process.env, SQLITE_PATH: dbFile },
    })
    return JSON.parse(raw.trim().split('\n').filter(Boolean).pop())
  } finally {
    fs.unlinkSync(script)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const briefs = runFixture()

test('本场第一镜没有可承接的上一镜', () => {
  assert.equal(briefs['9001'].mode, 'first_shot')
  assert.equal(briefs['9001'].previousShotNumber, null)
})

test('同场切镜拿到建立镜的空间与人物调度原文', () => {
  const brief = briefs['9002']
  assert.equal(brief.mode, 'same_scene')
  assert.equal(brief.anchorShotNumber, 1)
  assert.equal(brief.previousShotNumber, 1)
  assert.ok(brief.text.includes(SCENE_ONE_ANCHOR), '必须带建立镜人物调度原文（地标与站位）')
  assert.ok(brief.text.includes(SCENE_ONE_VISUAL), '必须带建立镜画面调度原文（光源方向）')
  assert.ok(brief.text.includes('@裂背兽'), '本场在场道具要写明，避免被当成计划外道具删掉')
})

test('上一镜未出片时明确要求按文字承接，不允许重构现场', () => {
  const brief = briefs['9002']
  assert.equal(brief.previousHasVideo, false)
  assert.match(brief.text, /尚未出片/)
  assert.match(brief.text, /不得因为缺参考图就重新构想现场/)
})

test('上一镜有成片时说明末帧只对齐空间、不沿用构图', () => {
  // 9005 的上一镜是 9003，9003 已出片
  const brief = briefs['9005']
  assert.equal(brief.previousHasVideo, true)
  assert.match(brief.text, /末帧作为普通参考图/)
  assert.match(brief.text, /不得沿用它的景别与构图/)
})

test('换场不承接上一镜的地物，只接人物状态', () => {
  const brief = briefs['9004']
  assert.equal(brief.mode, 'new_scene')
  assert.match(brief.text, /换场/)
  assert.ok(!brief.text.includes(SCENE_ONE_VISUAL), '换场不得把上一场的光位带过去')
})

test('建立镜自己的承接块不重复引用自身', () => {
  assert.equal(briefs['9002'].text.includes('本场空间锚点'), true)
  assert.equal(briefs['9001'].text.includes('本场空间锚点'), false)
})

test('地点名相同但 sceneId 不同 → 判换场，与末帧参考口径一致', () => {
  const brief = briefs['9006']
  assert.equal(brief.mode, 'new_scene')
  assert.match(brief.text, /换场/)
  assert.ok(!brief.text.includes('同场切镜'), '不得要求承接上一镜空间')
})
