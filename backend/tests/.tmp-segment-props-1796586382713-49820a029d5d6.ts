
import { DIRECTOR_SEGMENT_SHAPE, buildSchema, describeDirectorShape, looseParse } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-contract.ts"
import { normalizeSegmentPlans, validateSegmentPlans, buildDirectorSegmentPrompt } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-segment-plan.ts"
import { buildShotPlanFromSegmentPlans } from "file:///F:/work/huobao/huobao-drama/backend/src/services/beat-shot-plan.ts"
import { stripUnresolvedMentions } from "file:///F:/work/huobao/huobao-drama/backend/src/services/video-prompt-mentions.ts"

const out = {}

const beat = (id, kind, speaker, participants, seconds, text, prop) => ({
  beatId: id, kind, text, speaker, subjects: [], participants, estimatedSeconds: seconds,
  prop: prop || null, os: false, target: null, dialogueText: kind === 'dialogue' ? text : '',
})

const sheet = {
  sourceChars: 2,
  scenes: [{
    sceneId: 8, label: 'S01', location: '庙会街道·糖葫芦车旁', time: '傍晚',
    cast: ['吕小鱼', '吕树', '糖葫芦老板'], screenLeft: '吕小鱼', screenRight: '吕树',
    axisSide: 'A', spaceSource: 'contract',
    beats: [
      beat('beat-S01-1-1', 'action', '', ['吕小鱼', '吕树'], 3, '吕小鱼拉着吕树的衣袖指向路边的糖葫芦车'),
      beat('beat-S01-1-2', 'action', '', ['吕树', '糖葫芦老板'], 4, '老板把一串夹核桃的糖葫芦递到吕树手里', '夹核桃糖葫芦'),
    ],
  }],
  beats: [{ beatId: 'beat-S01-1-1' }, { beatId: 'beat-S01-1-2' }],
}

const space = {
  location: '庙会街道·糖葫芦车旁', time: '傍晚', axisSide: 'A',
  screenLeft: '吕小鱼（近处偏左）', screenRight: '吕树（近处偏右）、糖葫芦车与老板（中段偏右）',
  positions: [
    { name: '吕小鱼', kind: 'character', side: '画中偏左', depth: 'near', note: '' },
    { name: '吕树', kind: 'character', side: '画中偏右', depth: 'near', note: '' },
    { name: '糖葫芦老板', kind: 'character', side: '画右', depth: 'mid', note: '' },
    { name: '糖葫芦车', kind: 'landmark', side: '画右', depth: 'mid', note: '玻璃罩窗里插满糖葫芦' },
  ],
}

const declared = [{
  segmentLabel: 'S01', sceneKey: 'S1', space,
  shots: [
    { shotId: 'S01-SH01', beatIds: ['beat-S01-1-1'], castOnScreen: ['吕小鱼', '吕树'], propsOnScreen: [],
      shotFunction: 'master', cutType: '',
      purpose: '交代两人与糖葫芦车的空间关系', blocking: '吕小鱼拉吕树衣袖，指向画右中段的糖葫芦车', cutReason: '',
      camera: { shotSize: 'wide', angle: 'eye_level', movement: 'static' } },
    { shotId: 'S01-SH02', beatIds: ['beat-S01-1-2'], castOnScreen: ['吕树', '糖葫芦老板'], propsOnScreen: ['夹核桃糖葫芦'],
      shotFunction: 'master', cutType: 'subject_change',
      purpose: '交接道具', blocking: '老板把一串夹核桃的糖葫芦递到吕树手里', cutReason: '换主体',
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' } },
  ],
}]

// ① 契约骨架与 schema 同源：kind 与 propsOnScreen 都是必填，漏写被严格 schema 拒绝。
{
  const skeleton = describeDirectorShape('S01', 'S1')
  const strict = buildSchema(DIRECTOR_SEGMENT_SHAPE)
  const relaxed = buildSchema(DIRECTOR_SEGMENT_SHAPE, { relax: ['castOnScreen', 'propsOnScreen', 'kind', 'shotFunction'] })
  const full = { segmentLabel: 'S01', sceneKey: 'S1', space, shots: declared[0].shots }
  const noProps = { ...full, shots: [{ ...full.shots[0], propsOnScreen: undefined }] }
  const noKind = { ...full, space: { ...space, positions: [{ name: '吕小鱼', side: '画左', depth: 'near' }] } }
  out.contract = {
    skeletonHasKind: skeleton.includes('"kind"'),
    skeletonHasProps: skeleton.includes('"propsOnScreen"'),
    strictOk: looseParse(strict, full, 'segments').ok,
    strictNoPropsOk: looseParse(strict, noProps, 'segments').ok,
    strictNoPropsIssues: looseParse(strict, noProps, 'segments').ok ? '' : looseParse(strict, noProps, 'segments').issues,
    strictNoKindOk: looseParse(strict, noKind, 'segments').ok,
    relaxedNoPropsOk: looseParse(relaxed, noProps, 'segments').ok,
    relaxedNoKindOk: looseParse(relaxed, noKind, 'segments').ok,
  }
}

// ② 归一化：没写 propsOnScreen 必须是 null（与「写了空数组」严格区分）；非法 kind 留空不猜。
{
  const normalized = normalizeSegmentPlans(declared)
  const missing = normalizeSegmentPlans(declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ propsOnScreen, ...rest }) => rest),
    space: { ...segment.space, positions: segment.space.positions.map(({ kind, ...p }) => p) },
  })))
  out.normalize = {
    declared: normalized[0].shots.map(s => s.propsOnScreen),
    kinds: normalized[0].space.positions.map(p => p.kind),
    missingProps: missing[0].shots.map(s => s.propsOnScreen),
    missingKinds: missing[0].space.positions.map(p => p.kind),
  }
}

