import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStoryboardPlanV2,
  validateStoryboardPlanV2,
} from '../src/services/storyboard-v2.ts'
import { V2_COVERAGE_PRESETS } from '../src/services/storyboard-v2-presets.ts'
import { v2PlanToPlannedShots } from '../src/services/storyboard-v2-production.ts'

const manga = V2_COVERAGE_PRESETS.find(preset => preset.key === 'manga')!
const balanced = V2_COVERAGE_PRESETS.find(preset => preset.key === 'balanced')!

function build(script: string, preset = manga, characters = ['阿青', '小满', '老板', '黑风衣', '表演者']) {
  return buildStoryboardPlanV2({
    script,
    shotStart: 1,
    characters: characters.map(name => ({ name })),
    minDuration: 6,
    maxDuration: 15,
  }, { coveragePreset: preset })
}

test('漫剧节奏预设给关键道具和身体细节生成插入镜，并限制单镜节拍', () => {
  const script = `## S01 | 外景 · 糖葫芦摊 | 黄昏

阿青站在摊前。

小满：我要吃糖葫芦。

△ 阿青从兜里掏出一张皱巴巴的10块钱递过去。

老板：五块。

## S02 | 内景 · 后台通道 | 黄昏

△ 黑风衣抬手一枪，针管扎进表演者的脖子。

阿青（内心OS，嘴唇闭合）：有问题。

△ 阿青的目光从针管移到黑风衣腰间鼓起的轮廓。`

  const plan = build(script)
  assert.equal(plan.issues.length, 0)
  const inserts = plan.shots.filter(shot => shot.coverage === 'insert')
  assert.ok(inserts.some(shot => shot.subject === '钱/找零'), '缺少钱/找零插入镜')
  assert.ok(inserts.some(shot => shot.subject === '脖子上的针管'), '缺少针管插入镜')
  assert.ok(inserts.some(shot => shot.subject === '腰间'), '缺少腰间插入镜')
  assert.ok(inserts.every(shot => shot.camera.shotSize === 'close_up'), '插入镜必须是近景')
  for (const shot of plan.shots) {
    assert.ok(shot.beatIds.length <= 5, `${shot.shotId} 超过 5 个节拍`)
    assert.ok(shot.lines.filter(line => !line.os).length <= 3, `${shot.shotId} 超过 3 个开口回合`)
    assert.ok(shot.duration >= 6 && shot.duration <= 15, `${shot.shotId} 时长越界`)
  }
})

test('长内心OS会切到听者反应，而不是一直停在说话人脸上', () => {
  const script = `## S01 | 外景 · 庙会街面 | 黄昏

△ 阿青站在街边。

△ 小满在旁边吃糖葫芦。

阿青（内心OS，嘴唇闭合）：最近这种灵异新闻真是越来越多了，小孩手里冒蓝光，大汉徒手举起两千斤重物，新闻一删，人也跟着销声匿迹。

阿青（内心OS，嘴唇闭合）：还有走到哪儿路灯就忽明忽暗的视频，大妈凭空消失的视频，最后全都消失了。`

  const plan = build(script)
  assert.equal(plan.issues.length, 0)
  const osCutaway = plan.shots.find(shot =>
    shot.coverage === 'reaction'
    && shot.subject === '小满'
    && shot.lines.some(line => line.os),
  )
  assert.ok(osCutaway, '长 OS 没有切到听者反应')
})

test('关键动作只留在 Master 时，漫剧节奏校验会拦截', () => {
  const script = `## S01 | 内景 · 后台通道 | 黄昏

△ 黑风衣抬手一枪，针管扎进表演者的脖子。

阿青（内心OS，嘴唇闭合）：有问题。`

  const plan = build(script, balanced)
  assert.ok(plan.shots.some(shot => shot.coverage === 'master'))
  const issues = validateStoryboardPlanV2(plan, { coveragePreset: manga, minDuration: 6, maxDuration: 15 })
  assert.ok(issues.some(issue => issue.ruleId === 'COV-10'), '没有拦截缺失的关键动作插入镜')
})

test('奇观场景不会被自动判成长镜头', () => {
  const script = `## S01 | 外景 · 庙会舞台 | 黄昏

△ 同时：阿青牵着小于往前挤；黑风衣抬手；表演者全身燃起火焰。`

  const plan = build(script, balanced, ['阿青', '小于', '黑风衣', '表演者'])
  assert.equal(plan.scenes?.[0]?.strategy, 'coverage')
  assert.ok(plan.shots.every(shot => shot.coverage !== 'long_take'))
})

test('生产投影保留插入镜类型、画面主体和镜头功能', () => {
  const script = `## S01 | 外景 · 糖葫芦摊 | 黄昏

阿青站在摊前。

小满：我要吃糖葫芦。

△ 阿青从兜里掏出一张皱巴巴的10块钱递过去。`

  const plan = build(script)
  const shots = v2PlanToPlannedShots(plan, { script, shotStart: 1 })
  const insert = shots.find(shot => shot.coverageType === 'insert')
  assert.ok(insert, '没有投影出插入镜')
  assert.equal(insert?.shotType, 'insert')
  assert.equal(insert?.coverageRole, 'insert')
  assert.equal(insert?.subject, '钱/找零')
  assert.match(insert?.titleHint || '', /^细节：/)
})

test('听者反应镜不会塞回说话人的动作，投影保留听者主体', () => {
  const script = `## S01 | 外景 · 庙会街面 | 黄昏

△ 阿青站在街边。

△ 小满在旁边吃糖葫芦。

阿青（内心OS，嘴唇闭合）：最近这种灵异新闻真是越来越多了，小孩手里冒蓝光，大汉徒手举起两千斤重物，新闻一删，人也跟着销声匿迹。

△ 阿青抬头看天，晚霞压得很低。

阿青（内心OS，嘴唇闭合）：还有走到哪儿路灯就忽明忽暗的视频，大妈凭空消失的视频，最后全都消失了。`
  const plan = build(script, manga, ['阿青', '小满'])
  assert.equal(plan.issues.length, 0)
  const reaction = plan.shots.find(shot =>
    shot.coverage === 'reaction' && shot.subject === '小满' && shot.lines.some(line => line.os))
  assert.ok(reaction, '没有生成小满的听者反应镜')
  assert.ok(reaction.actions.every(action => action.subject !== '阿青'), '反应镜仍塞入了阿青的动作')
  const projected = v2PlanToPlannedShots(plan, { script, shotStart: 1 })
  const projectedReaction = projected.find(shot => shot.coverageType === 'reaction' && shot.speechSegments.some(line => line.os))
  assert.ok(projectedReaction)
  assert.equal(projectedReaction.subject, '小满')
  assert.ok(projectedReaction.subjects.includes('小满'))
})

test('同场双人 Master 不因动作主体从小满切到阿青就拆镜', () => {
  const script = `## S01 | 外景 · 糖葫芦摊 | 黄昏

△ 冬日黄昏，糖葫芦摊前挂着红灯笼。

△ 小满拽住阿青的衣袖，另一只手指向糖葫芦车。

小满：我要吃糖葫芦，夹核桃的。

△ 阿青看向糖葫芦车，喉结动了一下。

阿青：给你买羽绒服的时候就说了，以后要省吃俭用。`
  const plan = build(script, manga, ['阿青', '小满'])
  assert.equal(plan.issues.length, 0)
  assert.equal(plan.shots[0]?.coverage, 'master')
  assert.equal(plan.shots[0]?.cutReason, 'scene_open')
  assert.equal(plan.shots[0]?.lines.length, 2)
  assert.ok(plan.shots[0]?.duration <= 15)
})
