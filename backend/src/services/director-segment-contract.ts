/**
 * 段级拍摄方案的 AI 契约：任务书骨架与校验 schema 的**唯一来源**。
 *
 * 为什么需要这个模块：
 * 任务书是给 AI 看的字符串，schema 是给代码看的 zod 对象。两者过去各写一遍，
 * 于是「任务书要求返回裸段对象、schema 却要求 {segments:[...]}」这种不一致必然发生——
 * ep13 三段全部校验失败就是这个原因，而且任何不调真实 AI 的单测都测不出来。
 *
 * 做法：形状只在这里定义一次。
 * - 任务书的「返回严格 JSON」骨架由 describeShape 生成；
 * - 校验 schema 由 buildSchema 生成；
 * 两者同源，结构上不可能漂移。契约自检测试会扫描所有配对，不一致直接失败。
 *
 * 纯数据 + 纯函数，不读库、不调模型。
 */
import { z } from 'zod'

/** 一个字段的形状描述：既用于生成任务书骨架，也用于生成 schema。 */
export interface ShapeField {
  name: string
  /** 任务书里展示的类型提示，如 'string'、'far|mid|near' */
  type: string
  /** 是否必填；缺省为可选（AI 常省略空字段） */
  required?: boolean
  /**
   * 固定值：任务书里直接写出这个字面量，AI 不得改写。
   * 用于 segmentLabel / sceneKey 这类由系统决定、不是 AI 创作内容的字段——
   * 只给类型提示的话，模型会填自由文本（实测填成了「S01 碎石坡坡脚·落日将尽」），
   * 下游按标签匹配段就会失败。
   */
  literal?: string
  /** 嵌套对象 */
  object?: ShapeField[]
  /**
   * 数组元素形状。给 `items` 表示元素是字符串数组（如 beatIds），
   * 给 `array` 表示元素是对象数组（如 shots）。
   */
  array?: ShapeField[]
  /** 字符串数组的元素类型提示；与 array 互斥 */
  items?: string
}

/** 把形状描述渲染成任务书里的 JSON 骨架（值为类型提示或固定字面量，AI 照此填）。 */
export function describeShape(fields: ShapeField[], indent = 0): string {
  const pad = ' '.repeat(indent)
  const inner = fields.map((field) => {
    let value: string
    if (field.literal !== undefined) value = JSON.stringify(field.literal)
    else if (field.object) value = describeShape(field.object, indent + 2)
    else if (field.array) value = `[${describeShape(field.array, indent + 2)}]`
    else if (field.items) value = `["${field.items}"]`
    else value = `"${field.type}"`
    return `${pad}  "${field.name}": ${value}`
  }).join(',\n')
  return `{\n${inner}\n${pad}}`
}

/**
 * 渲染导演任务书的骨架：把 segmentLabel / sceneKey 换成这一段的真实值。
 * 这两个是系统决定的标识，不是 AI 创作内容——只给类型提示的话模型会填自由文本，
 * 下游按标签匹配段就会失败（实测填成了「S01 碎石坡坡脚·落日将尽」）。
 */
export function describeDirectorShape(segmentLabel: string, sceneKey: string): string {
  return describeShape(DIRECTOR_SEGMENT_SHAPE.map(field => {
    if (field.name === 'segmentLabel') return { ...field, literal: segmentLabel }
    if (field.name === 'sceneKey') return { ...field, literal: sceneKey }
    return field
  }))
}

/**
 * 渲染「顶层包装 + 元素骨架」：任务书里写 {arrayKey: [元素骨架]}。
 * 导演侧是单段（不包装），摄影侧是镜列表（包一层），统一用这个函数表达。
 */
export function describeWrappedShape(arrayKey: string, element: ShapeField[]): string {
  return `{\n  "${arrayKey}": [\n${describeShape(element, 4).split('\n').map(line => '  ' + line).join('\n')}\n  ]\n}`
}

/**
 * 由形状描述生成 zod schema：对象/数组/字符串按描述展开，其余放行。
 *
 * @param options.relax 指定字段名在任何层级都降为可选。用于「AI 漏写某个字段时
 *   先自修一次而不是整段作废」——严格 schema 仍然优先，relax 只在自修路径上使用。
 */
export function buildSchema(fields: ShapeField[], options: { relax?: string[] } = {}): z.ZodTypeAny {
  const relax = new Set(options.relax || [])
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const field of fields) {
    let value: z.ZodTypeAny
    if (field.object) value = buildSchema(field.object, options)
    else if (field.array) value = z.array(buildSchema(field.array, options))
    else if (field.items) value = z.array(z.string())
    else value = z.string()
    shape[field.name] = field.required && !relax.has(field.name) ? value : value.optional()
  }
  return z.object(shape)
}

