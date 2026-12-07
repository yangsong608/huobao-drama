/**
 * 段级拍摄方案（D1）：这一段怎么拍。
 *
 * 背景：D1 原来只有 keyShots（关键镜头），并且每个关键镜头必须绑定一个 D0 关键镜头、
 * 且该映射不可修改（director-plan.ts 的 sourceD0ShotId 校验）。D0 只有 8 个关键镜头，
 * 于是 D1 结构上就不可能超过 8 个镜头——「拍摄方案」只能挑重点，无法覆盖整段。
 * 真实数据：ep11 的 D1 只有 8 个镜头，P1 切了 88 镜，83 镜没有任何导演依据。
 *
 * 本模块定义段级拍摄方案的契约：
 * - space：本段的场景位置（谁在哪、纵深、轴线）——回答「场景和空间在哪建立」
 * - shots：本段的镜头切换序列（在哪切、为什么切、每个镜的机位与调度）——回答「画面调度与镜头切换在哪定」
 *
 * 职责分工：导演 AI 写 purpose / blocking / cutReason / space；摄像 AI 写 camera 与切换点。
 * 两者共同产出同一份 shots 序列，段内节拍必须不重不漏地被覆盖。
 *
 * 纯函数、零依赖：校验与编译不读库，便于回归。
 */
import {
  CINEMATOGRAPHER_SHAPE,
  DIRECTOR_SEGMENT_SHAPE,
  describeDirectorShape,
  describeWrappedShape,
} from './director-segment-contract.js'

export type DepthLevel = 'far' | 'mid' | 'near'

/**
 * 站位主体的身份。缺这个维度时，导演会把「糖葫芦车」和角色并列写进站位表，
 * 下游分不清它是不是资产：提示词层照资产给它加 @，资产库里却没有（ep14 事故）。
 */
export type SegmentPositionKind = 'character' | 'prop' | 'crowd' | 'landmark'

/**
 * 镜型（这一镜怎么覆盖）。空字符串表示 D1 没写——校验记 warning，落镜按机位兜底并留痕。
 *
 * 为什么要 D1 显式声明：落镜层原来用 `functionFromCamera` 从景别反推镜型，
 * close_up 一律推成 reaction，于是 insert（手部/道具/细节特写）永远产不出来
 * （ep14 全集 29 镜 insert 数为 0），而 reaction 语义是「拍某人对某事的反应」，
 * 跟「拍手」完全不是一回事。镜型是创作决定，只能由导演声明。
 */
export type SegmentShotFunction =
  | 'establishing'
  | 'master'
  | 'two_shot'
  | 'ots'
  | 'reverse'
  | 'reaction'
  | 'insert'
  | 'narration'
  | ''

/**
 * 切换点类型（这一刀为什么存在）。空字符串表示没写。
 *
 * 只有这几种构成真正的切换点。**景别变化不是切换点**：同主体、同站位、同调度的两镜，
 * 哪怕一个 medium 一个 medium_close，也是一个连续画面被硬切成两刀
 * （ep14 S01-01/02/03：空镜 → 兄妹中景 → 推近对白，三刀里只有第一刀是内容变化）。
 */
export type SegmentCutType =
  | 'scene_change'
  | 'subject_change'
  | 'insert_detail'
  | 'time_jump'
  | 'space_change'
  | 'information_turn'
  | ''

export interface SegmentPosition {
  /** 主体名（人物或关键地标/生物） */
  name: string
  /**
   * 主体身份。空字符串表示 D1 没写——由校验记 warning，**不默认成 character**：
   * 猜成角色会让「糖葫芦车」重新变成可被 @ 引用的资产名。
   */
  kind: SegmentPositionKind | ''
  /** 画面方位：画左/画右/画中/坡上/坡后 */
  side: string
  /**
   * 纵深层次。空字符串表示 D1 没写——由校验报错，**不默认成 mid**。
   * 「谁在哪个纵深层」是 D1 必须建立的事实（docs/说明.md 3.2），猜一个中间层
   * 会让分镜和视频提示把远处的人拍成近景，正是位置不对的根源。
   */
  depth: DepthLevel | ''
  /** 判定依据（原文或导演说明） */
  note: string
}

export interface SegmentSpace {
  location: string
  time: string
  /** 本段所有在场主体的位置与纵深 */
  positions: SegmentPosition[]
  axisSide: string
  screenLeft: string
  screenRight: string
}

export interface SegmentShotCamera {
  shotSize: string
  angle: string
  movement: string
}

export interface SegmentShot {
  /** 段内稳定镜号，如 S01-A */
  shotId: string
  /** 本镜覆盖的剧本节拍；段内节拍必须不重不漏 */
  beatIds: string[]
  /**
   * 这一镜画面里有哪些人（角色名）。
   * `null` = D1 没写这个字段（历史方案或 AI 漏写），与「写了空数组 = 画面里没有人」严格区分。
   */
  castOnScreen: string[] | null
  /**
   * 这一镜画面里有哪些**道具资产**（本集道具清单里的名字）。
   * `null` = D1 没写这个字段，与「写了空数组 = 这一镜没有道具」严格区分。
   * 场景固定物（摊位/载具/地标）不是资产，不写进这里。
   */
  propsOnScreen: string[] | null
  /** 导演：这个镜为什么存在 */
  purpose: string
  /** 画面调度：谁在哪、做什么、朝向哪 */
  blocking: string
  /** 为什么在这里切（段首镜可为空） */
  cutReason: string
  /** 这一镜的镜型；空串 = D1 没写，落镜按机位兜底并留痕 */
  shotFunction: SegmentShotFunction
  /** 这一刀的类型；空串 = 没写。景别变化不算切换点，必须是内容层面的变化 */
  cutType: SegmentCutType
  /** 摄像：机位三要素 */
  camera: SegmentShotCamera
}

export interface SegmentPlan {
  /** D1 场次 ID */
  sceneKey: string
  /** 剧本场次标签，如 S01 */
  segmentLabel: string
  space: SegmentSpace
  shots: SegmentShot[]
}

export interface SegmentIssue {
  ruleId: string
  severity: 'error' | 'warning'
  message: string
  evidence: string
  action: string
}

const DEPTH_TEXT: Record<DepthLevel, string> = {
  far: '画面最远端',
  mid: '画面中段',
  near: '画面近处',
}

/** 纵深的中文描述；空值给「未写」，不假装是中间层。 */
function depthText(depth: DepthLevel | ''): string {
  return depth ? DEPTH_TEXT[depth] : '纵深未写'
}

/**
 * 比较两镜调度是否「同一段调度」：只去空白与标点，不做语义归一。
 * 用于 D1-SEG-MERGE / D1-SEG-CUT-WEAK 判断真重复——AI 常把同一句调度末尾的标点改一下。
 */
