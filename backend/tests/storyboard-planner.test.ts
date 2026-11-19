import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-planner-'))
process.env.SQLITE_PATH = path.join(root, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.WORKSPACE_PATH = path.join(root, 'workspace')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { planStoryboardShots, buildPlannedShotsBlock, parseStoryboardBeats } = await import('../src/services/storyboard-planner.ts')
const { validatePlanSequence, extractPlanSpeechSegments } = await import('../src/services/storyboard-plan-contract.ts')

const SCENE_GROUPS = [{
  key: '唐记食铺',
  name: '唐记食铺',
  canonicalId: 38,
  aliasIds: [],
  usage: 12,
}]

const SAMPLE = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕专心雕琢着手中的琴头，指尖沿着木纹细细打磨，末了凑到眼前端详，露出满意的笑容。

## S02 | 内景 · 唐记食铺 | 清晨

一个留着山羊胡子的老头走进店来，劈头就嚷。

孙郎中：（中气十足）大郎，莫要不务正业，快些做饭，老夫饿了！

唐奕抬头，白了老头一眼。

唐奕：（没好气）蹭吃蹭喝还这般理直气壮的，除了您，全邓州恐怕找不出第二个了。

孙郎中眼睛一立。

孙郎中：胡说！怎是蹭食？老夫前些天还给你提了几斤牛肉来，全当饭资！`

test('planner splits by dialogue speaker and keeps every line inside one shot', () => {
  const result = planStoryboardShots({
    script: SAMPLE,
    shotStart: 1,
    sceneGroups: SCENE_GROUPS,
    maxDuration: 15,
  })
  assert.ok(result.shots.length >= 4)
  assert.ok(result.shots.every(shot => shot.sceneId === 38))
  assert.ok(result.shots.every(shot => shot.duration >= 2 && shot.duration <= 15))
  for (const shot of result.shots) {
    const speakers = [...new Set(shot.speechSegments.map(item => item.speaker).filter(Boolean))]
    assert.ok(speakers.length <= 1, `第 ${shot.storyboardNumber} 镜出现多个说话人：${speakers.join('、')}`)
  }
  const lines = result.shots.flatMap(shot => shot.speechSegments.map(item => item.text))
  assert.ok(lines.includes('大郎，莫要不务正业，快些做饭，老夫饿了！'))
  assert.ok(lines.includes('蹭吃蹭喝还这般理直气壮的，除了您，全邓州恐怕找不出第二个了。'))
  assert.ok(lines.includes('胡说！怎是蹭食？老夫前些天还给你提了几斤牛肉来，全当饭资！'))
})

test('△ 同时并行动作保持为一个群像建立镜，不拆成多个单人镜', () => {
  const script = `## S02 | 内景 · 412宿舍 | 清晨

△ 同时：林知夏在镜前扎头发；许棠往帆布包里塞相机电池；王珊站在门口举着授权须知；陆小满从里侧冲出，相机包还没扣好。

林知夏（对镜）：你们去哪个社团？
陆小满（蹲下）：星火。`
  const characters = ['林知夏', '许棠', '王珊', '陆小满'].map(name => ({ name }))
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    characters,
    maxDuration: 15,
    minDuration: 6,
  })
  const groups = result.shots.filter(shot => shot.sourceExcerpt.includes('△ 同时'))
  assert.equal(groups.length, 1)
  const group = groups[0]
  assert.equal(group.speechSegments.length, 0)
  assert.equal(group.beats.length, 1)
  assert.deepEqual(group.subjects, ['林知夏', '许棠', '王珊', '陆小满'])
  assert.match(group.subject || '', /林知夏.*许棠.*王珊.*陆小满/)
  assert.equal(result.shots.filter(shot => shot.sourceExcerpt.includes('林知夏在镜前扎头发')).length, 1)
  assert.ok(result.shots.some(shot => shot.speechSegments.length > 0 && shot.storyboardNumber > group.storyboardNumber))
})

test('内心OS保留角色归属和嘴唇闭合，并叠加在当前画面调度上', () => {
  const script = `## S01 | 外景 · 庙会主街 | 傍晚

△ 吕树把吕小鱼挡在身后，嘴唇闭着。

吕树（内心OS，嘴唇闭合）：查消防……用麻醉针？

△ 黑风衣人抬眼看向吕树。`
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    characters: [{ name: '吕树' }, { name: '黑风衣人' }],
    maxDuration: 15,
    minDuration: 6,
  })
  const shot = result.shots.find(item => item.speechSegments.some(line => line.os))
  assert.ok(shot)
  assert.equal(shot.speechSegments[0].speaker, '吕树')
  assert.equal(shot.speechSegments[0].os, true)
  assert.match(shot.speechSegments[0].osCue || '', /内心OS/)
  assert.ok(shot.sourceExcerpt.includes('内心OS'))
  assert.ok(shot.beats.some(beat => beat.kind === 'action'))
  assert.ok(shot.beats.some(beat => beat.os))
})

test('planner carries the same-scene constants from the scene contract', () => {
  const contracts = new Map([[38, {
    sceneId: 38,
    sceneName: '唐记食铺',
    screenLeft: '柜台（唐奕）',
    screenRight: '店门（客人）',
    axisSide: '中轴线A',
    landmarkSide: '灶台在后景',
    sourceShotNumber: 5,
  }]])
  const result = planStoryboardShots({
    script: SAMPLE,
    shotStart: 10,
    sceneGroups: SCENE_GROUPS,
    sceneContracts: contracts,
    maxDuration: 15,
  })
  for (const shot of result.shots) {
    assert.equal(shot.screenLeft, '柜台（唐奕）')
    assert.equal(shot.screenRight, '店门（客人）')
    assert.equal(shot.axisSide, '中轴线A')
    assert.equal(shot.landmarkSide, '灶台在后景')
  }
})

test('planner splits over-capacity dialogue on punctuation into adjacent shots', () => {
  const longLine = '甲说完了第一句话，接着又说第二句话，然后停顿片刻再说第三句话，最后才把第四句话说完。'
  const script = `## S01 | 内景 · 茶棚 | 日\n\n掌柜开口。\n\n掌柜：${longLine}`
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    maxDuration: 6,
  })
  assert.ok(result.shots.length >= 2)
  assert.ok(result.shots.every(shot => shot.speechSegments.length <= 1))
  const merged = result.shots.map(shot => shot.sourceExcerpt).join('')
  for (const part of ['第一句话', '第二句话', '第三句话', '第四句话']) {
    assert.ok(merged.includes(part), `拆分后丢失「${part}」`)
  }
})