/** 导演 AI 要返回的段对象：空间 + 镜头序列（不含机位）。 */
export const DIRECTOR_SEGMENT_SHAPE: ShapeField[] = [
  { name: 'segmentLabel', type: 'string', required: true },
  { name: 'sceneKey', type: 'string', required: true },
  {
    name: 'space',
    type: 'object',
    object: [
      { name: 'location', type: 'string' },
      { name: 'time', type: 'string' },
      {
        name: 'positions',
        type: 'array',
        array: [
          { name: 'name', type: 'string', required: true },
          /**
           * 这个站位主体是什么。必填：
           * - character：有名有姓的角色（可写进 castOnScreen）
           * - crowd：群众/路人等无名人物（可写进 castOnScreen）
           * - prop：道具资产（可写进 propsOnScreen）
           * - landmark：场景固定物（摊位/载具/地标）——**不是资产**，既不能写进
           *   castOnScreen 也不能写进 propsOnScreen，提示词不会给它绑参考图。
           *
           * 没有这个字段时，导演会把「糖葫芦车」和角色并列写进站位表，下游分不清
           * 它是不是资产，提示词层就照资产给它加 @，而资产库里根本没有（ep14 事故）。
           */
          { name: 'kind', type: 'character|prop|crowd|landmark', required: true },
          { name: 'side', type: 'string', required: true },
          { name: 'depth', type: 'far|mid|near', required: true },
          { name: 'note', type: 'string' },
        ],
      },
      { name: 'axisSide', type: 'string', required: true },
      { name: 'screenLeft', type: 'string' },
      { name: 'screenRight', type: 'string' },
    ],
  },
  {
    name: 'shots',
    type: 'array',
    array: [
      { name: 'shotId', type: 'string', required: true },
      { name: 'beatIds', type: 'array', items: 'beatId', required: true },
      /**
       * 这一镜画面里有哪些人。必填：画面里没有人（环境/道具/细节/空镜）必须写空数组，
       * 不允许省略——「没写」与「画面里没人」是两件不同的事，下游不能再靠猜。
       */
      { name: 'castOnScreen', type: 'array', items: '角色名', required: true },
      /**
       * 这一镜画面里有哪些**道具资产**。必填：没有道具写空数组，不允许省略。
       * 只能写本集道具资产清单里的名字；场景固定物（摊位/载具/地标）不是资产，
       * 写进 space.positions 并标 kind=landmark，不要写进这里。
       *
       * 与 castOnScreen 同一套约定：「没写」与「写了空数组」是两件事，normalize 不得默认成空。
       */
      { name: 'propsOnScreen', type: 'array', items: '道具资产名', required: true },
      { name: 'purpose', type: 'string', required: true },
      { name: 'blocking', type: 'string', required: true },
      /**
       * 这一镜的镜型（覆盖方式）。必填：导演说清这一镜是怎么覆盖的，
       * 不要再让下游从景别反推——机位反推会把特写一律判成 reaction、
       * 让 insert（细节/道具特写）永远产不出来（ep14 全集 29 镜 insert 数为 0）。
       */
      { name: 'shotFunction', type: 'establishing|master|two_shot|ots|reverse|reaction|insert|narration', required: true },
      { name: 'cutReason', type: 'string' },
      /**
       * 这一刀为什么存在（段首镜不需要）。必填且必须是下面之一：
       * 真正构成切换的只有这几种；「只是景别推近/拉远」不是切换点——
       * 同主体、同站位、同调度的两镜即使景别不同也该是一个镜（ep14 S01 前三镜事故）。
       */
      { name: 'cutType', type: 'scene_change|subject_change|insert_detail|time_jump|space_change|information_turn' },
    ],
  },
]

/**
 * 摄影 AI 要返回的机位补全：**单个镜**的 camera 与 cutReason。
 * 顶层是 {shots:[...]} 包装，元素是这里描述的形状——与导演侧同一套解析规则。
 */
export const CINEMATOGRAPHER_SHAPE: ShapeField[] = [
  { name: 'shotId', type: 'string', required: true },
  {
    name: 'camera',
    type: 'object',
    required: true,
    object: [
      { name: 'shotSize', type: 'wide|medium|medium_close|close_up', required: true },
      { name: 'angle', type: 'eye_level|high_angle|low_angle|over_shoulder', required: true },
      { name: 'movement', type: 'static|follow|push_in|pull_back', required: true },
    ],
  },
  { name: 'cutReason', type: 'string' },
  /**
   * 切换点类型。摄像岗在导演的镜头序列上补机位时必须同时定性这一刀：
   * 「换机位」不是切换理由，景别推近也不是——必须是内容层面的变化。
   * 只有机位变化而没有 cutType 的切点会在校验期被判为无效切换点。
   */
  { name: 'cutType', type: 'scene_change|subject_change|insert_detail|time_jump|space_change|information_turn' },
]

/**
 * 宽松解析：AI 可能多包一层（{segments:[...]} / {shots:[...]}）或直接回数组，
 * 这里统一解成元素数组，由调用方按需取用。
 *
 * 做法：schema 描述的是**元素**的形状。整包与数组都按「元素数组」校验——
 * - 裸对象 → 当成单元素数组；
 * - {arrayKey:[...]} → 取其数组；
 * - 裸数组 → 直接当数组。
 * 宽容只针对外层包装，元素内部字段仍严格校验，缺字段照样报错并带出路径。
 */
export function looseParse<T>(
  schema: z.ZodTypeAny,
  raw: unknown,
  arrayKey: string,
): { ok: true; items: T[] } | { ok: false; issues: string } {
  let elements: unknown
  if (Array.isArray(raw)) elements = raw
  else if (raw && typeof raw === 'object') {
    const inner = (raw as Record<string, any>)[arrayKey]
    // 包一层就取数组；否则这个对象自身就是那一个元素（AI 按任务书返回的裸段对象）。
    elements = Array.isArray(inner) ? inner : [raw]
  }
  if (elements === undefined) {
    return { ok: false, issues: 'AI 没有返回可解析的 JSON' }
  }
  const result = z.array(schema).safeParse(elements)
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues
        .map(issue => `${issue.path.join('.') || '根'}: ${issue.message}`)
        .join('；'),
    }
  }
  return { ok: true, items: result.data as T[] }
}