// ③ 校验：landmark 写进画内人物、道具名不在资产清单、字段漏写——都只 warning，不阻断。
{
  const expected = new Map([['S01', sheet.scenes[0].beats.map(b => b.beatId)]])
  const knownProps = ['夹核桃糖葫芦', '麻醉针管']
  const ok = validateSegmentPlans(normalizeSegmentPlans(declared), expected, { knownProps })
  const bad = normalizeSegmentPlans(declared.map(segment => ({
    ...segment,
    shots: segment.shots.map((shot, index) => index === 0
      ? { ...shot, castOnScreen: ['吕小鱼', '糖葫芦车'], propsOnScreen: ['糖葫芦车'] }
      : shot),
  })))
  const badIssues = validateSegmentPlans(bad, expected, { knownProps })
  const missing = normalizeSegmentPlans(declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ propsOnScreen, ...rest }) => rest),
    space: { ...segment.space, positions: segment.space.positions.map(({ kind, ...p }) => p) },
  })))
  out.validate = {
    okErrors: ok.filter(i => i.severity === 'error').map(i => i.ruleId),
    okWarnings: ok.filter(i => i.severity === 'warning').map(i => i.ruleId),
    badErrors: badIssues.filter(i => i.severity === 'error').map(i => i.ruleId),
    badWarnings: badIssues.filter(i => i.severity === 'warning').map(i => i.ruleId),
    missingWarnings: validateSegmentPlans(missing, expected, { knownProps })
      .filter(i => i.severity === 'warning').map(i => i.ruleId),
  }
}

// ④ 落镜：计划镜道具 = D1 声明 ∪ 节拍 prop；D1 没声明时留痕。
{
  const withProps = buildShotPlanFromSegmentPlans(sheet, declared)
  const legacy = buildShotPlanFromSegmentPlans(sheet, declared.map(segment => ({
    ...segment,
    shots: segment.shots.map(({ propsOnScreen, ...rest }) => rest),
  })))
  out.shotPlan = {
    props: withProps.shots.map(s => s.props),
    flags: withProps.shots.map(s => s.flags),
    legacyProps: legacy.shots.map(s => s.props),
    legacyFlags: legacy.shots.map(s => s.flags),
  }
}

// ⑤ 任务书必须把道具清单和 landmark 口径写给导演。
{
  const prompt = buildDirectorSegmentPrompt({
    segmentLabel: 'S01', sceneKey: 'S1', location: '庙会街道·糖葫芦车旁', time: '傍晚',
    cast: ['吕小鱼', '吕树'], coverageMode: '',
    beats: [{ beatId: 'beat-S01-1-1', kind: 'action', text: '吕小鱼指向糖葫芦车', estimatedSeconds: 3 }],
    props: ['夹核桃糖葫芦', '麻醉针管'],
  })
  out.prompt = {
    hasList: prompt.includes('夹核桃糖葫芦') && prompt.includes('麻醉针管'),
    hasKind: prompt.includes('landmark'),
    hasPropsRule: prompt.includes('propsOnScreen'),
  }
}

// ⑥ 发送稿：未进参考图的 @ 一律剥掉，已解析的保留，台词引号内不动，幂等。
{
  const known = ['吕小鱼', '吕树', '庙会街道·糖葫芦车旁']
  const prompt = [
    '人物：@吕小鱼、@吕树｜道具：@糖葫芦车',
    '轴线=以@吕小鱼—@吕树—糖葫芦车连线为关系轴线',
    '吕树说：「我要吃@糖葫芦」',
  ].join('\n')
  const first = stripUnresolvedMentions(prompt, known)
  const second = stripUnresolvedMentions(first.prompt, known)
  out.mentions = {
    prompt: first.prompt,
    stripped: first.stripped,
    idempotent: second.prompt === first.prompt && second.stripped.length === 0,
  }
}

console.log(JSON.stringify(out))