test('planner continues the previous scene when the chunk has no scene header', () => {
  const script = '孙郎中：那就再来一笼。\n\n唐奕点头，转身去端蒸笼。'
  const result = planStoryboardShots({
    script,
    shotStart: 20,
    previousShot: {
      shotNumber: 19,
      sceneId: 38,
      location: '唐记食铺',
      time: '清晨',
      screenLeft: '柜台（唐奕）',
      screenRight: '店门（客人）',
      axisSide: '中轴线A',
      landmarkSide: '灶台在后景',
    },
    maxDuration: 15,
  })
  assert.equal(result.shots[0].sceneId, 38)
  assert.equal(result.shots[0].screenLeft, '柜台（唐奕）')
  assert.equal(result.shots[0].speechSegments[0].text, '那就再来一笼。')
})

test('planner keeps the continuation preamble before a new scene header', () => {
  const script = '孙郎中：那就再来一笼。\n\n## S02 | 内景 · 唐记食铺 | 午间\n\n唐奕端着一锅生煎走出来。\n\n唐奕：来了。'
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    sceneGroups: SCENE_GROUPS,
    previousShot: {
      shotNumber: 9,
      sceneId: 38,
      location: '唐记食铺',
      time: '清晨',
      screenLeft: '柜台（唐奕）',
      screenRight: '店门（客人）',
      axisSide: '中轴线A',
      landmarkSide: '灶台在后景',
    },
    maxDuration: 15,
  })
  const merged = result.shots.map(shot => shot.sourceExcerpt).join('')
  assert.ok(merged.includes('那就再来一笼'))
  assert.ok(merged.includes('唐奕端着一锅生煎走出来'))
  assert.equal(result.shots[0].sceneId, 38)
  assert.ok(result.shots.some(shot => shot.time === '午间'))
})