function normalizeBlocking(value: string): string {
  return String(value || '').replace(/[\s，。、；：！？,.;:!?…—]/g, '')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function record(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null
}

function array(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

const SHOT_SIZES = new Set(['wide', 'medium', 'medium_close', 'close_up'])
const ANGLES = new Set(['eye_level', 'high_angle', 'low_angle', 'over_shoulder'])
const MOVEMENTS = new Set(['static', 'follow', 'push_in', 'pull_back'])
const DEPTHS = new Set<DepthLevel>(['far', 'mid', 'near'])
const POSITION_KINDS = new Set<SegmentPositionKind>(['character', 'prop', 'crowd', 'landmark'])
const SHOT_FUNCTIONS = new Set<SegmentShotFunction>([
  'establishing', 'master', 'two_shot', 'ots', 'reverse', 'reaction', 'insert', 'narration',
])
const CUT_TYPES = new Set<SegmentCutType>([
  'scene_change', 'subject_change', 'insert_detail', 'time_jump', 'space_change', 'information_turn',
])
/** 画面里没有人时只可能是这两种镜型：全景交代地理，或细节插入。 */
const NO_CAST_FUNCTIONS = new Set<SegmentShotFunction>(['establishing', 'insert', 'narration'])
/**
 * 画内人物与上一镜完全相同时，只有这些切换点类型成立。
 *
 * 换场/换主体/空间变化/时间跳跃/插入细节都会改变「画面里有谁」或「人在哪」，
 * 既然画内人物一个没变、站位也没动，那这些理由就站不住；
 * 唯一成立的是信息或情绪转折（对白内容出现新事实、关系发生变化）。
 */
const SAME_CAST_CUT_TYPES = new Set<SegmentCutType>(['information_turn'])
/**
 * 「这个人在画外」的措辞。刻意不收录裸的「画外」：它大量出现在
 * 「画外传来喊声」「画外音」这类与环境声有关的句子里，按人匹配会大面积误伤。
 */
const OFFSCREEN_RE = /不入画|不露脸|不出镜|不入镜|仅入边缘|在画外|只在画外|画外或边缘/
/** 集体措辞：它覆盖全部画内人物，不再逐人匹配。 */
const COLLECTIVE_OFFSCREEN_RE = /两人|二人|俩人|所有人|全体|全员|众人|双方/

/** 把 AI 交来的段级方案归一化；不猜字段，缺的留空由校验报错。 */
export function normalizeSegmentPlans(raw: unknown): SegmentPlan[] {
  return array(raw).map((item, index) => {
    const plan = record(item) || {}
    const space = record(plan.space) || {}
    return {
      sceneKey: text(plan.sceneKey),
      segmentLabel: text(plan.segmentLabel || plan.segmentLabelKey),
      space: {
        location: text(space.location),
        time: text(space.time),
        positions: array(space.positions).map((rawPosition) => {
          const position = record(rawPosition) || {}
          const depth = text(position.depth) as DepthLevel
          const kind = text(position.kind) as SegmentPositionKind
          return {
            name: text(position.name),
            // 非法/缺失一律留空，交给校验记 warning，不替导演猜身份。
            kind: (POSITION_KINDS.has(kind) ? kind : '') as SegmentPositionKind | '',
            side: text(position.side),
            // 非法/缺失一律留空，交给校验报 D1-SEG-SPACE，不替导演选一个纵深。
            depth: (DEPTHS.has(depth) ? depth : '') as DepthLevel | '',
            note: text(position.note),
          }
        }).filter(position => position.name),
        axisSide: text(space.axisSide),
        screenLeft: text(space.screenLeft),
        screenRight: text(space.screenRight),
      },
      shots: array(plan.shots).map((rawShot, shotIndex) => {
        const shot = record(rawShot) || {}
        const camera = record(shot.camera) || {}
        const shotFunction = text(shot.shotFunction) as SegmentShotFunction
        const cutType = text(shot.cutType) as SegmentCutType
        return {
          shotId: text(shot.shotId) || `${text(plan.segmentLabel) || `SEG${index + 1}`}-${String.fromCharCode(65 + shotIndex)}`,
          beatIds: array(shot.beatIds).map(text).filter(Boolean),
          // 写了数组就是导演的声明（空数组 = 画面里没有人）；没写就是 null，绝不默认成空。
          castOnScreen: Array.isArray(shot.castOnScreen)
            ? array(shot.castOnScreen).map(text).filter(Boolean)
            : null,
          // 与 castOnScreen 同一套约定：写了空数组 = 这一镜没有道具；没写就是 null。
          propsOnScreen: Array.isArray(shot.propsOnScreen)
            ? array(shot.propsOnScreen).map(text).filter(Boolean)
            : null,
          purpose: text(shot.purpose),
          blocking: text(shot.blocking),
          cutReason: text(shot.cutReason),
          // 非法/缺失一律留空：镜型与切换点类型都是创作决定，不替导演猜。
          shotFunction: (SHOT_FUNCTIONS.has(shotFunction) ? shotFunction : '') as SegmentShotFunction,
          cutType: (CUT_TYPES.has(cutType) ? cutType : '') as SegmentCutType,
          camera: {
            shotSize: text(camera.shotSize),
            angle: text(camera.angle),
            movement: text(camera.movement),
          },
        }
      }),
    }
  })
}

/**
 * 段级方案的契约体检：判断一份**已有的**段级方案是否满足当前契约的必填事实。
 *
 * 存在的理由只有一个：契约升级后，旧版本产出的段级方案缺少 kind / propsOnScreen /
 * shotFunction / cutType。系统在新计划里原样继承这些旧段级方案，新门禁必然判它不合格，
 * 于是「重做 D1」永远采用不了、段级补齐也永远跑不到——形成死循环（ep14 v12 实测）。
 *
 * 所以继承前必须体检：不合格的段不带进新计划，交给段级补齐按新契约重新产出。
 * 这是纯函数，不读库；调用方负责把候选段级方案传进来。
 */
export function auditSegmentPlanContract(plans: unknown): {
  compatible: Array<Record<string, any>>
  dropped: Array<{ segmentLabel: string; reason: string }>
} {
  const compatible: Array<Record<string, any>> = []
  const dropped: Array<{ segmentLabel: string; reason: string }> = []
  for (const raw of array(plans)) {
    const plan = record(raw)
    if (!plan) continue
    const segmentLabel = text(plan.segmentLabel) || text(plan.sceneKey) || '未命名段'
    const space = record(plan.space) || {}
    const positions = array(space.positions).map(record).filter(Boolean) as Array<Record<string, any>>
    const shots = array(plan.shots).map(record).filter(Boolean) as Array<Record<string, any>>
    let reason = ''
    if (!positions.length) reason = '没有场景站位表'
    else {
      const noKind = positions.find(position => !POSITION_KINDS.has(text(position.kind) as SegmentPositionKind))
      if (noKind) reason = `站位「${text(noKind.name) || '未命名'}」没有身份（kind）`
    }
    if (!reason && !shots.length) reason = '没有镜头序列'
    if (!reason) {
      for (const [index, shot] of shots.entries()) {
        const label = text(shot.shotId) || `第 ${index + 1} 镜`
        const camera = record(shot.camera) || {}
        if (!Array.isArray(shot.castOnScreen)) { reason = `${label} 没有声明画内人物`; break }
        if (!Array.isArray(shot.propsOnScreen)) { reason = `${label} 没有声明画面内道具`; break }
        if (!SHOT_FUNCTIONS.has(text(shot.shotFunction) as SegmentShotFunction)) {
          reason = `${label} 没有声明镜型`; break
        }
        if (!SHOT_SIZES.has(text(camera.shotSize)) || !ANGLES.has(text(camera.angle))
          || !MOVEMENTS.has(text(camera.movement))) { reason = `${label} 机位三要素不全`; break }
        if (index > 0 && !CUT_TYPES.has(text(shot.cutType) as SegmentCutType)) {
          reason = `${label} 没有切换点类型`; break
        }
      }
    }
    if (reason) dropped.push({ segmentLabel, reason })
    else compatible.push(raw as Record<string, any>)
  }
  return { compatible, dropped }
}

/**
 * 导演写了人形但没点名（如「光柱压到半跪人影」「灯柱后分出肩膀形状」）。
 * 命中这些词说明画面里有人，不能当空镜处理。
 */
const SILHOUETTE_RE = /人影|身影|背影|侧影|剪影|人形|肩膀形状|肩膀影子|人的轮廓/
/** 姿态词：blocking 与站位备注共享同一个姿态词时，才认为说的是同一个人。 */
const POSTURE_WORDS = ['半跪', '跪', '蹲', '站', '坐', '趴', '躺', '伏', '仰', '俯', '倚']

/**
 * 把「未点名的人形」对回本段站位表里的角色。
 *
 * 只在两处都出现同一个姿态词、且唯一命中时返回；命中多个或一个都不中就返回 null，
 * 由调用方按空镜处理并留痕 —— 宁可让模型照调度文本画一个匿名人影，也不凭空指定身份。
 */
export function resolveSilhouetteCast(
  blocking: string,
  positions: Array<{ name: string; note?: string }> | undefined,
  sceneCast: string[],
): string | null {
  const blockingText = text(blocking)
  if (!SILHOUETTE_RE.test(blockingText)) return null
  let best: { name: string; score: number } | null = null
  let tied = false
  for (const position of positions || []) {
    const name = text(position.name)
    if (!name || !sceneCast.includes(name)) continue
    const note = text(position.note)
    let score = 0
    for (const word of POSTURE_WORDS) {
      if (blockingText.includes(word) && note.includes(word)) score += word.length
    }
    if (score <= 0) continue
    if (!best || score > best.score) {
      best = { name, score }
      tied = false
    } else if (score === best.score) {
      tied = true
    }
  }
  return best && !tied ? best.name : null
}

/** 解析画内人物所需的节拍事实（结构化最小集，BeatSheetBeat 与编排侧都能直接传）。 */
export interface CastBeatFact {
  kind?: string
  speaker?: string
  os?: boolean
  participants?: string[]
}

/**
 * 「这一镜画面里有谁」的唯一确定性解析器。
 *
 * 只在 D1 **没有**声明 castOnScreen 时使用（AI 漏写或历史方案）：
 * 导演写的 blocking 点名 → 本镜开口说话的人 → 节拍参与者 → 未点名的人形对回站位表。
 * D1 声明过就以声明为准，本函数不参与。
 */
export function resolveSegmentShotCast(input: {
  blocking: string
  cast: string[]
  beats: CastBeatFact[]
  positions?: Array<{ name: string; note?: string }>
}): string[] {
  const cast = input.cast.map(text).filter(Boolean)
  const blocking = text(input.blocking)
  const beats = input.beats || []
  const speaker = beats
    .find(beat => beat.kind === 'dialogue' && !beat.os && text(beat.speaker) && text(beat.speaker) !== '旁白')
    ?.speaker
  const speakerName = text(speaker)
  // 导演写「谁在哪、做什么」时就确定了这一镜谁在画面里；只用节拍参与者会把
  // 「陆昭说话、郑铎在场」的双人镜误算成单人镜。
  const mentioned = cast.filter(name => blocking.includes(name))
  if (mentioned.length) {
    return [...new Set([...mentioned, ...(speakerName && !mentioned.includes(speakerName) ? [speakerName] : [])])]
  }
  const participants = new Set(beats.flatMap(beat => (beat.participants || []).map(text)).filter(Boolean))
  const presentCast = cast.filter(name => participants.has(name))
  const withSpeaker = [...new Set([...presentCast, ...(speakerName ? [speakerName] : [])])]
  if (withSpeaker.length) return withSpeaker
  // 节拍写明在场的人即使不在场景角色表里也在画面里，不能丢。
  if (participants.size) return [...participants]
  const silhouette = resolveSilhouetteCast(blocking, input.positions, cast)
  return silhouette ? [silhouette] : []
}

/**
 * 空镜的主体：从导演调度里取第一个分句。
 * 这是对已写定文本的确定性投影（insert/establishing 镜必须有可拍主体），不是创作判断。
 */
export function noCastSubject(blocking: string): string | null {
  const value = text(blocking)
  if (!value) return null
  const first = value.split(/[；;。！!？?\n]/).map(part => part.trim()).filter(Boolean)[0] || value
  return first.slice(0, 40) || null
}

/**
 * 校验段级拍摄方案。
 *
 * 全部是硬错误：段级方案是分镜切分的唯一依据，缺一项下游就会退回启发式切分，
 * 而启发式切分正是「切分太碎、调度丢失」的来源。
 *
 * @param plans 归一化后的段级方案
 * @param expectedBeats 段内应有的剧本节拍（段标签 → 节拍 ID 列表）
 * @param options.knownProps 本集道具资产名。传了才校验 propsOnScreen 是否指向真实资产；
 *   不传就只校验字段本身是否声明过（纯函数不读库，调用方负责把清单传进来）。
 * @param options.beatSeconds 节拍 ID → 估算秒数。传了才校验单镜时长上限；不传就跳过。
 * @param options.maxShotSeconds 单镜时长上限，默认 15 秒（项目策略，不是模型能力）。
 */
/**
 * 按节拍边界给出「这一镜该切成哪几镜」的具体方案。
 *
 * 只报「超过 15 秒」模型不会算数：实测 ep14 连续两次返修，仍然把 13 + 7.75 + 4.25 秒
 * 三个节拍并成一镜。把切法算好写进返修要求，模型只需照抄，才有可执行性。
 * 纯贪心、保序、不重不漏；单个节拍本身超限时自成一镜（节拍不可再分）。
 */
function proposeShotSplit(
  beatIds: string[],
  beatSeconds: Map<string, number> | undefined,
  maxSeconds: number,
): Array<{ beatIds: string[]; seconds: number }> {
  const groups: Array<{ beatIds: string[]; seconds: number }> = []
  let current: string[] = []
  let seconds = 0
  for (const beatId of beatIds) {
    const value = Number(beatSeconds?.get(beatId) || 0)
    if (current.length && seconds + value > maxSeconds) {
      groups.push({ beatIds: current, seconds: Math.round(seconds * 10) / 10 })
      current = []
      seconds = 0
    }
    current.push(beatId)
    seconds += value
  }
  if (current.length) groups.push({ beatIds: current, seconds: Math.round(seconds * 10) / 10 })
  return groups
}

export function validateSegmentPlans(
  plans: SegmentPlan[],
  expectedBeats: Map<string, string[]>,
  options: { knownProps?: string[]; beatSeconds?: Map<string, number>; maxShotSeconds?: number } = {},
): SegmentIssue[] {
  const issues: SegmentIssue[] = []
  const add = (ruleId: string, message: string, evidence: string, action: string) => {
    issues.push({ ruleId, severity: 'error', message, evidence, action })
  }
  const warnings: SegmentIssue[] = []
  const knownProps = new Set((options.knownProps || []).map(text).filter(Boolean))
  const beatSeconds = options.beatSeconds
  const maxShotSeconds = Number(options.maxShotSeconds) > 0 ? Number(options.maxShotSeconds) : 15

  for (const [segmentLabel, beatIds] of expectedBeats) {
    const plan = plans.find(item => item.segmentLabel === segmentLabel)
    if (!plan) {
      add('D1-SEG-MISSING', `段 ${segmentLabel} 没有段级拍摄方案`, segmentLabel,
        '为该段补 segmentPlans：space（场景位置）与 shots（镜头切换序列）')
      continue
    }
    if (!plan.space.positions.length) {
      add('D1-SEG-SPACE', `段 ${segmentLabel} 没有场景位置`, segmentLabel,
        '补 space.positions：每个在场主体在哪一侧、哪个纵深层')
    }
    // 纵深是 D1 必须建立的事实：缺失不能默认成中景，否则远景的人会被拍成近景。
    for (const position of plan.space.positions) {
      if (!position.side) {
        add('D1-SEG-SPACE', `段 ${segmentLabel} 的 ${position.name} 没有画面方位`, position.name,
          '写清在画左/画右/画中/坡上/坡后')
      }
      if (!position.depth) {
        add('D1-SEG-SPACE', `段 ${segmentLabel} 的 ${position.name} 没有纵深层次`, position.name,
          '写清 far（画面最远端）/mid（画面中段）/near（画面近处）')
      }
      // 身份缺失只记 warning：AI 偶发漏字段不该让整段作废，但也不能替它猜成角色——
      // 猜成角色等于把「糖葫芦车」重新变成可被 @ 引用的资产名。
      if (!position.kind) {
        warnings.push({
          ruleId: 'D1-SEG-POS-KIND', severity: 'warning',
          message: `${segmentLabel} 的站位主体 ${position.name} 没有写身份（character/prop/crowd/landmark）`,
          evidence: position.name,
          action: '补 kind：角色写 character，群众写 crowd，道具资产写 prop，场景固定物（摊位/载具/地标）写 landmark',
        })
      }
    }
    if (!plan.space.axisSide) {
      add('D1-SEG-SPACE', `段 ${segmentLabel} 没有轴线`, segmentLabel, '补 space.axisSide')
    }
    if (!plan.shots.length) {
      add('D1-SEG-SHOT', `段 ${segmentLabel} 没有镜头切换序列`, segmentLabel, '补 shots：这一段怎么拍')
      continue
    }

    // 节拍覆盖必须不重不漏：漏了就是没拍，重复就是同一段内容拍两遍。
    const covered = new Map<string, string>()
    for (const shot of plan.shots) {
      for (const beatId of shot.beatIds) {
        const previous = covered.get(beatId)
        if (previous) {
          add('D1-SEG-BEAT-DUP', `段 ${segmentLabel} 的节拍 ${beatId} 被 ${previous} 和 ${shot.shotId} 重复覆盖`,
            beatId, '每个节拍只能属于一个镜头')
        } else {
          covered.set(beatId, shot.shotId)
        }
      }
    }
    const missing = beatIds.filter(beatId => !covered.has(beatId))
    if (missing.length) {
      add('D1-SEG-BEAT-MISS', `段 ${segmentLabel} 有 ${missing.length} 个节拍没有落到任何镜头`,
        missing.slice(0, 8).join('、'), '把这些节拍补进 shots，或说明合并到哪一镜')
    }
    const unknown = [...covered.keys()].filter(beatId => !beatIds.includes(beatId))
    if (unknown.length) {
      add('D1-SEG-BEAT-UNKNOWN', `段 ${segmentLabel} 引用了不存在的节拍`, unknown.slice(0, 8).join('、'),
        '只用本段剧本里的节拍 ID')
    }

    // 镜号必须段内唯一：分镜映射、专业岗派工和落镜都按段内镜号引用。
    const shotIdSeen = new Map<string, number>()
    plan.shots.forEach((shot, index) => {
      const label = `${segmentLabel}/${shot.shotId}`
      const previous = shotIdSeen.get(shot.shotId)
      if (previous != null) {
        add('D1-SEG-SHOT-DUP', `段 ${segmentLabel} 的镜号 ${shot.shotId} 重复（第 ${previous + 1} 与第 ${index + 1} 镜）`,
          shot.shotId, '每个镜头必须有段内唯一 shotId')
      } else {
        shotIdSeen.set(shot.shotId, index)
      }
      if (!shot.beatIds.length) add('D1-SEG-SHOT', `${label} 没有覆盖任何节拍`, label, '补 beatIds')
      if (!shot.purpose) add('D1-SEG-SHOT', `${label} 缺少 purpose`, label, '导演补这个镜的叙事目的')
      if (!shot.blocking) add('D1-SEG-BLOCKING', `${label} 缺少画面调度`, label, '补 blocking：谁在哪、做什么、朝向哪')
      // 画内人物是导演必须声明的事实，但漏写不阻断：AI 偶发漏字段时整段作废，
      // 代价是用户白跑两岗的钱。记 warning 留痕，由编排侧按同一确定性规则自修一次。
      if (shot.castOnScreen === null) {
        warnings.push({
          ruleId: 'D1-SEG-CAST', severity: 'warning',
          message: `${label} 没有写画内人物（画面里没有人请写空数组）`,
          evidence: label,
          action: '导演补 castOnScreen：这一镜画面里能看到哪些角色；环境/道具/细节镜写 []',
        })
      } else {
        // 名字必须来自本段站位表：防止 AI 编造角色名，下游按名字解析参考图会落空。
        const known = new Set(plan.space.positions.map(position => position.name))
        const unknown = shot.castOnScreen.filter(name => !known.has(name))
        if (unknown.length) {
          warnings.push({
            ruleId: 'D1-SEG-CAST-UNKNOWN', severity: 'warning',
            message: `${label} 的画内人物不在本段站位表里：${unknown.join('、')}`,
            evidence: unknown.join('、'),
            action: 'castOnScreen 只能写 space.positions 里已建站的角色名；不在场的人不要写进画内',
          })
        }
        // 站位表里标成 prop/landmark 的主体不是人：写进画内人物，下游会按角色去解析参考图。
        const nonCharacter = new Set(plan.space.positions
          .filter(position => position.kind === 'prop' || position.kind === 'landmark')
          .map(position => position.name))
        const notPerson = shot.castOnScreen.filter(name => nonCharacter.has(name))
        if (notPerson.length) {
          warnings.push({
            ruleId: 'D1-SEG-CAST-NOT-PERSON', severity: 'warning',
            message: `${label} 的画内人物里混进了非人物主体：${notPerson.join('、')}`,
            evidence: notPerson.join('、'),
            action: 'castOnScreen 只能写角色（kind=character/crowd）；道具写进 propsOnScreen，场景固定物只留在站位表里',
          })
        }
      }
      // 道具与画内人物同一套约定：漏写只记 warning，由落镜按节拍 prop 兜底并留痕。
      if (shot.propsOnScreen === null) {
        warnings.push({
          ruleId: 'D1-SEG-PROPS', severity: 'warning',
          message: `${label} 没有写画面内的道具（没有道具请写空数组）`,
          evidence: label,
          action: '导演补 propsOnScreen：这一镜画面里出现哪些道具资产；没有就写 []',
        })
      } else if (knownProps.size) {
        const unknownProps = shot.propsOnScreen.filter(name => !knownProps.has(name))
        if (unknownProps.length) {
          warnings.push({
            ruleId: 'D1-SEG-PROPS-UNKNOWN', severity: 'warning',
            message: `${label} 的道具不在本集道具资产清单里：${unknownProps.join('、')}`,
            evidence: unknownProps.join('、'),
            action: 'propsOnScreen 只能写本集道具资产清单里的名字；场景固定物（摊位/载具/地标）改写成站位表里的 kind=landmark',
          })
        }
      }
      if (index > 0 && !shot.cutReason) {
        add('D1-SEG-CUT', `${label} 缺少切换理由`, label, '摄像补 cutReason：为什么在这里切')
      }
      // 镜型必须由导演声明：落镜层从景别反推会把特写一律判成 reaction、让 insert 永远产不出来。
      // 漏写只记 warning（AI 偶发漏字段不该整段作废），落镜按机位兜底并留痕。
      if (!shot.shotFunction) {
        warnings.push({
          ruleId: 'D1-SEG-FUNCTION', severity: 'warning',
          message: `${label} 没有写镜型（shotFunction）`,
          evidence: label,
          action: `导演补 shotFunction：${[...SHOT_FUNCTIONS].join('/')}；画内无人的镜只能写 establishing 或 insert`,
        })
      } else if (Array.isArray(shot.castOnScreen) && !shot.castOnScreen.length
        && !NO_CAST_FUNCTIONS.has(shot.shotFunction)) {
        // 画面里没有人却声明成 master/reaction 等人物镜型：自相矛盾，
        // 落镜合同会判「没有在场人物」，把导演的合法空镜拦在门外（ep13 S03 五镜事故）。
        add('D1-SEG-FUNCTION', `${label} 画内没有人却声明为 ${shot.shotFunction} 镜型`, label,
          '画内无人的镜只能写 establishing（全景交代地理）或 insert（细节）；有人才写 master/reaction 等')
      }
      // 调度写明「不入画」却又声明这些人在画面里：两句话互相打架，
      // 提示词会照调度把人画出来，验收按 castOnScreen 判失败（ep14 S01-06 手部特写）。
      //
      // 判定必须**逐人、按子句**：一段调度常写成「吕树在画右抬头…；吕小鱼在画外或边缘」，
      // 按整条文本匹配会把在画内的吕树一起判错（ep14 S02-SH06 实测误伤）。
      // 只有两种情况算矛盾：
      //   ① 某个子句里既有「不入画」类措辞、又点名了这个人（而他在 castOnScreen 里）；
      //   ② 子句是集体措辞（两人/所有人/全体…）——它覆盖全部画内人物。
      if (Array.isArray(shot.castOnScreen) && shot.castOnScreen.length) {
        const clauses = String(shot.blocking || '')
          .split(/[；;。，,\n]/)
          .map(clause => clause.trim())
          .filter(Boolean)
        const offscreenClauses = clauses.filter(clause => OFFSCREEN_RE.test(clause))
        const collective = offscreenClauses.some(clause => COLLECTIVE_OFFSCREEN_RE.test(clause))
        const conflicts = collective
          ? [...shot.castOnScreen]
          : shot.castOnScreen.filter(name => offscreenClauses.some(clause => clause.includes(name)))
        if (conflicts.length) {
          add('D1-SEG-CAST-OFFSCREEN', `${label} 的调度写了 ${conflicts.join('、')} 不入画，却把他们声明在画面里`,
            shot.blocking, '调度写明不入画时 castOnScreen 不能包含他们；要拍他们就把调度改成入画')
        }
      }
      if (!SHOT_SIZES.has(shot.camera.shotSize)) {
        add('D1-SEG-CAMERA', `${label} 缺少可用的景别`, shot.camera.shotSize || '空',
          `shotSize 必须是 ${[...SHOT_SIZES].join('/')}`)
      }
      if (!ANGLES.has(shot.camera.angle)) {
        add('D1-SEG-CAMERA', `${label} 缺少可用的角度`, shot.camera.angle || '空',
          `angle 必须是 ${[...ANGLES].join('/')}`)
      }
      if (!MOVEMENTS.has(shot.camera.movement)) {
        add('D1-SEG-CAMERA', `${label} 缺少可用的运镜`, shot.camera.movement || '空',
          `movement 必须是 ${[...MOVEMENTS].join('/')}`)
      }
      // 单镜时长上限是硬约束：超了只能由导演拆成「有画面变化」的多个镜，
      // 不能留给分镜层按时间硬切——那会切出同机位、同站位、同调度的连镜，
      // 观众看到的是一个人站着发呆（ep14 S01 连续 5 镜 63.5 秒同一机位）。
      const shotSeconds = Math.round(shot.beatIds
        .reduce((sum, beatId) => sum + Number(beatSeconds?.get(beatId) || 0), 0) * 10) / 10
      if (shotSeconds > maxShotSeconds) {
        // 只写「拆成多个镜」模型不会算数：ep14 连试两次，仍然把 13+7.75+4.25 三个节拍并成一镜。
        // 直接把「按节拍边界怎么切」算出来给它照抄，才是可执行的返修要求。
        const plan = proposeShotSplit(shot.beatIds, beatSeconds, maxShotSeconds)
        add('D1-SEG-SHOT-LENGTH', `${label} 覆盖 ${shot.beatIds.length} 个节拍共 ${shotSeconds} 秒，超过单镜上限 ${maxShotSeconds} 秒`,
          shot.beatIds.join('、'),
          `按节拍边界拆成 ${plan.length} 个镜，每个镜累计不超过 ${maxShotSeconds} 秒：`
          + plan.map((group, index) => `第${index + 1}镜 ${group.beatIds.join('+')}（${group.seconds} 秒）`).join('；')
          + '。每镜都要写自己的 castOnScreen / propsOnScreen / shotFunction / cutType，不能只是复制原镜')
      }
      // 切换点必须是内容层面的变化。景别递进（wide→medium→medium_close）不是切换点：
      // 同主体、同站位、同调度的两镜即使景别不同也是一个连续画面（ep14 S01 前三镜）。
      //
      // 分两级判，与 D1-SEG-MERGE 同一套哲学：只有「调度也一字不差」才是真重复（error）；
      // 调度不同则可能是合法的覆盖变化（正反打、过肩、反应镜），只提醒导演确认（warning）。
      // 一律判 error 会误伤标准的对话覆盖语法，把整段拦在门外。
      const previousShot = index > 0 ? plan.shots[index - 1] : null
      if (previousShot) {
        const sameCast = Array.isArray(previousShot.castOnScreen) && Array.isArray(shot.castOnScreen)
          && previousShot.castOnScreen.length > 0 && shot.castOnScreen.length > 0
          && previousShot.castOnScreen.length === shot.castOnScreen.length
          && previousShot.castOnScreen.every(name => shot.castOnScreen!.includes(name))
        if (!shot.cutType) {
          // 漏写只记 warning：AI 偶发漏字段不该让整段作废，但同主体连续两镜必须写清这一刀的类型。
          warnings.push({
            ruleId: 'D1-SEG-CUTTYPE', severity: 'warning',
            message: `${label} 没有写切换点类型（cutType）`,
            evidence: `${previousShot.shotId} → ${shot.shotId}`,
            action: `补 cutType：${[...CUT_TYPES].join('/')}；只是景别推近/拉远不算切换点，那两镜应该合并`,
          })
        } else if (sameCast && !SAME_CAST_CUT_TYPES.has(shot.cutType)) {
          const sameBlocking = normalizeBlocking(previousShot.blocking) === normalizeBlocking(shot.blocking)
          const detail = `${previousShot.shotId} → ${shot.shotId}（画内同为 ${shot.castOnScreen!.join('、')}，`
            + `以 ${shot.cutType} 切开）`
          if (sameBlocking) {
            add('D1-SEG-CUT-WEAK', `${label} 与上一镜画内人物和调度都相同，只换了景别——这不是切换点`,
              detail,
              '合并这两镜，推近改用 push_in 运镜；若确实是信息/情绪转折，把 cutType 改成 information_turn 并写清转折点')
          } else {
            warnings.push({
              ruleId: 'D1-SEG-CUT-WEAK', severity: 'warning',
              message: `${label} 与上一镜画内人物相同，以 ${shot.cutType} 切开——画面里没有人或空间发生变化`,
              evidence: detail,
              action: '确认这一刀是信息/情绪转折（cutType 改 information_turn 并写清转折点）；若只是换覆盖方式可保留，否则合并',
            })
          }
        }
      }
      // 相邻两镜机位完全相同：画面上没有变化的一刀，通常是该合并却没合并。
      // 但「不同主体的两个插入特写」也会同机位（都是 close_up/high_angle），那是合法切点。
      // 所以只有调度也完全相同才判 error（真重复）；只是机位相同判 warning，交导演判断。
      if (previousShot && previousShot.camera.shotSize === shot.camera.shotSize
        && previousShot.camera.angle === shot.camera.angle
        && previousShot.camera.movement === shot.camera.movement) {
        const sameBlocking = normalizeBlocking(previousShot.blocking) === normalizeBlocking(shot.blocking)
        const cameraText = `${shot.camera.shotSize}/${shot.camera.angle}/${shot.camera.movement}`
        if (sameBlocking) {
          add('D1-SEG-MERGE', `${label} 与上一镜机位和调度都相同（${cameraText}），是同一镜被切成两段`,
            `${previousShot.shotId} → ${shot.shotId}`, '合并这两个镜头')
        } else {
          warnings.push({
            ruleId: 'D1-SEG-MERGE', severity: 'warning',
            message: `${label} 与上一镜机位相同（${cameraText}），画面没有变化`,
            evidence: `${previousShot.shotId} → ${shot.shotId}`,
            action: '若两镜主体/细节不同可保留；若只是同一内容切成两段，合并它们',
          })
        }
      }
    })
  }

  for (const plan of plans) {
    if (!expectedBeats.has(plan.segmentLabel)) {
      add('D1-SEG-UNKNOWN', `段级方案 ${plan.segmentLabel || plan.sceneKey} 不属于本集任何剧本段`,
        plan.segmentLabel || plan.sceneKey, '只为本集剧本里存在的段写方案')
    }
  }
  return [...issues, ...warnings]
}

/** 把段级方案编译成给分镜层的结构化指令：每镜覆盖哪些节拍、什么机位、为什么切。 */
export function compileSegmentPlan(plan: SegmentPlan): {
  segmentLabel: string
  space: string
  shots: Array<{
    shotId: string
    beatIds: string[]
    castOnScreen: string[] | null
    propsOnScreen: string[] | null
    shotFunction: SegmentShotFunction
    cutType: SegmentCutType
    camera: SegmentShotCamera
    blocking: string
    purpose: string
    cutReason: string
  }>
} {
  return {
    segmentLabel: plan.segmentLabel,
    space: [
      plan.space.location ? `地点=${plan.space.location}` : '',
      plan.space.time ? `时间=${plan.space.time}` : '',
      plan.space.positions.length
        ? `位置=${plan.space.positions.map(p => `${p.name}（${p.side}，${depthText(p.depth)}）`).join('／')}`
        : '',
      plan.space.axisSide ? `轴线=${plan.space.axisSide}` : '',
    ].filter(Boolean).join('；'),
    shots: plan.shots.map(shot => ({
      shotId: shot.shotId,
      beatIds: [...shot.beatIds],
      castOnScreen: shot.castOnScreen ? [...shot.castOnScreen] : null,
      propsOnScreen: shot.propsOnScreen ? [...shot.propsOnScreen] : null,
      shotFunction: shot.shotFunction,
      cutType: shot.cutType,
      camera: { ...shot.camera },
      blocking: shot.blocking,
      purpose: shot.purpose,
      cutReason: shot.cutReason,
    })),
  }
}

/** 导演 AI 的段级任务书：写空间、镜头序列、调度与切换理由，不写机位。 */
export function buildDirectorSegmentPrompt(input: {
  segmentLabel: string
  sceneKey: string
  location: string
  time: string
  cast: string[]
  beats: Array<{ beatId: string; kind: string; text: string; estimatedSeconds: number }>
  coverageMode: string
  /** 本段原文片段（逐字），让导演按原文写位置与调度，不靠猜 */
  sourceExcerpts?: string[]
  /** D0 在本段的关键镜头意图：必须落实，但落实方式可以是多个镜头 */
  d0KeyShots?: Array<{ purpose: string; blocking?: string }>
  /** 本集道具资产清单：propsOnScreen 只能写这里面的名字（场景固定物不是资产） */
  props?: string[]
  /** 场景契约：已有的左右/轴线/地理，优先沿用 */
  sceneContract?: { screenLeft?: string; screenRight?: string; axisSide?: string; geography?: string }
  /**
   * 上一次产出被门禁拦下的问题（同一段重试用）。
   * 重试必须带着「具体哪一镜、超了多少秒、和哪一镜该合并」回去，
   * 只说「再试一次」等于把同一份输入再花一次钱，产出不会变。
   */
  repairRequirements?: string[]
  /**
   * 本场的镜型覆盖规则（由 D1 已批准的 coverageMode / coverageLadder 派生）。
   * 不传的话导演会写出本场明令禁用的镜型，到 P1 才被判 error，整份计划卡住——
   * 上游的合同必须在上游交代（ep14 S03 反打镜事故）。
   */
  coverageRule?: { forbidden?: string[]; preferred?: string[]; evidence?: string } | null
}): string {
  const totalSeconds = Math.round(input.beats.reduce((sum, beat) => sum + Number(beat.estimatedSeconds || 0), 0) * 10) / 10
  const suggestedShots = Math.max(1, Math.ceil(totalSeconds / 15))
  const beats = input.beats
    .map(beat => `- ${beat.beatId}｜${beat.kind}｜约 ${beat.estimatedSeconds} 秒｜${beat.text}`)
    .join('\n')
  const excerpts = (input.sourceExcerpts || []).filter(Boolean)
  const d0Shots = (input.d0KeyShots || []).filter(item => item?.purpose)
  return [
    `你是导演。为剧本段 ${input.segmentLabel}（${input.sceneKey}）写「这一段怎么拍」的拍摄方案。`,
    `地点：${input.location}；时间：${input.time}；在场：${input.cast.join('、') || '无'}。`,
    `本集覆盖策略：${input.coverageMode || '未写'}`,
    input.sceneContract
      ? `场景契约：${[
        input.sceneContract.screenLeft ? `画左=${input.sceneContract.screenLeft}` : '',
        input.sceneContract.screenRight ? `画右=${input.sceneContract.screenRight}` : '',
        input.sceneContract.axisSide ? `轴线=${input.sceneContract.axisSide}` : '',
        input.sceneContract.geography ? `地理=${input.sceneContract.geography}` : '',
      ].filter(Boolean).join('；')}`
      : '',
    '',
    '本段原文（逐字，位置与调度必须以此为准）：',
    ...(excerpts.length ? excerpts.map(text => `「${text}」`) : ['（无原文片段，按节拍文本判断）']),
    '',
    '本段剧本节拍（必须全部落到镜头里，不重不漏）：',
    beats,
    '',
    d0Shots.length
      ? ['本集导演方案在这一段的关键镜头意图（必须落实，但可以由多个镜头组合实现）：',
        ...d0Shots.map(item => `- ${item.purpose}${item.blocking ? `｜${item.blocking}` : ''}`)].join('\n')
      : '',
    '',
    '要求：',
    '1. 先定这一段的场景位置 space.positions：每个在场主体在哪一侧（画左/画右/画中/坡上/坡后）、',
    '   在哪个纵深层（far 画面最远端／mid 画面中段／near 画面近处），并写 axisSide。',
    '   每个站位主体必须写 kind：character（有名有姓的角色）／crowd（群众、路人等无名人物）／',
    '   prop（道具资产）／landmark（场景固定物：摊位、载具、地标——它不是资产）。',
    '   位置必须来自原文，不得凭空新增地点；原文写了距离（如「坡后三十步」）必须体现为远近差别。',
    '2. 再定镜头切换序列 shots：把上面的节拍按「镜头怎么切换」分成若干镜，',
    '   每个镜写 shotId、beatIds、castOnScreen（这一镜画面里能看到哪些人）、propsOnScreen（这一镜画面里有哪些道具）、',
    '   shotFunction（这一镜的镜型）、purpose（为什么需要这个镜）、blocking（谁在哪、做什么、朝向哪），',
    '   非段首镜还要写 cutType（这一刀为什么存在，取值见第 4 条）。',
    '   重要：每个节拍 ID 只能出现在一个镜的 beatIds 里，不得重复；也不得遗漏任何节拍。',
    `3. 本段估算 ${totalSeconds} 秒。按单镜不超过 15 秒计，大约 ${suggestedShots} 个镜；`,
    '   这是上限参考，不是配额——内容不需要切就不要切。',
    '   **每个镜覆盖的节拍累计不得超过 15 秒**：超了必须自己拆成有画面变化的多个镜，',
    '   不许写一个长镜留给下游按时间切——那样切出来的镜机位站位全一样，等于一个人站着发呆。',
    '4. 切换点由内容决定，只有这几种才算：换场（scene_change）、换主体（subject_change）、',
    '   插入关键细节（insert_detail）、时间跳跃（time_jump）、空间变化（space_change）、',
    '   信息或情绪转折（information_turn）。**把选中的那个值写进 cutType**。',
    '   **景别推近/拉远不是切换点**：画内人物相同、站位没动的两镜，即使一个全景一个中近景，',
    '   也是一个连续画面，必须合成一个镜（运镜写 push_in / pull_back 即可）；',
    '   这种情况确实需要切开时，只有 information_turn 成立，并在 cutReason 写清是什么信息或情绪变了。',
    '   连续的同机位对话不要按句切；相邻两镜如果机位相同，必须合并。',
    '5. 长台词、内心 OS、旁白这类「一个人说很久」的内容，必须用 insert（想象画面/环境细节）、',
    '   reaction（听者反应）或换主体来承载，不要一个机位对着说话人拍到底。',
    '6. 同一场有威胁源（如兽）时，写清每个人的朝向：谁看威胁源、谁看对方，不要都写「面向镜头」。',
    '7. 不要写景别/角度/运镜——机位由摄像岗补。',
    `8. segmentLabel 与 sceneKey 必须原样照抄骨架里的值（${input.segmentLabel} / ${input.sceneKey}），不得改写或补充说明。`,
    '9. shotFunction 必须写，画内没有人时只能写 establishing（全景交代地理）或 insert（细节）；',
    '   有人才写 master / two_shot / ots / reverse / reaction；纯旁白写 narration。',
    (input.coverageRule?.forbidden || []).length
      ? `   本场禁用镜型：${(input.coverageRule!.forbidden || []).join('、')}（依据：${input.coverageRule?.evidence || '本集覆盖策略'}）。`
        + '禁用镜型一律不得出现在 shotFunction 里，改用未禁用的等效镜型表达同一内容。'
      : '',
    (input.coverageRule?.preferred || []).length
      ? `   本场优先镜型：${(input.coverageRule!.preferred || []).join('、')}。`
      : '',
    '10. castOnScreen 必须写，且只能写 space.positions 里已建站、且 kind 为 character 或 crowd 的名字：',
    '   画面里有人就写清是谁（只出影子/背影也写那个人的名字）；',
    '   画面里没有人（环境、道具、细节、空镜）必须写空数组 []，不得省略这个字段。',
    '   调度里写了「不入画／不露脸／仅入边缘」的人不能写进 castOnScreen。',
    '11. propsOnScreen 必须写，且只能写「本集道具资产清单」里的名字：',
    `   本集道具资产清单：${(input.props || []).filter(Boolean).join('、') || '（本集没有登记任何道具资产）'}。`,
    '   这一镜没有道具就写空数组 []，不得省略这个字段。',
    '   清单里没有的东西（摊位、载具、地标等场景固定物）不要写进 propsOnScreen——',
    '   它不是资产，提示词不会给它绑参考图；把它留在 space.positions 里并标 kind=landmark。',
    '',
    ...(input.repairRequirements || []).filter(Boolean).length
      ? [
        '上一次这一段的方案被门禁拦下。本次必须逐条修正，改完直接返回 JSON，不要解释：',
        ...(input.repairRequirements || []).filter(Boolean).map((item, index) => `${index + 1}) ${item}`),
        '',
      ]
      : [],
    // 骨架由契约生成，不手写：任务书与校验 schema 同源，结构上不可能漂移。
    `返回严格 JSON：${describeDirectorShape(input.segmentLabel, input.sceneKey)}`,
  ].filter(line => line !== '').join('\n')
}

/** 摄像 AI 的段级任务书：在导演的镜头序列上补机位与切换理由。 */
export function buildCinematographerSegmentPrompt(plan: SegmentPlan, coverageMode: string): string {
  return [
    `你是摄影（摄像）。导演已为段 ${plan.segmentLabel} 定好场景位置与镜头序列，请补机位与切换理由。`,
    `本集覆盖策略：${coverageMode || '未写'}`,
    '',
    '场景位置：',
    ...plan.space.positions.map(p => `- ${p.name}［${p.kind || '身份未写'}］：${p.side}，${depthText(p.depth)}（${p.note || '无备注'}）`),
    `轴线：${plan.space.axisSide || '未写'}`,
    '',
    '导演的镜头序列：',
    ...plan.shots.map((shot, index) => [
      `- ${shot.shotId}｜节拍 ${shot.beatIds.join('、')}`,
      `  目的：${shot.purpose || '未写'}`,
      `  调度：${shot.blocking || '未写'}`,
      `  画内人物：${Array.isArray(shot.castOnScreen) ? (shot.castOnScreen.join('、') || '无（空镜）') : '（导演未写）'}`,
      `  画面内道具：${Array.isArray(shot.propsOnScreen) ? (shot.propsOnScreen.join('、') || '无') : '（导演未写）'}`,
      `  镜型：${shot.shotFunction || '（导演未写）'}`,
      index > 0 ? '  切换理由：（待补）' : '  段首镜，不需要切换理由',
      index > 0 ? '  切换点类型：（待补）' : '',
    ].filter(line => line !== '').join('\n')),
    '',
    '要求：',
    '1. 给每个镜补 camera：shotSize（wide/medium/medium_close/close_up）、',
    '   angle（eye_level/high_angle/low_angle/over_shoulder）、movement（static/follow/push_in/pull_back）。',
    '2. 机位必须服务于已定的场景位置：远处的人不能拍成近景前景肩；',
    '   同一次切换只改一个变量；相邻两镜机位完全相同说明不该切，应回报并入前一镜。',
    '3. 给除段首镜外的每个镜补 cutReason（为什么在这里切）与 cutType（这一刀的类型）：',
    '   cutType 只能是 scene_change（换场）／subject_change（换主体）／insert_detail（插入关键细节）／',
    '   time_jump（时间跳跃）／space_change（空间变化）／information_turn（信息或情绪转折）。',
    '   **「换机位」不是切换理由，景别推近也不是**：画内人物与上一镜相同、站位没动时，',
    '   唯一成立的是 information_turn；其它情况这两镜应该合并，运镜改用 push_in / pull_back。',
    '4. 不得改导演写的 beatIds、castOnScreen、propsOnScreen、shotFunction、purpose、blocking 与场景位置。',
    '5. 画内人物为空（空镜/细节镜）时按环境或道具拍，不要为了构图把人物加进画面。',
    '6. 站位表里标 landmark 的主体是场景固定物（如摊位、载具），按场景的一部分拍，不要当成角色或可绑定参考图的资产。',
    '',
    // 骨架由契约生成，不手写：任务书与校验 schema 同源。
    `返回严格 JSON：${describeWrappedShape('shots', CINEMATOGRAPHER_SHAPE)}`,
  ].join('\n')
}
