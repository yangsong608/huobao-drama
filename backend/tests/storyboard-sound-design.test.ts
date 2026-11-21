import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureSceneSoundLayers, isCrowdScene, normalizeSceneSoundUnits, type SoundDesignShot } from '../src/services/storyboard-sound-design.ts'
import { buildShotSoundDelta, buildSoundLine, removeSoundSection } from '../src/services/storyboard-sound.ts'

function shot(number: number, patch: Partial<SoundDesignShot> = {}): SoundDesignShot {
  return {
    storyboardNumber: number,
    sceneId: 10,
    location: '庙会街面',
    time: '黄昏',
    atmosphere: '热闹中带寒意',
    description: '人群在摊位间走动',
    ...patch,
  }
}

test('分段声音兜底：每个场景补环境声，公开场景再补群众声', () => {
  const shots = [shot(1), shot(2), shot(3)]
  const added = ensureSceneSoundLayers(shots, [], 'post')
  assert.ok(added.some(cue => cue.kind === 'ambience'))
  assert.ok(added.some(cue => cue.kind === 'crowd'))
  const ambience = added.find(cue => cue.kind === 'ambience')!
  const crowd = added.find(cue => cue.kind === 'crowd')!
  assert.equal(ambience.from_shot_number, 1)
  assert.equal(ambience.to_shot_number, 3)
  assert.equal(crowd.from_shot_number, 1)
  assert.equal(crowd.to_shot_number, 3)
  assert.equal(ambience.unit_key, crowd.unit_key)
  assert.match(ambience.description, /底噪/)
  assert.match(crowd.description, /不可辨识|无清晰台词/)
})

test('已有环境声只补缺口，不和现有环境声重叠', () => {
  const shots = [shot(1), shot(2), shot(3)]
  const existing = [{
    kind: 'ambience' as const,
    unit_key: 'unit-a',
    unit_label: '街道声音',
    delivery: 'post' as const,
    from_shot_number: 1,
    to_shot_number: 2,
    description: '街道环境底噪',
  }]
  const added = ensureSceneSoundLayers(shots, existing, 'post')
  const ambience = added.filter(cue => cue.kind === 'ambience')
  assert.equal(ambience.length, 1)
  assert.equal(ambience[0].from_shot_number, 3)
  assert.equal(ambience[0].to_shot_number, 3)
  assert.equal(ambience[0].unit_key, 'unit-a')
  assert.ok(added.some(cue => cue.kind === 'crowd'))
})

test('静默场景不强行加环境声或群众声', () => {
  const shots = [shot(1), shot(2)]
  const existing = [{
    kind: 'silence' as const,
    unit_key: 'unit-silent',
    delivery: 'post' as const,
    from_shot_number: 1,
    to_shot_number: 2,
    description: '本场静默',
  }]
  const added = ensureSceneSoundLayers(shots, existing, 'post')
  assert.equal(added.length, 0)
})

test('私人室内场景不强行加群众声', () => {
  const shots = [shot(1, { location: '唐记食铺内室', atmosphere: '安静', description: '唐奕独自整理木料' })]
  const added = ensureSceneSoundLayers(shots, [], 'post')
  assert.equal(isCrowdScene(shots), false)
  assert.ok(added.some(cue => cue.kind === 'ambience'))
  assert.equal(added.some(cue => cue.kind === 'crowd'), false)
})

test('声音分区包含群众声，并区分开始与延续', () => {
  const cues = [{
    kind: 'crowd' as const,
    from_shot_number: 1,
    to_shot_number: 3,
    description: '街口人群低声与脚步',
  }]
  const start = buildShotSoundDelta({ shotNumber: 1, delivery: 'post', cues })
  const next = buildShotSoundDelta({ shotNumber: 2, delivery: 'post', cues })
  assert.match(start.crowd, /街口人群/)
  assert.match(next.crowd, /街口人群/)
  assert.match(buildSoundLine(start), /群众声：/)
  const nativeNext = buildShotSoundDelta({ shotNumber: 2, delivery: 'native', cues })
  assert.match(nativeNext.crowd, /街口人群/)
  assert.doesNotMatch(nativeNext.crowd, /延续当前群众声/)
})

test('同一场景的环境声与群众声统一到一个声音单元', () => {
  const shots = [shot(1), shot(2), shot(3)]
  const cues = [
    { kind: 'ambience' as const, unit_key: 'unit-a', unit_label: '街面声音', delivery: 'post' as const, from_shot_number: 1, to_shot_number: 2, description: '街面环境底噪' },
    { kind: 'crowd' as const, unit_key: 'unit-b', unit_label: '人群', delivery: 'post' as const, from_shot_number: 1, to_shot_number: 3, description: '人群低声' },
    { kind: 'crowd' as const, unit_key: 'unit-c', unit_label: '人群', delivery: 'post' as const, from_shot_number: 3, to_shot_number: 3, description: '人群脚步' },
  ]
  normalizeSceneSoundUnits(shots, cues)
  assert.ok(cues.every(cue => cue.unit_key === 'unit-a'))
  assert.ok(cues.every(cue => cue.unit_label === '街面声音'))
})

test('关闭声音设计写入提示词时只移除声音分区，不动画面与负面约束', () => {
  const prompt = [
    '出场人物：@阿青｜场景：@庙会街面',
    '画面调度：画面左：@阿青；画面右：无；轴线无；动作起点：阿青站着；动作终点：阿青开口',
    '声音：BGM：市井弦乐；环境声：庙会街面底噪；群众声：人群嘈杂；音效：脚步',
    '负面约束：不生成字幕',
  ].join('\n')
  const stripped = removeSoundSection(prompt)
  assert.doesNotMatch(stripped, /声音：|庙会街面底噪|人群嘈杂/)
  assert.match(stripped, /画面调度：/)
  assert.match(stripped, /负面约束：/)
})