test('complete dialogue ending in a speech verb is not treated as a lead-in', () => {
  const plan = (shotNumber: number, sourceExcerpt: string) => ({
    shotNumber,
    sceneId: 38,
    location: '星火社摊位',
    time: '上午',
    sourceExcerpt,
    duration: 6,
    actionStart: null,
    actionEnd: null,
    coverageType: 'dialogue',
    speechSegments: extractPlanSpeechSegments(sourceExcerpt),
    boundaryType: 'speech',
    boundaryWord: null,
    screenLeft: null,
    screenRight: null,
    axisSide: null,
    landmarkSide: null,
  })
  const gate = validatePlanSequence([
    plan(44, '曹斌：这人适合技术组。脸皮厚，能扛骂。'),
    plan(45, '沈砚：还能修东西。'),
  ], { minDuration: 6, maxDuration: 12 })
  assert.equal(gate.issues.some(issue => issue.code === 'speech_split_across_shots'), false)
})

test('a genuine lead-in before a line is still rejected', () => {
  const plan = (shotNumber: number, sourceExcerpt: string) => ({
    shotNumber,
    sceneId: 38,
    location: '星火社摊位',
    time: '上午',
    sourceExcerpt,
    duration: 6,
    actionStart: null,
    actionEnd: null,
    coverageType: 'dialogue',
    speechSegments: extractPlanSpeechSegments(sourceExcerpt),
    boundaryType: 'speech',
    boundaryWord: null,
    screenLeft: null,
    screenRight: null,
    axisSide: null,
    landmarkSide: null,
  })
  const gate = validatePlanSequence([
    plan(1, '曹斌站在摊位前，扯着嗓子骂道：'),
    plan(2, '沈砚：还能修东西。'),
  ], { minDuration: 6, maxDuration: 12 })
  assert.equal(gate.issues.some(issue => issue.code === 'speech_split_across_shots'), true)
})

test('planner groups rapid short exchanges into one shot, but keeps long speeches split', () => {
  const rapid = planStoryboardShots({
    script: `## S01 | 外景 · 大学社团招新广场 | 上午

沈砚：采访什么？

陆小满：校园安全。

沈砚：比如这根线？

陆小满：谁踩谁倒霉。`,
    shotStart: 1,
    maxDuration: 12,
  })
  assert.ok(rapid.shots.length < 4, `快速四句应合并，实际 ${rapid.shots.length} 镜`)
  const multiShot = rapid.shots.find(shot => new Set(shot.speechSegments.map(item => item.speaker)).size > 1)
  assert.ok(multiShot)
  assert.ok(multiShot!.duration >= 4, `快速对白镜需要时间帧余量，实际 ${multiShot!.duration} 秒`)
  assert.ok(rapid.shots.some(shot => new Set(shot.speechSegments.map(item => item.speaker)).size > 1))
  const rapidGate = validatePlanSequence(rapid.shots, { minDuration: 6, maxDuration: 12 })
  assert.equal(rapidGate.issues.some(issue => issue.code === 'multi_speaker_shot'), false)

  const long = planStoryboardShots({
    script: `## S01 | 外景 · 大学社团招新广场 | 上午

沈砚：我不同意这个安排，今天必须把预算和责任边界全部说清楚，否则活动不能继续推进。

陆小满：我理解你的担心，但采访和安全检查也需要足够的时间，不能因为赶进度就跳过必要流程。`,
    shotStart: 1,
    maxDuration: 12,
  })
  assert.ok(long.shots.length >= 2, '长篇双人对白不能被压进单镜')
  assert.ok(long.shots.every(shot => new Set(shot.speechSegments.map(item => item.speaker)).size <= 1))
})

test('相邻快对话总时长不超过15秒时合并进同一镜', () => {
  const result = planStoryboardShots({
    script: `## S01 | 外景 · 星火社摊位 | 上午

罗晴：愿意来宣传部吗？我们缺一个能把宣传片拍得不像招安广告的人。

陆小满：（答得很快）可以。

她的眼神又瞟向周屿那边。沈砚在旁边发出一声很轻的“哦”。

陆小满：（立刻转头）你“哦”什么？

沈砚：没什么。新闻采访，顺便采访一下感情生活，也很合理。

陆小满：你——

罗晴：两位。先报名，再结仇。社团内部矛盾不要浪费招新资源。`,
    shotStart: 1,
    maxDuration: 15,
  })
  assert.ok(result.shots.length <= 3, `相邻快对话应合并，实际 ${result.shots.length} 镜`)
  const combined = result.shots.find(shot => shot.speechSegments.length >= 3)
  assert.ok(combined, '应存在三句以上快对话共镜')
  assert.ok(combined!.duration >= 4)
})

test('两人连续对话按语义节拍分 Master/反打，不按固定句数', () => {
  const script = `## S01 | 外景 · 星火社摊位 | 上午

曹斌：这人适合技术组。脸皮厚，能扛骂。

沈砚：还能修东西。

曹斌：会修什么？

沈砚：水龙头、自行车、宿舍床板、辅导员的打印机。

曹斌：为什么修打印机？

沈砚：因为打印成绩单的时候，它总在最关键的时候坏。

曹斌：（点头）人才。`
  const result = planStoryboardShots({ script, shotStart: 24, maxDuration: 15, minDuration: 2 })
  assert.equal(result.shots.length, 2)
  assert.equal(result.shots[0].speechSegments.length, 5)
  assert.equal(result.shots[0].coverageRole, 'master')
  assert.equal(result.shots[1].speechSegments.length, 2)
  assert.equal(result.shots[1].coverageRole, 'reverse')
  assert.ok(result.shots[0].duration <= 15)
  assert.ok(result.shots[1].duration <= 15)
})

test('planner moves a speech cue into the shot that carries the line', () => {
  const script = `## S01 | 外景 · 邓州西市街道 | 清晨

贾婆子站在店前，扯着嗓子揽客。街上人来人往，进店的却寥寥无几。一个花袄老妇走来，贾婆子眼睛一亮，急忙高声唱喝。

贾婆子：（热情地）呦！六婶起得可是够早，来来，咱这有刚出锅的大白炊饼，还不捡一笼家去？`
  const result = planStoryboardShots({ script, shotStart: 1, maxDuration: 12 })
  const gate = validatePlanSequence(result.shots, { minDuration: 6, maxDuration: 12 })
  assert.equal(gate.issues.some(issue => issue.code === 'speech_split_across_shots'), false)
  const lineShot = result.shots.find(shot => shot.speaker === '贾婆子')
  assert.ok(lineShot)
  assert.match(lineShot!.sourceExcerpt, /高声唱喝/)
})

test('planner splits an outdoor shot when an action enters the shop', () => {
  const script = `## S01 | 外景 · 邓州西市街道 | 清晨

贾婆子朝着六婶的背身暗啐一口。

骂完自觉无趣，反身回了店里，望着门前的长队，愈发心酸。`
  const result = planStoryboardShots({ script, shotStart: 1, maxDuration: 15 })
  const gate = validatePlanSequence(result.shots, { minDuration: 6, maxDuration: 15 })
  assert.equal(gate.issues.some(issue => issue.code === 'location_change_inside_shot'), false)
  assert.ok(result.shots.some(shot => shot.location === '室内（待绑定）'))
})

test('consecutive silent narrative beats are compressed into one 6s shot', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕：（抬头）这是一段很长的台词，用来占满当前镜头的时间容量，避免后续无台词动作被并进同一个镜头里，所以这里继续多说几句。

他起身走向柜台，拿起木条。

他低头看着木纹。

他抬手擦去木屑。

他转身看向门外。

孙郎中：（催促）这也是一段很长的台词，同样用来占满当前镜头的时间容量，避免前面的无台词动作被并进这一镜里，所以这里也继续多说几句。`
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    characters: [{ name: '唐奕' }, { name: '孙郎中' }],
    maxDuration: 15,
  })
  const all = result.shots.map(shot => shot.sourceExcerpt).join('')
  assert.match(all, /拿起木条/)
  assert.match(all, /看向门外/)
  assert.ok(result.shots.every(shot => shot.duration >= 2 && shot.duration <= 15))
})

test('combat beats stay out of silent-run compression', () => {
  const script = `## S01 | 外景 · 演武场 | 日

唐奕：（抬头）这是一段很长的台词，用来占满当前镜头的时间容量，避免后续战斗动作被并进同一个镜头里，所以这里继续多说几句。

他拔剑冲向对方。

对方挥剑格挡。

两人剑锋相撞，火花四溅。

孙郎中：（催促）这也是一段很长的台词，同样用来占满当前镜头的时间容量，避免前面的战斗动作被并进这一镜里，所以这里也继续多说几句。`
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    characters: [{ name: '唐奕' }, { name: '孙郎中' }],
    maxDuration: 15,
    silentDuration: 6,
  })
  const combatShots = result.shots.filter(shot => /拔剑|挥剑|剑锋/.test(shot.sourceExcerpt))
  assert.ok(combatShots.length > 0)
  assert.ok(combatShots.every(shot => !shot.narrativeRun?.compressed))
})

test('document title is never treated as a shot', () => {
  const script = `# 唐记食铺

## S01 | 外景 · 邓州西市街 | 清晨

卯时未过，朝阳初升，街面已人声鼎沸。

贾婆子站在自家店前揽客。`
  const result = planStoryboardShots({ script, shotStart: 1, maxDuration: 15 })
  assert.ok(result.shots.length > 0)
  assert.ok(result.shots.every(shot => !/^#{1,4}\s+/.test(shot.sourceExcerpt.trim())))
  assert.match(result.shots[0].sourceExcerpt, /卯时未过/)
  assert.ok(result.shots.every(shot => shot.shotType))
})

test('establishing scene and character action are compressed into one continuous silent run', () => {
  const script = `## S01 | 外景 · 邓州西市街 | 清晨

卯时未过，街面人声鼎沸，商铺林立。

贾婆子站在自家店前，望向长街。`
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    characters: [{ name: '贾婆子' }],
    maxDuration: 15,
  })
  const compressed = result.shots.find(shot => shot.narrativeRun?.compressed)
  assert.ok(compressed)
  assert.match(compressed!.sourceExcerpt, /卯时未过/)
  assert.match(compressed!.sourceExcerpt, /贾婆子站在自家店前/)
  assert.ok(compressed!.duration >= 2)
})

test('vocal action becomes an inferred speech requirement and title block exposes it', () => {
  const script = `## S01 | 外景 · 邓州西市街 | 清晨

贾婆子刚起了一锅白面炊饼，站在自家店前扯着嗓子揽客。`
  const result = planStoryboardShots({
    script,
    shotStart: 1,
    characters: [{ name: '贾婆子' }],
    maxDuration: 15,
  })
  const shot = result.shots.find(item => item.speechRequirement)
  assert.ok(shot)
  assert.equal(shot!.speechRequirement!.speaker, '贾婆子')
  assert.equal(shot!.speechRequirement!.basis, '揽客')
  assert.ok(shot!.actionArc.initial)
  assert.ok(shot!.actionArc.result)
  assert.notEqual(shot!.actionArc.initial, shot!.actionArc.result)
  const block = buildPlannedShotsBlock(result.shots)
  assert.match(block, /发声要求/)
  assert.match(block, /inferred_dialogue/)
})

test('v3 shots always carry distinct visible action endpoints', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

贾婆子站在柜台后。她抬头看向店门，抬手招呼客人。`
  const result = planStoryboardShots({ script, shotStart: 1, characters: [{ name: '贾婆子' }], maxDuration: 15 })
  for (const shot of result.shots) {
    assert.ok(shot.shotType)
    if (shot.shotType !== 'establishing' && shot.shotType !== 'insert') {
      assert.ok(shot.actionStart)
      assert.ok(shot.actionEnd)
      assert.notEqual(shot.actionStart, shot.actionEnd)
    }
  }
})

test('planned shot block locks count, excerpts and durations for the model', () => {
  const result = planStoryboardShots({ script: SAMPLE, shotStart: 1, sceneGroups: SCENE_GROUPS, maxDuration: 15 })
  const block = buildPlannedShotsBlock(result.shots)
  assert.match(block, /必须逐条落地/)
  assert.match(block, new RegExp(`固定 ${result.shots.length} 个骨架`))
  assert.match(block, new RegExp(`第 ${result.shots[0].storyboardNumber} 镜`))
  assert.match(block, /锁定摘录/)
})

const effectiveChars = (value: string) => String(value || '').replace(/[\s，。！？；：、“”‘’（）《》【】…—,.!?;:"'()\[\]]/g, '').length

const LONG_PROSE = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕回到柜台里，望向店外马老三守着锅灶、店内马婶前后支应，一切井然有序，他嘴角牵起一个弧度，拿起柜下一块两尺多长的半弧木条，用小刀继续雕琢吉他琴头，神情踏实宁静。`

test('旁白驱动形态：长叙述按标点拆到相邻镜，每镜旁白不超预算', () => {
  const result = planStoryboardShots({ script: LONG_PROSE, shotStart: 1, maxDuration: 15, narrationForm: 'narration' })
  assert.ok(result.shots.length >= 1, `应完整覆盖，实际 ${result.shots.length}`)
  for (const shot of result.shots) {
    assert.ok(shot.duration >= 2 && shot.duration <= 15)
    const chars = effectiveChars(shot.sourceExcerpt)
    assert.ok(chars <= Math.floor((shot.duration - 0.25) * 6), `镜${shot.storyboardNumber} 旁白 ${chars} 字超预算 ${Math.floor((shot.duration - 0.25) * 6)}`)
  }
  const prose = LONG_PROSE.split('\n').filter(line => line.trim() && !line.startsWith('##')).join('')
  const covered = result.shots.reduce((sum, shot) => sum + effectiveChars(shot.sourceExcerpt), 0)
  assert.equal(covered, effectiveChars(prose))
})

test('旁白驱动形态：prose 镜时长由字数决定，不再固定无声镜时长', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕坐在柜台后雕琢琴头，神情踏实宁静。`
  const narration = planStoryboardShots({ script, shotStart: 1, maxDuration: 15, silentDuration: 6, narrationForm: 'narration' })
  const dialogue = planStoryboardShots({ script, shotStart: 1, maxDuration: 15, silentDuration: 6, narrationForm: 'dialogue' })
  const chars = effectiveChars(script.split('\n').filter(line => line.trim() && !line.startsWith('##')).join(''))
  const expected = Math.ceil(chars / 6 + 0.25)
  assert.ok(narration.shots[0].duration >= expected, `旁白形态时长 ${narration.shots[0].duration} 应 ≥ ${expected}`)
  assert.ok(dialogue.shots[0].duration >= 2)
})

test('旁白驱动形态：携带 prose 的镜头不被静默压缩', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕坐在柜台后雕琢琴头。马老三在灶前守着锅灶。马婶在店堂前后支应。`
  const result = planStoryboardShots({ script, shotStart: 1, maxDuration: 15, narrationForm: 'narration' })
  assert.ok(result.shots.every(shot => !shot.narrativeRun?.compressed))
})

test('旁白驱动形态：h3-compact 8 秒上限下单镜旁白不超 28 字', () => {
  const result = planStoryboardShots({ script: LONG_PROSE, shotStart: 1, maxDuration: 8, narrationForm: 'narration' })
  assert.ok(result.shots.length >= 2)
  for (const shot of result.shots) {
    assert.ok(shot.duration <= 8)
    assert.ok(effectiveChars(shot.sourceExcerpt) <= Math.floor((shot.duration - 0.25) * 6))
  }
})

test('旁白驱动形态：锁定清单标注每镜旁白预算', () => {
  const result = planStoryboardShots({ script: LONG_PROSE, shotStart: 1, maxDuration: 15, narrationForm: 'narration' })
  const block = buildPlannedShotsBlock(result.shots, 'narration')
  assert.match(block, /旁白驱动形态/)
  assert.match(block, /旁白预算：\d+ 字/)
  const dialogueBlock = buildPlannedShotsBlock(result.shots, 'dialogue')
  assert.ok(!dialogueBlock.includes('旁白预算'))
})

test('对白驱动形态：静默压缩与时长逻辑零回归', () => {
  const script = `## S01 | 内景 · 唐记食铺 | 清晨

唐奕坐在柜台后雕琢琴头。马老三在灶前守着锅灶。马婶在店堂前后支应。`
  const result = planStoryboardShots({ script, shotStart: 1, maxDuration: 15, silentDuration: 6 })
  assert.ok(result.shots.some(shot => shot.narrativeRun?.compressed))
  assert.ok(result.shots.every(shot => shot.duration >= 2 && shot.duration <= 6))
})


test('动作引出台词时识别真实说话人，不把动作短语当角色', () => {
  const script = `## S01 | 内景 · 邓州小饭馆 | 正午

老者：（冷喝）尧夫，不可无理！

孙郎中赶紧打圆场：对嘛，只是饭桌上的闲聊。

老者摇头一叹：事已至此，就此告辞！`
  const scenes = parseStoryboardBeats({
    script,
    shotStart: 1,
    characters: [{ name: '孙郎中' }],
    maxDuration: 15,
  })
  const beats = scenes.flatMap(scene => scene.beats)
  const dialogue = beats.filter(beat => beat.kind === 'dialogue')
  assert.deepEqual(dialogue.map(beat => beat.speaker), ['老者', '孙郎中', '老者'])
  assert.ok(dialogue.some(beat => beat.dialogueText.includes('对嘛，只是饭桌上的闲聊')))
  assert.ok(beats.every(beat => !beat.speaker.includes('摇头') && !beat.speaker.includes('打圆场')))
})
