/**
 * Drizzle schema - SQLite column mappings.
 * 自 MySQL 迁移：varchar(x)→text（SQLite 不校验长度）、int→integer、
 * boolean→integer boolean mode、时间戳仍为 text 存 ISO 字符串，表/列名不变。
 */
import { sqliteTable, text, integer, real, primaryKey } from 'drizzle-orm/sqlite-core'

export const dramas = sqliteTable('dramas', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  description: text('description'),
  genre: text('genre'),
  style: text('style').default('3d'),
  /** 项目背景（世界观/时代/地域/主线设定）：资产与剧本生成时自动拼接 */
  background: text('background'),
  /** 视觉背景（场景/光影/色彩等画面描述）：仅注入视频提示词，避免剧情梗概诱导旁白 */
  visualBackground: text('visual_background'),
  aspectRatio: text('aspect_ratio').default('16:9'),
  totalEpisodes: integer('total_episodes').default(1),
  totalDuration: integer('total_duration').default(0),
  status: text('status').notNull().default('draft'),
  thumbnail: text('thumbnail'),
  tags: text('tags'),
  metadata: text('metadata'),
  /** 项目媒体存储根目录（绝对路径）；null = 默认 DATA_ROOT/static/projects/<id> */
  storageDir: text('storage_dir'),
  /** 旁白音色（character_voices.id，V2） */
  narratorVoiceId: integer('narrator_voice_id'),
  /** 旁白形态：dialogue=对白驱动短剧；narration=旁白驱动小说改编 */
  narrationForm: text('narration_form').default('dialogue'),
  /** 项目默认 BGM（V2） */
  bgmUrl: text('bgm_url'),
  /** 来源小说（V3） */
  sourceNovelId: integer('source_novel_id'),
  /** 故事圣经五件套 JSON（V3） */
  storyBible: text('story_bible'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const episodes = sqliteTable('episodes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeNumber: integer('episode_number').notNull(),
  title: text('title').notNull(),
  content: text('content'),
  scriptContent: text('script_content'),
  description: text('description'),
  duration: integer('duration').default(0),
  status: text('status').default('draft'),
  videoUrl: text('video_url'),
  thumbnail: text('thumbnail'),
  imageConfigId: integer('image_config_id'),
  videoConfigId: integer('video_config_id'),
  /** 视频制作模式：native 原生逐镜 / comfyui 整集工作流（V3-D） */
  videoMode: text('video_mode').default('native'),
  /** ComfyUI 视频配置（video_mode=comfyui 时使用）（V3-D） */
  comfyuiConfigId: integer('comfyui_config_id'),
  /** 本集 ComfyUI 工作流快照（JSON 字符串；null = 使用配置内工作流）（V3-D） */
  comfyuiWorkflowJson: text('comfyui_workflow_json'),
  resolution: text('resolution').default('720p'),
  /** 创建该集时是否选择了全自动流程（仅记录意图，进度看 automation_status） */
  autoPipeline: integer('auto_pipeline', { mode: 'boolean' }).default(false),
  /** 自动化状态：idle / running / done / failed / stopped / interrupted */
  automationStatus: text('automation_status'),
  /** 当前阶段：rewrite / extract / asset_images / storyboards / video_prompts / videos / done */
  automationStage: text('automation_stage'),
  /** 总体进度 0-100 */
  automationProgress: integer('automation_progress').default(0),
  /** 阶段内进度文案，如「角色 2/5」 */
  automationNote: text('automation_note'),
  automationError: text('automation_error'),
  automationStartedAt: text('automation_started_at'),
  automationFinishedAt: text('automation_finished_at'),
  /** 建集时是否同时生成配音（V2） */
  autoDub: integer('auto_dub', { mode: 'boolean' }).default(false),
  /**
   * 配音交付形态：audio 生成真实录音并采用；text 只交付「配音对白」文本，
   * 不调用任何 TTS 供应商。文本模式下 dub 阶段的完成依据是当前剧本对白表。
   */
  dubMode: text('dub_mode').default('audio'),
  /** 配音状态：idle / running / done / failed / stopped */
  dubStatus: text('dub_status'),
  dubProgress: integer('dub_progress').default(0),
  dubNote: text('dub_note'),
  /** 最新字幕（SRT/ASS） */
  subtitleUrl: text('subtitle_url'),
  /** 原声策略：auto / native / ambient / silent（V2） */
  videoAudioMode: text('video_audio_mode').default('auto'),
  /** 单集 BGM */
  bgmUrl: text('bgm_url'),
  /** 当前混音计划版本（mix_revisions.id） */
  mixRevisionId: integer('mix_revision_id'),
  /** 虚拟轨（对白/原声/配乐）的混音覆盖 JSON */
  mixVirtualTracks: text('mix_virtual_tracks'),
  /** 最近一次台词抽取时间 */
  lastExtractAt: text('last_extract_at'),
  /** 当前剪辑版本（edit_revisions.id）；null 表示尚未建立剪辑版本 */
  editRevisionId: integer('edit_revision_id'),
  /** 当前剪辑计划哈希，用于混音桥快速比较 */
  editPlanHash: text('edit_plan_hash'),
  /** 时间/源素材同步哈希 */
  editSyncHash: text('edit_sync_hash'),
  /** 是否已纳入剪辑工作台（V3）；M1 只读不写 */
  editEnabled: integer('edit_enabled', { mode: 'boolean' }).default(false),
  /** 当前成片指针（权威字段） */
  currentFilmId: integer('current_film_id'),
  /** 混音页上次选择的源成片 */
  mixSourceMergeId: integer('mix_source_merge_id'),
  /** 剪辑页上次打开的工程 */
  editProjectId: integer('edit_project_id'),
  /** 来源小说章节（V3） */
  sourceChapterNo: integer('source_chapter_no'),
  sourcePartNo: integer('source_part_no'),
  /** 原著已更新，剧本/分镜待重做（V3） */
  sourceStale: integer('source_stale', { mode: 'boolean' }).default(false),
  /** 分镜拆分方案 key；空值等同 standard */
  breakdownMethod: text('breakdown_method'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const characters = sqliteTable('characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  name: text('name').notNull(),
  canonicalName: text('canonical_name'),
  identityKey: text('identity_key'),
  assetState: text('asset_state'),
  role: text('role'),
  description: text('description'),
  appearance: text('appearance'),
  styling: text('styling'),
  finalPrompt: text('final_prompt'),
  personality: text('personality'),
  imageUrl: text('image_url'),
  voiceAudioUrl: text('voice_audio_url'),
  voiceAudioName: text('voice_audio_name'),
  model3dUrl: text('model_3d_url'),
  model3dPath: text('model_3d_path'),
  model3dStatus: text('model_3d_status'),
  model3dMeta: text('model_3d_meta'),
  /** 激活音色的只读缓存（V2）：以 character_voices 为准，这里仅供列表展示 */
  voicePrompt: text('voice_prompt'),
  voiceStatus: text('voice_status'),
  referenceImages: text('reference_images'),
  seedValue: text('seed_value'),
  sortOrder: integer('sort_order'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

// Episode-Character many-to-many
export const episodeCharacters = sqliteTable('episode_characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  characterId: integer('character_id').notNull(),
  createdAt: text('created_at').notNull(),
})

// Episode-Scene many-to-many
export const episodeScenes = sqliteTable('episode_scenes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id').notNull(),
  createdAt: text('created_at').notNull(),
})

// Episode-Prop many-to-many
export const episodeProps = sqliteTable('episode_props', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  propId: integer('prop_id').notNull(),
  createdAt: text('created_at').notNull(),
})

export const scenes = sqliteTable('scenes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeId: integer('episode_id'),
  location: text('location').notNull(),
  canonicalName: text('canonical_name'),
  identityKey: text('identity_key'),
  assetState: text('asset_state'),
  time: text('time').notNull(),
  prompt: text('prompt').notNull(),
  lighting: text('lighting'),
  finalPrompt: text('final_prompt'),
  storyboardCount: integer('storyboard_count').default(1),
  imageUrl: text('image_url'),
  referenceImages: text('reference_images'),
  status: text('status').default('pending'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const storyboards = sqliteTable('storyboards', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id'),
  storyboardNumber: integer('storyboard_number').notNull(),
  title: text('title'),
  location: text('location'),
  time: text('time'),
  /** V3 里 shot_type 存的是镜头功能（master/ots/insert），不是景别；景别独立存这里。 */
  shotType: text('shot_type'),
  shotSize: text('shot_size'),
  angle: text('angle'),
  movement: text('movement'),
  result: text('result'),
  atmosphere: text('atmosphere'),
  imagePrompt: text('image_prompt'),
  videoPrompt: text('video_prompt'),
  /** 提交给生成模型的最终提示词覆盖；空表示按 video_prompt + 参考图自动组装 */
  finalPromptOverride: text('final_prompt_override'),
  bgmPrompt: text('bgm_prompt'),
  soundEffect: text('sound_effect'),
  description: text('description'),
  /** 与上一镜的转场：cut / fade / dissolve / wipe */
  transition: text('transition').default('cut'),
  /** 承接上一镜的连续性说明（尾动作、视线、空间关系） */
  continuity: text('continuity'),
  duration: integer('duration').default(0),
  composedImage: text('composed_image'),
  firstFrameImage: text('first_frame_image'),
  firstFrameRevision: integer('first_frame_revision').notNull().default(0),
  lastFrameImage: text('last_frame_image'),
  referenceImages: text('reference_images'),
  /**
   * 分镜级参考素材覆盖（人工在「参考素材」区直接改引用，不需要重生成计划）。
   *
   * JSON：`{ variants: { [assetKind:assetId]: variantId }, pinned: [{ kind, assetId, variantId?, url, name }] }`
   * - `variants`：为某个已绑定主体指定用资产包里的哪张变体图；未命中自动回退主资产。
   * - `pinned`：额外钉进本镜的参考图（可以是资产包变体、任意项目资产或上传图）。
   *
   * 落镜（storyboard-plan-apply）会清空重建 storyboard_characters / storyboard_props，
   * 但**不会**动这一列——覆盖是人工决策，重跑计划不应把它抹掉。
   */
  referenceOverrides: text('reference_overrides'),
  videoUrl: text('video_url'),
  subtitleUrl: text('subtitle_url'),
  composedVideoUrl: text('composed_video_url'),
  status: text('status').default('pending'),
  /** 内容指纹：台词抽取幂等（V2） */
  sourceHash: text('source_hash'),
  /** 自动插入的过渡分镜类型：empty / scene / text；空 = 普通分镜 */
  transitionKind: text('transition_kind'),
  /** 文字过渡主标题 */
  transitionText: text('transition_text'),
  /** 文字过渡副标题 */
  transitionSubtitle: text('transition_subtitle'),
  /** 镜头合同：覆盖类型/轴线/屏幕左右/过肩/画内画外人物/动作起止/视线/机位侧/负面约束 */
  coverageType: text('coverage_type'),
  axisSide: text('axis_side'),
  screenLeft: text('screen_left'),
  screenRight: text('screen_right'),
  foregroundShoulder: text('foreground_shoulder'),
  castOnScreen: text('cast_on_screen'),
  castOffScreen: text('cast_off_screen'),
  blockingStart: text('blocking_start'),
  blockingEnd: text('blocking_end'),
  /** 动作起点/终点：同场连续动作的成对匹配依据 */
  actionStart: text('action_start'),
  actionEnd: text('action_end'),
  gazeTarget: text('gaze_target'),
  cameraSide: text('camera_side'),
  sceneGeographyId: integer('scene_geography_id'),
  negativeConstraints: text('negative_constraints'),
  /** 卡片标签 JSON 数组；与自动标签合并展示 */
  tags: text('tags'),
  /** JSON：[{ name, side }]；画面调度里可读的背景地标与屏幕侧 */
  backgroundLandmarks: text('background_landmarks'),
  /**
   * JSON：[{ name, side, depth }]；D1 段级拍摄方案建立的站位与纵深。
   * 分镜计划直接继承，视频提示按它写「谁在近处、谁在最远端」，
   * 不允许再由提示层猜谁远谁近。
   */
  stagingJson: text('staging_json'),
  /** JSON：[{ start, end, text }]；与 video_prompt 时间帧同源 */
  segmentPlan: text('segment_plan'),
  /** 0 = 旧数据未解析；1 = 已从固定分区/旧格式解析 */
  contractVersion: integer('contract_version').notNull().default(0),
  planUnitId: text('plan_unit_id'),
  /** 五层计划版本：V3 落镜后回指计划信封 */
  planId: integer('plan_id'),
  planKind: text('plan_kind'),
  planVersion: integer('plan_version'),
  /** 生成配置快照与切片；V3 生产/生成读取，旧分镜为空 */
  generationProfileJson: text('generation_profile_json'),
  generationSlicesJson: text('generation_slices_json'),
  /** D1 关键导演镜头映射到本分镜的 JSON string[] */
  directorShotIdsJson: text('director_shot_ids_json'),
  /** 持久化所属剧本段（集内唯一，如 S01）；旧行为空时按原文摘录显式回填。 */
  segmentKey: text('segment_key'),
  stagingJobId: integer('staging_job_id'),
  /** 第四步声音增量：{ plan_id, unit_key, cue_ids, delta_text }；不是完整 BGM 风格 */
  soundCue: text('sound_cue'),
  /** 声音单元键：同场景/剧情跨镜共享，用于检查 BGM 重启与风格重复 */
  soundUnitKey: text('sound_unit_key'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 分镜拆分方案：提示词 + Skill 两段文本；内置方案启动时幂等补齐 */
export const breakdownMethods = sqliteTable('breakdown_methods', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  prompt: text('prompt').notNull().default(''),
  skill: text('skill').notNull().default(''),
  /** 覆盖下限使用的单段最长秒数；自定义方案按 15 秒兜底 */
  maxDurationSeconds: integer('max_duration_seconds').notNull().default(15),
  /** 计划层最短镜头时长 */
  minDurationSeconds: integer('min_duration_seconds').notNull().default(2),
  /** 结构化 SplitPolicy：台词原子、边界策略、钩子策略、覆盖偏好等 */
  policyJson: text('policy_json'),
  /** 归档方案保留历史，不出现在新选择列表 */
  archived: integer('archived').notNull().default(0),
  builtin: integer('builtin').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const storyboardCharacters = sqliteTable('storyboard_characters', {
  storyboardId: integer('storyboard_id').notNull(),
  characterId: integer('character_id').notNull(),
}, (table) => [
  primaryKey({ columns: [table.storyboardId, table.characterId] }),
])

export const storyboardProps = sqliteTable('storyboard_props', {
  storyboardId: integer('storyboard_id').notNull(),
  propId: integer('prop_id').notNull(),
}, (table) => [
  primaryKey({ columns: [table.storyboardId, table.propId] }),
])

/**
 * 资产包变体：同一主体（人物 / 场景 / 道具）的不同年龄、穿着、状态。
 *
 * - `assetKind` + `assetId` 指向主体；主体表本身仍保留 `image_url` 作为**主资产**，
 *   变体表里 `isPrimary=1` 的那行与之镜像同步，删变体不会让主体丢图。
 * - 分镜引用优先按 `variantId` 取变体；未指定、变体已删或图缺失时**一律回退主资产**。
 *   这条回退是硬规则：资产包只能让引用更精确，不能让任何镜头的参考图变空。
 */
export const assetVariants = sqliteTable('asset_variants', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  /** character | scene | prop */
  assetKind: text('asset_kind').notNull(),
  assetId: integer('asset_id').notNull(),
  /** 变体名，如「童年」「冬装」「受伤后」 */
  label: text('label').notNull(),
  /** JSON：{ age?, outfit?, state?, note? }，仅供筛选与提示词点名，不参与判定 */
  attributes: text('attributes_json'),
  imageUrl: text('image_url').notNull(),
  localPath: text('local_path'),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  sourceKind: text('source_kind'),
  sourceTaskId: integer('source_task_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/**
 * 资产包：稳定身份/容器（如「程铮」），只服务资产页面。
 * 资产表（characters/scenes/props）结构不动；包与资产通过 asset_package_members 关联。
 * 拍摄方案 / 分镜计划 / 落镜 / 参考素材仍按资产 ID 走，不读这两张表。
 */
export const assetPackages = sqliteTable('asset_packages', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  /** character | scene | prop */
  assetKind: text('asset_kind').notNull(),
  /** 包名 / 身份名，如「程铮」 */
  name: text('name').notNull(),
  /** 稳定身份键，与成员资产的 identityKey 一致；同一项目内唯一 */
  identityKey: text('identity_key'),
  canonicalName: text('canonical_name'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 资产包 → 资产成员：一个资产至多属于一个包；包内至多一个 is_primary。 */
export const assetPackageMembers = sqliteTable('asset_package_members', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  packageId: integer('package_id').notNull(),
  assetKind: text('asset_kind').notNull(),
  assetId: integer('asset_id').notNull(),
  isPrimary: integer('is_primary', { mode: 'boolean' }).notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 场景地理卡：俯视布局、地标、机位 A/B、轴线；一个 canonical 场景一张卡 */
export const sceneGeographies = sqliteTable('scene_geographies', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  sceneId: integer('scene_id').notNull(),
  version: integer('version').notNull().default(1),
  /** JSON：桌/窗/门/柜台/入口等俯视布局 */
  layoutJson: text('layout_json'),
  /** JSON：[{ name, screenSide }] */
  landmarksJson: text('landmarks_json'),
  /** JSON：{ A: [], B: [] } */
  cameraSidesJson: text('camera_sides_json'),
  axisLine: text('axis_line'),
  canonicalSceneId: integer('canonical_scene_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 覆盖计划：一场戏的镜头单元、覆盖类型、时长预算 */
export const coveragePlans = sqliteTable('coverage_plans', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id'),
  profileKey: text('profile_key'),
  version: integer('version').notNull().default(1),
  targetDuration: integer('target_duration').notNull().default(0),
  /** JSON：[{ unitId, beatId, coverageType, castOnScreen, castOffScreen, screenLeft, screenRight, ... }] */
  unitsJson: text('units_json'),
  /** JSON：覆盖缺口/统计 */
  summaryJson: text('summary_json'),
  status: text('status').notNull().default('draft'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 相邻镜头关系：正反打/动作匹配/视线匹配/时间跳/新场景 */
export const shotRelations = sqliteTable('shot_relations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  fromShotId: integer('from_shot_id').notNull(),
  toShotId: integer('to_shot_id').notNull(),
  relation: text('relation'),
  axisSide: text('axis_side'),
  expectedScreenDirection: text('expected_screen_direction'),
  tailFrameRef: text('tail_frame_ref'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** L2 视觉预检报告：生成前用合同 + 参考图/首帧对照；verdict=block 时门禁阻断 */
export const visualPreflightReports = sqliteTable('visual_preflight_reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  storyboardId: integer('storyboard_id').notNull(),
  contractVersion: integer('contract_version').notNull().default(0),
  /** 提示词内容指纹：合同/提示词变化后旧报告失效 */
  promptHash: text('prompt_hash'),
  verdict: text('verdict').notNull().default('warn'),
  checksJson: text('checks_json'),
  issuesJson: text('issues_json'),
  evidenceJson: text('evidence_json'),
  model: text('model'),
  provider: text('provider'),
  createdAt: text('created_at').notNull(),
})

/** L3 生成后验收：成片抽帧 + 合同/邻镜尾帧/参考图；verdict=fail 时禁止进入装配 */
export const acceptanceReports = sqliteTable('acceptance_reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  storyboardId: integer('storyboard_id').notNull(),
  taskId: integer('task_id'),
  videoUrl: text('video_url'),
  /** 视频路径/大小/mtime 指纹：重生成后旧报告失效 */
  videoFingerprint: text('video_fingerprint'),
  contractVersion: integer('contract_version').notNull().default(0),
  verdict: text('verdict').notNull().default('warn'),
  checksJson: text('checks_json'),
  issuesJson: text('issues_json'),
  evidenceJson: text('evidence_json'),
  audioJson: text('audio_json'),
  model: text('model'),
  provider: text('provider'),
  createdAt: text('created_at').notNull(),
})

/** 过渡分镜关系：时间/场景/人物/插入/文字；过渡分镜本身仍是 storyboards 行 */
export const transitionShots = sqliteTable('transition_shots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  fromShotId: integer('from_shot_id').notNull(),
  toShotId: integer('to_shot_id').notNull(),
  kind: text('kind').notNull(),
  reason: text('reason'),
  timeCue: text('time_cue'),
  locationCue: text('location_cue'),
  characterCue: text('character_cue'),
  duration: integer('duration').notNull().default(2),
  contractId: integer('contract_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const aiServiceConfigs = sqliteTable('ai_service_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  serviceType: text('service_type').notNull(),
  provider: text('provider'),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKey: text('api_key').notNull(),
  model: text('model'),
  endpoint: text('endpoint'),
  queryEndpoint: text('query_endpoint'),
  priority: integer('priority').default(0),
  isDefault: integer('is_default', { mode: 'boolean' }).default(false),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  settings: text('settings'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // 注意: 此表无 deleted_at
})

export const aiServiceProviders = sqliteTable('ai_service_providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  displayName: text('display_name'),
  serviceType: text('service_type').notNull(),
  provider: text('provider').notNull(),
  defaultUrl: text('default_url'),
  presetModels: text('preset_models'),
  description: text('description'),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const stylePresets = sqliteTable('style_presets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  value: text('value').notNull(),
  prompt: text('prompt').notNull(),
  description: text('description'),
  sortOrder: integer('sort_order').default(0),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // 注意: 此表无 deleted_at（硬删除），value 列有唯一索引（见 sqlite-schema.ts DDL）
})

// 统一生成任务表：图片/视频生成共用，type 区分，生成参数存 params(JSON)
export const sysTask = sqliteTable('sys_task', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  configId: integer('config_id'),
  configBaseUrl: text('config_base_url'),
  stage: text('stage'),
  errorCode: text('error_code'),
  type: text('type').notNull(), // image | video | audio | text
  /** 直接归属剧集；写任务时解析，历史任务为空时仍按下方关联键归属 */
  episodeId: integer('episode_id'),
  storyboardId: integer('storyboard_id'),
  /** AI 过渡任务指向 video_transitions.id；此时 storyboard_id 为空 */
  transitionId: integer('transition_id'),
  directorSketchId: integer('director_sketch_id'),
  dramaId: integer('drama_id'),
  sceneId: integer('scene_id'),
  characterId: integer('character_id'),
  propId: integer('prop_id'),
  provider: text('provider'),
  prompt: text('prompt'),
  model: text('model'),
  // image: {size, frameType, referenceImages[]}
  // video: {referenceMode, firstFrameUrl, lastFrameUrl, referenceImageUrls[], referenceVideoUrls[], referenceAudioUrls[], referenceFileUrl, referenceLinkUrl, generateAudio, duration, aspectRatio, resolution, seed, promptExtend, watermark}
  params: text('params'),
  taskId: text('task_id'),
  resultUrl: text('result_url'),
  localPath: text('local_path'),
  status: text('status').default('processing'),
  errorMsg: text('error_msg'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
})

// 批量视频任务：后端持久化调度，一集同时只保留一个运行中批次
export const videoBatchJobs = sqliteTable('video_batch_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id'),
  /** running / done / stopped */
  status: text('status').default('running'),
  concurrency: integer('concurrency').default(1),
  stopRequested: integer('stop_requested', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  finishedAt: text('finished_at'),
})

export const videoBatchItems = sqliteTable('video_batch_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  batchId: integer('batch_id').notNull(),
  storyboardId: integer('storyboard_id').notNull(),
  position: integer('position').notNull(),
  /** queued / submitting / processing / completed / failed / stopped */
  status: text('status').default('queued'),
  /** sys_task.id；submitting 时为空，重启后据此接管已提交任务 */
  taskId: integer('task_id'),
  requestJson: text('request_json'),
  error: text('error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

// 分镜分块拆分任务：整集剧本按场次切块逐次调用模型并即时保存，失败/重启后可从断点续拆
export const storyboardSplitJobs = sqliteTable('storyboard_split_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  /** pending / running / done / failed / interrupted */
  status: text('status').default('pending'),
  message: text('message').notNull(),
  model: text('model'),
  configId: integer('config_id'),
  /** JSON：{ index, label, script, status, shots, error }[] */
  chunks: text('chunks').notNull(),
  totalChunks: integer('total_chunks').notNull().default(0),
  completedChunks: integer('completed_chunks').notNull().default(0),
  shotCount: integer('shot_count').notNull().default(0),
  errorMsg: text('error_msg'),
  /** 块间暂停请求：当前块完成后不再启动下一块（D10） */
  pauseRequested: integer('pause_requested').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  finishedAt: text('finished_at'),
})

// V3 落镜任务：把获批的分镜/声音计划对同步写入真实分镜
export const storyboardPipelineJobs = sqliteTable('storyboard_pipeline_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  /** pending / running / interrupted / done / failed */
  status: text('status').default('pending'),
  /** apply：唯一落镜阶段 */
  stage: text('stage').default('apply'),
  /** 唯一 V3 五层计划链 */
  chainKey: text('chain_key').notNull().default('v3-five-layer'),
  chainVersion: text('chain_version').default('1'),
  parametersJson: text('parameters_json'),
  snapshotJson: text('snapshot_json'),
  currentStepKey: text('current_step_key'),
  /** 本轮实际开始时间；续跑时重置，用于墙钟预算 */
  runStartedAt: text('run_started_at'),
  message: text('message').notNull(),
  model: text('model'),
  configId: integer('config_id'),
  totalShots: integer('total_shots').notNull().default(0),
  repairedShots: integer('repaired_shots').notNull().default(0),
  validatedShots: integer('validated_shots').notNull().default(0),
  failedShots: integer('failed_shots').notNull().default(0),
  currentShotNumber: integer('current_shot_number'),
  soundUnits: integer('sound_units').notNull().default(0),
  /** none / running / done / failed */
  soundStatus: text('sound_status').notNull().default('none'),
  /** JSON：预拆分段与每镜状态 */
  stateJson: text('state_json'),
  errorMsg: text('error_msg'),
  pauseRequested: integer('pause_requested').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  finishedAt: text('finished_at'),
})

export const storyboardV2Plans = sqliteTable('storyboard_v2_plans', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  /** v2 = 旧覆盖计划，v3 = 五层计划文档，director = D0/D1 导演预演 */
  planKind: text('plan_kind').notNull().default('v2'),
  /** director 专用：preproduction=D0，production=D1 */
  stage: text('stage'),
  /** director 计划族；D0 首版为族根，D1 指向 D0 */
  familyId: integer('family_id'),
  sourcePlanId: integer('source_plan_id'),
  sourcePlanVersion: integer('source_plan_version'),
  sourceKind: text('source_kind'),
  sourceHash: text('source_hash'),
  planHash: text('plan_hash'),
  schemaVersion: integer('schema_version'),
  skillVersionsJson: text('skill_versions_json'),
  knowledgeVersionsJson: text('knowledge_versions_json'),
  assetVersionsJson: text('asset_versions_json'),
  approvedBy: text('approved_by'),
  approvedAt: text('approved_at'),
  approvalNote: text('approval_note'),
  /** V3 不可变修订谱系：新计划引用被修订版本，原行与 plan_json 永不覆盖。 */
  revisionOfPlanId: integer('revision_of_plan_id'),
  revisionOfPlanVersion: integer('revision_of_plan_version'),
  revisionReason: text('revision_reason'),
  revisionDiffJson: text('revision_diff_json'),
  revisedBy: text('revised_by'),
  revisedAt: text('revised_at'),
  /** 每集同 kind/stage 递增的计划版本 */
  version: integer('version').notNull().default(1),
  /** draft / reviewed / confirmed / approved / superseded */
  status: text('status').notNull().default('draft'),
  /** V2Plan 全量 JSON：beats、shots、issues、diagnostics；director 为 D0/D1 文档 */
  planJson: text('plan_json').notNull(),
  issuesJson: text('issues_json'),
  confirmedAt: text('confirmed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const directorSketches = sqliteTable('director_sketches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planId: integer('plan_id').notNull(),
  planVersion: integer('plan_version').notNull(),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  stage: text('stage').notNull(),
  directorShotId: text('director_shot_id').notNull(),
  prompt: text('prompt').notNull(),
  negativePrompt: text('negative_prompt'),
  referenceImagesJson: text('reference_images_json'),
  size: text('size'),
  status: text('status').notNull().default('pending'),
  taskId: integer('task_id'),
  assetUrl: text('asset_url'),
  localPath: text('local_path'),
  errorMsg: text('error_msg'),
  createdBy: text('created_by'),
  approvedBy: text('approved_by'),
  approvedAt: text('approved_at'),
  approvalNote: text('approval_note'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const scriptAdaptations = sqliteTable('script_adaptations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  version: integer('version').notNull().default(1),
  d0PlanId: integer('d0_plan_id').notNull(),
  d0PlanVersion: integer('d0_plan_version').notNull(),
  d0Hash: text('d0_hash').notNull(),
  sourceHash: text('source_hash'),
  scriptHash: text('script_hash').notNull(),
  coverageJson: text('coverage_json').notNull(),
  issuesJson: text('issues_json'),
  status: text('status').notNull().default('draft'),
  createdBy: text('created_by'),
  approvedBy: text('approved_by'),
  approvedAt: text('approved_at'),
  approvalNote: text('approval_note'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const storyboardSkeletons = sqliteTable('storyboard_skeletons', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  jobId: integer('job_id').notNull(),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  chunkIndex: integer('chunk_index'),
  storyboardNumber: integer('storyboard_number').notNull(),
  sceneId: integer('scene_id'),
  title: text('title'),
  location: text('location'),
  time: text('time'),
  /** JSON number[] */
  characterIds: text('character_ids'),
  /** JSON number[] */
  propIds: text('prop_ids'),
  duration: integer('duration').default(0),
  transition: text('transition').default('cut'),
  continuity: text('continuity'),
  /** 计划层：动作起点/终点、覆盖类型、台词原子单元与边界契约 */
  actionStart: text('action_start'),
  actionEnd: text('action_end'),
  coverageType: text('coverage_type'),
  /** establishing / action / dialogue / reaction / insert / transition */
  shotType: text('shot_type'),
  subject: text('subject'),
  /** 长镜头单元；同单元的连续生成段共享机位与轴线 */
  planUnitId: text('plan_unit_id'),
  /** JSON：本镜包含的语义节拍 */
  beatPlanJson: text('beat_plan_json'),
  /** JSON：{ initial, action, result } */
  actionArcJson: text('action_arc_json'),
  /** JSON：{ speaker, basis }；原文发声动作推导台词要求 */
  speechRequirementJson: text('speech_requirement_json'),
  /** JSON：{ compressed, sourceBeatCount }；连续无台词节拍压缩标记 */
  narrativeRunJson: text('narrative_run_json'),
  /** JSON：[{ speaker, text, sourceQuote, order }] */
  speechSegmentsJson: text('speech_segments_json'),
  /** speech / action / reaction / scene / time */
  boundaryType: text('boundary_type'),
  /** 可选过渡词；只允许单侧出现 */
  boundaryWord: text('boundary_word'),
  /** JSON：本镜尾状态、下一镜起状态、剧集场景常量快照 */
  boundaryOutJson: text('boundary_out_json'),
  screenLeft: text('screen_left'),
  screenRight: text('screen_right'),
  axisSide: text('axis_side'),
  landmarkSide: text('landmark_side'),
  /** 镜头意图：dialogue / exposition / character_intro / combat / competition / action / transition / empty */
  intentType: text('intent_type'),
  /** JSON：NarrationPlan；战斗/比拼/动作镜默认 none */
  narrationJson: text('narration_json'),
  /** JSON：ActionPlan；动作编排、特效、机位、声音与题材风格 */
  actionPlanJson: text('action_plan_json'),
  planVersion: integer('plan_version').notNull().default(1),
  /** 预拆动作摘要：只写谁做什么，不写最终台词/完整提示词 */
  actionSummary: text('action_summary').notNull(),
  /** 本镜覆盖的小说/剧本原文摘录，逐字截取；修补阶段据此补台词，禁止创作 */
  sourceExcerpt: text('source_excerpt').notNull(),
  /** 持久化所属剧本段；与分镜行同一身份，避免同物理场景跨段误归属。 */
  segmentKey: text('segment_key'),
  /** JSON string[]：本镜覆盖的 V3 Beat，供下游按身份而非文本相似度复用。 */
  beatIdsJson: text('beat_ids_json'),
  /** draft / repairing / repaired / validated / manual / skipped */
  status: text('status').notNull().default('draft'),
  storyboardId: integer('storyboard_id'),
  attempts: integer('attempts').notNull().default(0),
  issuesJson: text('issues_json'),
  repairLogJson: text('repair_log_json'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

// 链式分镜流水线：链定义、步骤插件、规则包、项目/剧集覆盖与步骤级运行记录
/**
 * 场景地理契约：同场建立镜确定的画面常量与场景布局，后续镜头只读沿用。
 * 目前来源为同场第一个带左右/轴线的骨架；manual 预留人工编辑。
 */
export const sceneContracts = sqliteTable('scene_contracts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  sceneId: integer('scene_id').notNull(),
  sceneName: text('scene_name'),
  location: text('location'),
  time: text('time'),
  screenLeft: text('screen_left'),
  screenRight: text('screen_right'),
  axisSide: text('axis_side'),
  landmarkSide: text('landmark_side'),
  /** JSON：布局、地标、出入口、固定道具、光线与景深层次 */
  geographyJson: text('geography_json'),
  /** establishing_shot / manual */
  sourceType: text('source_type').notNull().default('establishing_shot'),
  sourceJobId: integer('source_job_id'),
  sourceEpisodeId: integer('source_episode_id'),
  sourceShotNumber: integer('source_shot_number'),
  version: integer('version').notNull().default(1),
  status: text('status').notNull().default('draft'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const pipelineChains = sqliteTable('pipeline_chains', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  version: text('version').notNull().default('1'),
  definitionJson: text('definition_json').notNull(),
  builtin: integer('builtin').notNull().default(1),
  enabled: integer('enabled').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const pipelinePlugins = sqliteTable('pipeline_plugins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull(),
  name: text('name').notNull(),
  version: text('version').notNull().default('1'),
  kind: text('kind').notNull(),
  manifestJson: text('manifest_json').notNull(),
  builtin: integer('builtin').notNull().default(1),
  enabled: integer('enabled').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const pipelineRulePacks = sqliteTable('pipeline_rule_packs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull(),
  name: text('name').notNull(),
  version: text('version').notNull().default('1'),
  rulesJson: text('rules_json').notNull(),
  builtin: integer('builtin').notNull().default(1),
  enabled: integer('enabled').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const pipelineChainOverrides = sqliteTable('pipeline_chain_overrides', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** global / project / episode */
  scopeType: text('scope_type').notNull().default('global'),
  scopeId: integer('scope_id').notNull().default(0),
  chainKey: text('chain_key').notNull(),
  overridesJson: text('overrides_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const pipelineStepRuns = sqliteTable('pipeline_step_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  jobId: integer('job_id').notNull(),
  stepKey: text('step_key').notNull(),
  stepVersion: text('step_version'),
  /** episode / chunk / shot */
  scope: text('scope').notNull(),
  /** chunk-0 / shot-12 / episode */
  itemKey: text('item_key').notNull().default('episode'),
  /** pending / running / passed / failed / skipped / manual */
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  issuesJson: text('issues_json'),
  inputJson: text('input_json'),
  outputJson: text('output_json'),
  promptHash: text('prompt_hash'),
  knowledgeHash: text('knowledge_hash'),
  rulePackHash: text('rule_pack_hash'),
  model: text('model'),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

// 第四步声音设计：一集一份计划，cue 可跨多个分镜甚至跨场
export const soundPlans = sqliteTable('sound_plans', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  version: integer('version').notNull().default(1),
  /** pending / running / done / failed */
  status: text('status').notNull().default('pending'),
  planJson: text('plan_json'),
  validationJson: text('validation_json'),
  fingerprint: text('fingerprint'),
  model: text('model'),
  configId: integer('config_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const soundCues = sqliteTable('sound_cues', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planId: integer('plan_id').notNull(),
  unitKey: text('unit_key').notNull(),
  unitLabel: text('unit_label'),
  /** bgm / ambience / sfx / silence */
  kind: text('kind').notNull(),
  /** 计划阶段稳定镜号；落镜前即可保存。 */
  planShotId: text('plan_shot_id'),
  /** 计划阶段稳定结束镜号；跨镜 cue 不得用真实编号代替。 */
  toPlanShotId: text('to_plan_shot_id'),
  /** 落镜后才建立真实分镜关系。 */
  fromShotId: integer('from_shot_id'),
  toShotId: integer('to_shot_id'),
  fromShotNumber: integer('from_shot_number'),
  toShotNumber: integer('to_shot_number'),
  startMs: integer('start_ms'),
  endMs: integer('end_ms'),
  description: text('description').notNull(),
  intensity: text('intensity'),
  entry: text('entry'),
  exit: text('exit'),
  /** native / post */
  delivery: text('delivery').default('native'),
  sortOrder: integer('sort_order').notNull().default(0),
  /** 当前激活的声音设计生成素材 */
  assetId: integer('asset_id'),
  /** idle / running / ready / failed */
  generationStatus: text('generation_status').default('idle'),
  generationError: text('generation_error'),
  generatedAt: text('generated_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

// 分镜动作检验任务：拆分完成/全自动/手动触发，一次任务保存问题、窗口、逐镜状态与修复快照
export const storyboardAuditJobs = sqliteTable('storyboard_audit_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  /** manual / split / automation */
  trigger: text('trigger').notNull().default('manual'),
  /** pending / preparing / auditing / repairing / rechecking / done / failed / interrupted */
  status: text('status').notNull().default('pending'),
  /** wait_prompts / rule / semantic / repair / recheck */
  phase: text('phase'),
  totalShots: integer('total_shots').notNull().default(0),
  totalWindows: integer('total_windows').notNull().default(0),
  completedWindows: integer('completed_windows').notNull().default(0),
  issueCount: integer('issue_count').notNull().default(0),
  errorCount: integer('error_count').notNull().default(0),
  warningCount: integer('warning_count').notNull().default(0),
  infoCount: integer('info_count').notNull().default(0),
  repairableCount: integer('repairable_count').notNull().default(0),
  fixedCount: integer('fixed_count').notNull().default(0),
  manualCount: integer('manual_count').notNull().default(0),
  /** pending / running / done / partial / skipped_no_model / failed / truncated */
  semanticStatus: text('semantic_status').notNull().default('pending'),
  /** none / running / done / skipped / rolled_back / failed */
  repairStatus: text('repair_status').notNull().default('none'),
  rollback: integer('rollback', { mode: 'boolean' }).notNull().default(false),
  model: text('model'),
  configId: integer('config_id'),
  issuesJson: text('issues_json'),
  windowsJson: text('windows_json'),
  shotStatusJson: text('shot_status_json'),
  summaryJson: text('summary_json'),
  snapshotJson: text('snapshot_json'),
  repairLogJson: text('repair_log_json'),
  fingerprintsJson: text('fingerprints_json'),
  /** 创建任务时的检验策略快照 */
  policyJson: text('policy_json'),
  errorMsg: text('error_msg'),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const videoMerges = sqliteTable('video_merges', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id'),
  dramaId: integer('drama_id'),
  title: text('title'),
  provider: text('provider'),
  model: text('model'),
  status: text('status').default('pending'),
  scenes: text('scenes'), // JSON
  mergedUrl: text('merged_url'),
  duration: integer('duration'),
  taskId: text('task_id'),
  errorMsg: text('error_msg'),
  /** 版本类型：concat（纯拼接）/ mix（配音+字幕+BGM）（V2） */
  kind: text('kind').default('concat'),
  /** 幂等指纹：分镜集合 + 混音参数（V2） */
  sourceHash: text('source_hash'),
  /** AI 过渡断点快照（JSON）：used/fallback 与时长，scenes 仍只存镜头（V3） */
  transitions: text('transitions'),
  subtitleUrl: text('subtitle_url'),
  dialogueTrackUrl: text('dialogue_track_url'),
  bgmUrl: text('bgm_url'),
  mixOptions: text('mix_options'), // JSON
  /** 成片来源：legacy 旧拼接 / export 导出产物 / edit 剪辑渲染 */
  origin: text('origin').default('legacy'),
  /** 作为工程源成片时指向的源（成片中心） */
  sourceMergeId: integer('source_merge_id'),
  /** 由哪次导出产出 */
  exportId: integer('export_id'),
  /** 由哪次剪辑版本渲染产出 */
  editRevisionId: integer('edit_revision_id'),
  /** 由哪次混音版本参与产出 */
  mixRevisionId: integer('mix_revision_id'),
  /** 产出时的计划哈希 */
  planHash: text('plan_hash'),
  /** 是否烧录字幕 */
  subtitleBurned: integer('subtitle_burned', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
  deletedAt: text('deleted_at'),
})

// AI 过渡片段：相邻两镜断点，一断点一行；同集同断点唯一
export const videoTransitions = sqliteTable('video_transitions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id'),
  fromStoryboardId: integer('from_storyboard_id').notNull(),
  toStoryboardId: integer('to_storyboard_id').notNull(),
  /** ai / empty / scene / text；历史行按 ai 处理 */
  kind: text('kind').notNull().default('ai'),
  /** scene 类型使用的场景资产 */
  sceneId: integer('scene_id'),
  /** text 类型主标题/副标题 */
  textContent: text('text_content'),
  textSubtitle: text('text_subtitle'),
  /** fade 类型的本地转场样式：dissolve / dip-black / dip-white / wipe-left / slide-left / circle-open */
  style: text('style'),
  /** 合片两端处理：fade / cut */
  edgeMode: text('edge_mode').notNull().default('fade'),
  fromVideoUrl: text('from_video_url'),
  toVideoUrl: text('to_video_url'),
  firstFrameUrl: text('first_frame_url'),
  lastFrameUrl: text('last_frame_url'),
  /** 用户上传的出帧槽位图：非空时替代 first_frame_url 参与生成与 hash */
  firstFrameUploadUrl: text('first_frame_upload_url'),
  /** 用户上传的入帧槽位图：非空时替代 last_frame_url 参与生成与 hash */
  lastFrameUploadUrl: text('last_frame_upload_url'),
  /** 追加参考图列表（JSON 数组文本）：以 reference_image 角色随首尾帧一并提供 */
  referenceImageUrls: text('reference_image_urls'),
  /** 来源视频指纹：URL + 文件大小/mtime，用于复用与过期判断 */
  sourceHash: text('source_hash'),
  prompt: text('prompt'),
  /** ai = 视觉模型分析首尾帧生成；fallback = 文字模板回退；manual = 用户编辑后锁定 */
  promptSource: text('prompt_source'),
  provider: text('provider'),
  model: text('model'),
  configId: integer('config_id'),
  configBaseUrl: text('config_base_url'),
  durationRequested: real('duration_requested'),
  /** 按模型档位折算后的请求时长，落库便于复现 */
  durationEffective: real('duration_effective'),
  durationActual: real('duration_actual'),
  audioMode: text('audio_mode').default('ambient'),
  status: text('status').default('pending'),
  videoUrl: text('video_url'),
  sysTaskId: integer('sys_task_id'),
  errorMsg: text('error_msg'),
  /** 0 = 用户跳过该断点 */
  enabled: integer('enabled', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
})

export const props = sqliteTable('props', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  name: text('name').notNull(),
  canonicalName: text('canonical_name'),
  identityKey: text('identity_key'),
  assetState: text('asset_state'),
  type: text('type'),
  description: text('description'),
  prompt: text('prompt'),
  finalPrompt: text('final_prompt'),
  imageUrl: text('image_url'),
  referenceImages: text('reference_images'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const assets = sqliteTable('assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id'),
  episodeId: integer('episode_id'),
  storyboardId: integer('storyboard_id'),
  storyboardNum: integer('storyboard_num'),
  name: text('name'),
  description: text('description'),
  type: text('type'),
  category: text('category'),
  url: text('url'),
  thumbnailUrl: text('thumbnail_url'),
  localPath: text('local_path'),
  fileSize: integer('file_size'),
  mimeType: text('mime_type'),
  width: integer('width'),
  height: integer('height'),
  duration: integer('duration'),
  format: text('format'),
  imageGenId: integer('image_gen_id'),
  videoGenId: integer('video_gen_id'),
  sourceKind: text('source_kind'),
  sourceTaskId: integer('source_task_id'),
  sourceFingerprint: text('source_fingerprint'),
  mediaSha256: text('media_sha256'),
  isFavorite: integer('is_favorite', { mode: 'boolean' }).default(false),
  viewCount: integer('view_count').default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 远程接力已配对设备：只存令牌哈希；revoked_at/expires_at 任一失效即拒绝 */
export const remoteDevices = sqliteTable('remote_devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  tokenHash: text('token_hash').notNull(),
  scope: text('scope').notNull().default('full'),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at'),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  userAgent: text('user_agent'),
  lastIp: text('last_ip'),
})

// ===== V2 新增表 =====

/** 音色档案：一个可复现的声音。旁白 scope='narrator' 且 characterId 为 null */
export const characterVoices = sqliteTable('character_voices', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  characterId: integer('character_id'),
  scope: text('scope').notNull().default('character'),
  name: text('name').notNull(),
  source: text('source').notNull().default('design'),
  provider: text('provider'),
  model: text('model'),
  externalVoiceId: text('external_voice_id'),
  voicePrompt: text('voice_prompt'),
  voicePromptSource: text('voice_prompt_source').default('llm'),
  designInstruct: text('design_instruct'),
  refAudioUrl: text('ref_audio_url'),
  refText: text('ref_text'),
  xVectorOnly: integer('x_vector_only', { mode: 'boolean' }).default(false),
  sampleUrl: text('sample_url'),
  sampleText: text('sample_text'),
  gender: text('gender'),
  ageRange: text('age_range'),
  pitch: text('pitch'),
  speed: real('speed').default(1.0),
  emotion: text('emotion'),
  language: text('language').default('Chinese'),
  seed: integer('seed'),
  consentConfirmedAt: text('consent_confirmed_at'),
  status: text('status').default('draft'),
  error: text('error'),
  isActive: integer('is_active', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 台词行：最小配音单位；storyboard_id 为空表示绝对锚点 */
export const storyboardLines = sqliteTable('storyboard_lines', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storyboardId: integer('storyboard_id'),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  lineNo: integer('line_no').notNull(),
  speakerType: text('speaker_type').notNull().default('dialogue'),
  characterId: integer('character_id'),
  voiceId: integer('voice_id'),
  voiceLocked: integer('voice_locked', { mode: 'boolean' }).default(false),
  speakerName: text('speaker_name'),
  text: text('text').notNull(),
  speakText: text('speak_text'),
  subtitleText: text('subtitle_text'),
  emotion: text('emotion'),
  direction: text('direction'),
  speed: real('speed').default(1.0),
  plannedStartMs: integer('planned_start_ms'),
  plannedEndMs: integer('planned_end_ms'),
  startMs: integer('start_ms'),
  endMs: integer('end_ms'),
  /** 手动指定整集绝对起点（毫秒）；为空时按镜头与顺序自动排布 */
  voiceStartMs: integer('voice_start_ms'),
  /** 手动指定占位时长（毫秒）；为空时使用合成音频真实时长 */
  voiceDurationMs: integer('voice_duration_ms'),
  audioUrl: text('audio_url'),
  audioDurationMs: integer('audio_duration_ms'),
  audioHash: text('audio_hash'),
  status: text('status').default('pending'),
  overflowMs: integer('overflow_ms').default(0),
  stale: integer('stale', { mode: 'boolean' }).default(false),
  source: text('source').default('auto'),
  locked: integer('locked', { mode: 'boolean' }).default(false),
  needsReview: integer('needs_review', { mode: 'boolean' }).default(false),
  error: text('error'),
  /** 锚点类型：shot（镜头内）/ absolute（整集绝对时间） */
  anchorType: text('anchor_type').default('shot'),
  sortOrder: integer('sort_order').default(0),
  /** 自动抽取内容匹配键：镜头 + 规范化文本 + 说话人 + 重复序号 */
  originKey: text('origin_key'),
  textRevision: integer('text_revision').default(1),
  /** 文本/音色已变化但旧音频保留，待重新生成 */
  audioStale: integer('audio_stale', { mode: 'boolean' }).default(false),
  activeTakeId: integer('active_take_id'),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 台词 Take：同一句的多次合成结果 */
export const lineTakes = sqliteTable('line_takes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  lineId: integer('line_id').notNull(),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  takeNo: integer('take_no').notNull(),
  text: text('text').notNull(),
  speakText: text('speak_text'),
  textRevision: integer('text_revision').default(1),
  voiceId: integer('voice_id'),
  voiceFingerprint: text('voice_fingerprint'),
  provider: text('provider'),
  model: text('model'),
  configId: integer('config_id'),
  paramsJson: text('params_json'),
  contextMode: text('context_mode').default('off'),
  contextJson: text('context_json'),
  contextHash: text('context_hash'),
  audioUrl: text('audio_url'),
  durationMs: integer('duration_ms'),
  hash: text('hash'),
  status: text('status').default('generating'),
  error: text('error'),
  isActive: integer('is_active', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 音色试听/自由试音历史 */
export const voiceSamples = sqliteTable('voice_samples', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  voiceId: integer('voice_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  kind: text('kind').default('audition'),
  text: text('text').notNull(),
  textSource: text('text_source').default('default'),
  seed: integer('seed'),
  provider: text('provider'),
  model: text('model'),
  paramsJson: text('params_json'),
  audioUrl: text('audio_url'),
  durationMs: integer('duration_ms'),
  hash: text('hash'),
  status: text('status').default('generating'),
  error: text('error'),
  createdAt: text('created_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 已删除台词墓碑：重抽时跳过 */
export const lineTombstones = sqliteTable('line_tombstones', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  storyboardId: integer('storyboard_id'),
  originKey: text('origin_key').notNull(),
  textHash: text('text_hash'),
  speakerKey: text('speaker_key'),
  reason: text('reason'),
  createdAt: text('created_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 原声分离素材 */
export const episodeAudioAssets = sqliteTable('episode_audio_assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  kind: text('kind').notNull(),
  sourceHash: text('source_hash'),
  url: text('url'),
  durationMs: integer('duration_ms'),
  sampleRate: integer('sample_rate'),
  channels: integer('channels'),
  engine: text('engine'),
  model: text('model'),
  modelLicense: text('model_license'),
  confidence: real('confidence'),
  status: text('status').default('ready'),
  error: text('error'),
  metadataJson: text('metadata_json'),
  createdAt: text('created_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 混音总线 */
export const audioBuses = sqliteTable('audio_buses', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  volume: real('volume').default(1),
  muted: integer('muted', { mode: 'boolean' }).default(false),
  solo: integer('solo', { mode: 'boolean' }).default(false),
  ducking: integer('ducking', { mode: 'boolean' }).default(true),
  duckRatio: real('duck_ratio').default(6),
  duckAttackMs: integer('duck_attack_ms').default(20),
  duckReleaseMs: integer('duck_release_ms').default(250),
  lufsTarget: real('lufs_target'),
  limiterCeiling: real('limiter_ceiling'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 混音计划版本 */
export const mixRevisions = sqliteTable('mix_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  revisionNo: integer('revision_no').notNull(),
  planJson: text('plan_json').notNull(),
  planHash: text('plan_hash'),
  note: text('note'),
  isCurrent: integer('is_current', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  editRevisionId: integer('edit_revision_id'),
  editSyncHash: text('edit_sync_hash'),
  dialogueSyncHash: text('dialogue_sync_hash'),
  sourceKind: text('source_kind').default('legacy'),
  /** 混音源成片（video_merges.id，成片中心） */
  sourceFilmId: integer('source_film_id'),
})

/** 从混音移除的台词：虚拟对白轨不再生成对应片段 */
export const episodeMixLineExclusions = sqliteTable('episode_mix_line_exclusions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  lineId: integer('line_id').notNull(),
  reason: text('reason'),
  createdAt: text('created_at').notNull(),
})

/** 导出记录 */
export const episodeExports = sqliteTable('episode_exports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  kind: text('kind').notNull(),
  preset: text('preset'),
  paramsJson: text('params_json'),
  planRevisionId: integer('plan_revision_id'),
  planHash: text('plan_hash'),
  sourceVideoHash: text('source_video_hash'),
  subtitleHash: text('subtitle_hash'),
  status: text('status').default('pending'),
  progress: integer('progress').default(0),
  error: text('error'),
  outputUrl: text('output_url'),
  durationMs: integer('duration_ms'),
  sizeBytes: integer('size_bytes'),
  lufs: real('lufs'),
  truePeak: real('true_peak'),
  lra: real('lra'),
  isCurrent: integer('is_current', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  finishedAt: text('finished_at'),
  deletedAt: text('deleted_at'),
  editRevisionId: integer('edit_revision_id'),
  mixRevisionId: integer('mix_revision_id'),
  editPlanHash: text('edit_plan_hash'),
  editSyncHash: text('edit_sync_hash'),
  dialogueSyncHash: text('dialogue_sync_hash'),
  renderMode: text('render_mode'),
  subtitleMode: text('subtitle_mode'),
  fileName: text('file_name'),
  /** 导出源拼接记录（video_merges.id） */
  sourceMergeId: integer('source_merge_id'),
  /** 导出源成片（video_merges.id，成片中心） */
  filmId: integer('film_id'),
  /** 所属剪辑工程（edit_projects.id） */
  projectId: integer('project_id'),
})

/** 剪辑草稿：每集最多一份，可变 */
export const episodeEditDrafts = sqliteTable('episode_edit_drafts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id'),
  planJson: text('plan_json').notNull(),
  planHash: text('plan_hash'),
  editSyncHash: text('edit_sync_hash'),
  version: integer('version').notNull().default(0),
  baseRevisionId: integer('base_revision_id'),
  /** 所属剪辑工程（edit_projects.id） */
  projectId: integer('project_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 不可变剪辑版本 */
export const editRevisions = sqliteTable('edit_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  revisionNo: integer('revision_no').notNull(),
  planJson: text('plan_json').notNull(),
  planHash: text('plan_hash').notNull(),
  editSyncHash: text('edit_sync_hash').notNull(),
  renderHash: text('render_hash'),
  durationMs: integer('duration_ms'),
  clipCount: integer('clip_count'),
  note: text('note'),
  isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(false),
  /** 所属剪辑工程（edit_projects.id） */
  projectId: integer('project_id'),
  createdAt: text('created_at').notNull(),
})

/** 剪辑渲染缓存 */
export const editRenders = sqliteTable('edit_renders', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  kind: text('kind').notNull(),
  editRevisionId: integer('edit_revision_id'),
  renderHash: text('render_hash'),
  editSyncHash: text('edit_sync_hash'),
  dialogueSyncHash: text('dialogue_sync_hash'),
  subtitleHash: text('subtitle_hash'),
  mixRevisionId: integer('mix_revision_id'),
  audioVersion: integer('audio_version'),
  cacheKey: text('cache_key'),
  rangeStartMs: integer('range_start_ms'),
  rangeEndMs: integer('range_end_ms'),
  status: text('status').notNull().default('pending'),
  progress: integer('progress').notNull().default(0),
  outputUrl: text('output_url'),
  outputPath: text('output_path'),
  durationMs: integer('duration_ms'),
  sizeBytes: integer('size_bytes'),
  error: text('error'),
  /** 所属剪辑工程（edit_projects.id） */
  projectId: integer('project_id'),
  createdAt: text('created_at').notNull(),
  finishedAt: text('finished_at'),
  deletedAt: text('deleted_at'),
})

/** 剪辑工程：一部源成片一个工程 */
export const editProjects = sqliteTable('edit_projects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  sourceMergeId: integer('source_merge_id'),
  sourceUrl: text('source_url'),
  sourceFingerprint: text('source_fingerprint'),
  title: text('title').notNull(),
  status: text('status').default('active'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 预览代理 */
export const episodeMediaProxies = sqliteTable('episode_media_proxies', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id'),
  sourceUrl: text('source_url').notNull(),
  sourceFingerprint: text('source_fingerprint').notNull(),
  status: text('status').notNull().default('pending'),
  progress: integer('progress').notNull().default(0),
  outputUrl: text('output_url'),
  width: integer('width'),
  height: integer('height'),
  error: text('error'),
  createdAt: text('created_at').notNull(),
  finishedAt: text('finished_at'),
})

/** 编辑 / 导出互斥锁 */
export const episodeLocks = sqliteTable('episode_locks', {
  episodeId: integer('episode_id').primaryKey(),
  kind: text('kind').notNull(),
  owner: text('owner').notNull(),
  acquiredAt: text('acquired_at').notNull(),
  expiresAt: text('expires_at').notNull(),
})

/** 配音持久化任务 */
export const dubbingJobs = sqliteTable('dubbing_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id'),
  kind: text('kind').notNull(),
  status: text('status').default('pending'),
  progress: integer('progress').default(0),
  step: text('step'),
  payloadJson: text('payload_json'),
  resultJson: text('result_json'),
  error: text('error'),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 成片附加音轨：环境声/音效/BGM/额外语音 */
export const episodeAudioTracks = sqliteTable('episode_audio_tracks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  kind: text('kind').notNull().default('ambience'),
  /** 新代码以 role 为准；kind 仅兼容旧数据 */
  role: text('role'),
  name: text('name').notNull(),
  volume: real('volume').default(1),
  pan: real('pan').default(0),
  busId: integer('bus_id'),
  muted: integer('muted', { mode: 'boolean' }).default(false),
  solo: integer('solo', { mode: 'boolean' }).default(false),
  ducking: integer('ducking', { mode: 'boolean' }).default(true),
  loop: integer('loop', { mode: 'boolean' }).default(false),
  locked: integer('locked', { mode: 'boolean' }).default(false),
  hidden: integer('hidden', { mode: 'boolean' }).default(false),
  color: text('color'),
  height: integer('height').default(72),
  stemAssetId: integer('stem_asset_id'),
  duckAttackMs: integer('duck_attack_ms').default(20),
  duckReleaseMs: integer('duck_release_ms').default(250),
  sortOrder: integer('sort_order').default(0),
  /** 服务端来源：soundscape=AI 生成轨；用户轨为空 */
  origin: text('origin'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 音轨上的时间段片段 */
export const episodeAudioClips = sqliteTable('episode_audio_clips', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trackId: integer('track_id').notNull(),
  episodeId: integer('episode_id').notNull(),
  assetId: integer('asset_id'),
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms').notNull(),
  sourceStartMs: integer('source_start_ms').default(0),
  gainDb: real('gain_db').default(0),
  pan: real('pan').default(0),
  fadeInMs: integer('fade_in_ms').default(0),
  fadeOutMs: integer('fade_out_ms').default(0),
  fadeCurve: text('fade_curve').default('linear'),
  locked: integer('locked', { mode: 'boolean' }).default(false),
  muted: integer('muted', { mode: 'boolean' }).default(false),
  name: text('name'),
  color: text('color'),
  sourceUrl: text('source_url'),
  text: text('text'),
  voiceId: integer('voice_id'),
  takeId: integer('take_id'),
  followTake: integer('follow_take', { mode: 'boolean' }).default(true),
  loop: integer('loop', { mode: 'boolean' }).default(false),
  audioUrl: text('audio_url'),
  status: text('status').default('ready'),
  error: text('error'),
  lineId: integer('line_id'),
  /** 来源声音设计线索；用于避免重复加入和追踪替换 */
  soundCueId: integer('sound_cue_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 宫格图：一次生成 N 格再切分 */
export const gridSheets = sqliteTable('grid_sheets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeId: integer('episode_id'),
  kind: text('kind').notNull(),
  rows: integer('rows').notNull(),
  cols: integer('cols').notNull(),
  prompt: text('prompt'),
  imageUrl: text('image_url'),
  cells: text('cells'), // JSON
  inset: real('inset').default(0.015),
  status: text('status').default('pending'),
  error: text('error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 整本剧本导入 */
export const scriptImports = sqliteTable('script_imports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  filename: text('filename'),
  sourceHash: text('source_hash').notNull(),
  rawText: text('raw_text'),
  chapterCount: integer('chapter_count').default(0),
  status: text('status').default('parsed'),
  createdAt: text('created_at').notNull(),
})

export const scriptChapters = sqliteTable('script_chapters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  importId: integer('import_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  chapterIndex: integer('chapter_index').notNull(),
  partNo: integer('part_no').default(1),
  title: text('title'),
  content: text('content').notNull(),
  charCount: integer('char_count').default(0),
  episodeId: integer('episode_id'),
  createdAt: text('created_at').notNull(),
})

// ===== V3：小说创作 =====

export const novels = sqliteTable('novels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  topic: text('topic'),
  genre: text('genre'), // JSON 数组
  background: text('background'),
  writingStyle: text('writing_style'), // JSON {key,name,prompt}
  numberOfChapters: integer('number_of_chapters').default(100),
  wordNumber: integer('word_number').default(3000),
  userGuidance: text('user_guidance'),
  coreSeed: text('core_seed'),
  characterDynamics: text('character_dynamics'),
  worldBuilding: text('world_building'),
  plotArchitecture: text('plot_architecture'),
  characterState: text('character_state'),
  chapterBlueprint: text('chapter_blueprint'),
  globalSummary: text('global_summary'),
  graphMeta: text('graph_meta'), // JSON
  architectureGenerated: integer('architecture_generated', { mode: 'boolean' }).default(false),
  blueprintGenerated: integer('blueprint_generated', { mode: 'boolean' }).default(false),
  status: text('status').default('draft'),
  contentUpdatedAt: text('content_updated_at'),
  narrativePerson: text('narrative_person').default('first'),
  timelineEvents: text('timeline_events'),
  worldMap: text('world_map'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const novelChapters = sqliteTable('novel_chapters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  novelId: integer('novel_id').notNull(),
  chapterNo: integer('chapter_no').notNull(),
  title: text('title'),
  content: text('content'),
  wordCount: integer('word_count').default(0),
  contentHash: text('content_hash'),
  status: text('status').default('draft'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const novelGraphSnapshots = sqliteTable('novel_graph_snapshots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  novelId: integer('novel_id').notNull(),
  chapterNo: integer('chapter_no').notNull(),
  nodes: text('nodes'),
  edges: text('edges'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const novelChapterGraphs = sqliteTable('novel_chapter_graphs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  novelId: integer('novel_id').notNull(),
  chapterNo: integer('chapter_no').notNull(),
  nodes: text('nodes'),
  edges: text('edges'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const novelJobs = sqliteTable('novel_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  novelId: integer('novel_id').notNull(),
  type: text('type').notNull(),
  chapterNo: integer('chapter_no'),
  status: text('status').notNull().default('queued'),
  stage: text('stage'),
  progress: integer('progress').default(0),
  total: integer('total').default(0),
  message: text('message'),
  partial: text('partial'),
  result: text('result'), // JSON
  error: text('error'),
  errorCode: text('error_code'),
  cancelRequested: integer('cancel_requested', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').notNull(),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
})

export const novelImports = sqliteTable('novel_imports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  novelId: integer('novel_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  requestId: text('request_id'),
  mode: text('mode').default('manual'),
  status: text('status').default('active'),
  sourceUpdatedAt: text('source_updated_at'),
  lastSyncedAt: text('last_synced_at'),
  lastSyncSummary: text('last_sync_summary'), // JSON
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const novelImportEpisodes = sqliteTable('novel_import_episodes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  importId: integer('import_id').notNull(),
  chapterNo: integer('chapter_no').notNull(),
  partNo: integer('part_no').default(1),
  episodeId: integer('episode_id').notNull(),
  contentHash: text('content_hash'),
  chapterHash: text('chapter_hash'),
  syncedTitle: text('synced_title'),
  status: text('status').default('synced'),
  syncedAt: text('synced_at'),
})

/** 持久化任务队列 */
export const pipelineJobs = sqliteTable('pipeline_jobs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').notNull(),
  dramaId: integer('drama_id'),
  episodeId: integer('episode_id'),
  resource: text('resource').notNull(),
  status: text('status').notNull().default('queued'),
  priority: integer('priority').default(0),
  payload: text('payload'), // JSON
  progress: integer('progress').default(0),
  note: text('note'),
  error: text('error'),
  attempts: integer('attempts').default(0),
  maxAttempts: integer('max_attempts').default(2),
  lockedBy: text('locked_by'),
  heartbeatAt: text('heartbeat_at'),
  createdAt: text('created_at').notNull(),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
})

/** 视频换人项目：独立于短剧/小说项目，媒体在 static/video-projects/<id> */
export const videoProjects = sqliteTable('video_projects', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  /** face | character */
  mode: text('mode').notNull().default('face'),
  /** draft | analyzing | ready | generating | completed | failed */
  status: text('status').notNull().default('draft'),
  sourceVideoPath: text('source_video_path'),
  sourceVideoMeta: text('source_video_meta'), // JSON
  referenceFacePaths: text('reference_face_paths').notNull().default('[]'), // JSON
  prompt: text('prompt').notNull().default(''),
  configId: integer('config_id'),
  latestRunId: integer('latest_run_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

/** 一次换人运行：镜头/片段/接缝/合并的父记录 */
export const videoSwapRuns = sqliteTable('video_swap_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectId: integer('project_id').notNull().references(() => videoProjects.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull(),
  configId: integer('config_id'),
  status: text('status').notNull().default('uploaded'),
  stage: text('stage').notNull().default('uploaded'),
  progress: integer('progress').notNull().default(0),
  analysisJson: text('analysis_json'),
  finalPromptJson: text('final_prompt_json'),
  sceneReferencePath: text('scene_reference_path'),
  maxGenerationSeconds: real('max_generation_seconds').default(8),
  chunkOverlapMs: integer('chunk_overlap_ms').default(1000),
  minChunkSeconds: real('min_chunk_seconds').default(5),
  maxChunks: integer('max_chunks').default(50),
  audioMasterPath: text('audio_master_path'),
  proxyPath: text('proxy_path'),
  totalChunks: integer('total_chunks').notNull().default(0),
  completedChunks: integer('completed_chunks').notNull().default(0),
  mergePath: text('merge_path'),
  outputMeta: text('output_meta'), // JSON
  paramsJson: text('params_json'), // JSON：冻结的工作流/seed/阈值
  edlJson: text('edl_json'), // JSON：最终剪辑决策表
  gatewayJobId: text('gateway_job_id'),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 镜头：0-based shot_index；一个镜头可拆多个片段 */
export const videoSwapShots = sqliteTable('video_swap_shots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: integer('run_id').notNull().references(() => videoSwapRuns.id, { onDelete: 'cascade' }),
  shotIndex: integer('shot_index').notNull(),
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms').notNull(),
  durationMs: integer('duration_ms').notNull(),
  chunkCount: integer('chunk_count').notNull().default(1),
  sourcePath: text('source_path'),
  sceneReferencePath: text('scene_reference_path'),
  sceneReferenceCandidates: text('scene_reference_candidates'), // JSON
  finalPromptJson: text('final_prompt_json'),
  status: text('status').notNull().default('pending'),
  outputPath: text('output_path'),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 片段：0-based chunk_index；重叠与接缝指标用于连续性 */
export const videoSwapChunks = sqliteTable('video_swap_chunks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: integer('run_id').notNull().references(() => videoSwapRuns.id, { onDelete: 'cascade' }),
  shotId: integer('shot_id').notNull().references(() => videoSwapShots.id, { onDelete: 'cascade' }),
  chunkIndex: integer('chunk_index').notNull(),
  sourceStartMs: integer('source_start_ms').notNull(),
  sourceEndMs: integer('source_end_ms').notNull(),
  overlapBeforeMs: integer('overlap_before_ms').notNull().default(0),
  overlapAfterMs: integer('overlap_after_ms').notNull().default(0),
  warmupFrames: integer('warmup_frames').notNull().default(0),
  targetFrames: integer('target_frames'),
  cutPointConfidence: real('cut_point_confidence'),
  sourcePath: text('source_path'),
  outputPath: text('output_path'),
  trimmedPath: text('trimmed_path'),
  trimStartMs: integer('trim_start_ms'),
  trimEndMs: integer('trim_end_ms'),
  status: text('status').notNull().default('queued'),
  gatewayJobId: text('gateway_job_id'),
  seamSsim: real('seam_ssim'),
  seamColorDelta: real('seam_color_delta'),
  seamFaceSimilarity: real('seam_face_similarity'),
  seamVerdict: text('seam_verdict'),
  seamJson: text('seam_json'), // JSON：prev/next、阈值、裁切与淡化记录
  retryCount: integer('retry_count').notNull().default(0),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 运行日志：run 级必填，shot/chunk 可选 */
export const crewProfileDrafts = sqliteTable('crew_profile_drafts', {
  agentType: text('agent_type').primaryKey(), revision: integer('revision').notNull(),
  contentJson: text('content_json').notNull(), updatedAt: text('updated_at').notNull(),
})
export const crewProfileTrials = sqliteTable('crew_profile_trials', {
  id: integer('id').primaryKey({ autoIncrement: true }), agentType: text('agent_type').notNull(),
  draftRevision: integer('draft_revision').notNull(), contentHash: text('content_hash').notNull(),
  language: text('language').notNull(), model: text('model').notNull(), configId: integer('config_id').notNull(),
  status: text('status').notNull(), resultJson: text('result_json').notNull(), createdAt: text('created_at').notNull(),
})
export const shotSpecialistWorks = sqliteTable('shot_specialist_works', {
  id: integer('id').primaryKey({ autoIncrement: true }), storyboardId: integer('storyboard_id').notNull(),
  role: text('role').notNull(), inputHash: text('input_hash').notNull(), brief: text('brief').notNull(),
  status: text('status').notNull(), revision: integer('revision').notNull().default(0),
  producer: text('producer'), content: text('content'), reviewer: text('reviewer'), reviewNote: text('review_note'),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
})

/**
 * 剧本阶段的专业段落候选。候选只证明可行性与分工，不是逐镜视频提示。
 * 每行是一个不可覆盖的候选版本；最终职镜描述另存
 * plan_shot_specialist_submissions。
 */
export const specialistSegmentCandidates = sqliteTable('specialist_segment_candidates', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  dramaId: integer('drama_id').notNull(),
  segmentId: text('segment_id').notNull(),
  role: text('role').notNull(),
  needKey: text('need_key').notNull(),
  sourceScriptHash: text('source_script_hash').notNull(),
  candidateVersion: integer('candidate_version').notNull(),
  content: text('content').notNull(),
  contentHash: text('content_hash').notNull(),
  status: text('status').notNull().default('draft'),
  producer: text('producer'),
  reviewer: text('reviewer'),
  reviewNote: text('review_note'),
  repairCount: integer('repair_count').notNull().default(0),
  takeoverFromId: integer('takeover_from_id'),
  takeoverDiff: text('takeover_diff'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/**
 * 导演对每个计划镜的正式专业需求结论。每个计划版本、计划镜和岗位必须有
 * 且只有一条记录；applicable=0 也是正式结论，不能用缺记录代替“不适用”。
 */
export const planShotSpecialistRequirements = sqliteTable('plan_shot_specialist_requirements', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  planId: integer('plan_id').notNull(),
  planVersion: integer('plan_version').notNull(),
  planShotId: text('plan_shot_id').notNull(),
  role: text('role').notNull(),
  applicable: integer('applicable').notNull(),
  needKey: text('need_key'),
  requirement: text('requirement').notNull(),
  sourceCandidateId: integer('source_candidate_id'),
  sourceCandidateVersion: integer('source_candidate_version'),
  sourceScriptHash: text('source_script_hash').notNull(),
  decidedBy: text('decided_by').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 分镜计划内的唯一逐镜专业终稿；同一计划版本/镜/岗位只有一行。 */
export const planShotSpecialistSubmissions = sqliteTable('plan_shot_specialist_submissions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planId: integer('plan_id').notNull(),
  planVersion: integer('plan_version').notNull(),
  planShotId: text('plan_shot_id').notNull(),
  role: text('role').notNull(),
  segmentCandidateId: integer('segment_candidate_id'),
  segmentCandidateVersion: integer('segment_candidate_version'),
  content: text('content').notNull(),
  contentHash: text('content_hash').notNull(),
  status: text('status').notNull().default('delivered'),
  producer: text('producer').notNull(),
  reviewer: text('reviewer'),
  reviewNote: text('review_note'),
  revision: integer('revision').notNull().default(1),
  isFinalConsumed: integer('is_final_consumed').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** 历史追加保留；同一计划版本与计划镜最多一个 active 映射。 */
export const planStoryboardMappings = sqliteTable('plan_storyboard_mappings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  planId: integer('plan_id').notNull(),
  planVersion: integer('plan_version').notNull(),
  planShotId: text('plan_shot_id').notNull(),
  storyboardId: integer('storyboard_id').notNull(),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
  supersededAt: text('superseded_at'),
})

/** 摄影提交、分镜导演审定的视频提示版本。storyboards.videoPrompt 只做投影。 */
export const videoPromptRevisions = sqliteTable('video_prompt_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  storyboardId: integer('storyboard_id').notNull(),
  planId: integer('plan_id').notNull(),
  planVersion: integer('plan_version').notNull(),
  planShotId: text('plan_shot_id').notNull(),
  revision: integer('revision').notNull(),
  prompt: text('prompt').notNull(),
  promptHash: text('prompt_hash').notNull(),
  status: text('status').notNull().default('candidate'),
  producer: text('producer').notNull(),
  reviewer: text('reviewer'),
  reviewNote: text('review_note'),
  createdAt: text('created_at').notNull(),
  approvedAt: text('approved_at'),
})

/** 声音导演提交、声音导演审核/接管的声音提示版本；不得写 video_prompt。 */
export const soundPromptRevisions = sqliteTable('sound_prompt_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  soundPlanId: integer('sound_plan_id').notNull(),
  soundPlanVersion: integer('sound_plan_version').notNull(),
  cueId: integer('cue_id'),
  planShotId: text('plan_shot_id'),
  storyboardId: integer('storyboard_id'),
  revision: integer('revision').notNull(),
  content: text('content').notNull(),
  contentHash: text('content_hash').notNull(),
  status: text('status').notNull().default('candidate'),
  producer: text('producer').notNull(),
  reviewer: text('reviewer'),
  reviewNote: text('review_note'),
  createdAt: text('created_at').notNull(),
  approvedAt: text('approved_at'),
})

/** 分镜计划与声音计划的同版联合门禁。 */
export const planPairReviews = sqliteTable('plan_pair_reviews', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  planId: integer('plan_id').notNull(),
  planVersion: integer('plan_version').notNull(),
  planHash: text('plan_hash').notNull(),
  soundPlanId: integer('sound_plan_id').notNull(),
  soundPlanVersion: integer('sound_plan_version').notNull(),
  soundPlanHash: text('sound_plan_hash').notNull(),
  status: text('status').notNull().default('pending'),
  reviewer: text('reviewer'),
  reviewNote: text('review_note'),
  /** 审核时冻结的计划输入、声音输入与岗位版本，不能只依赖调用方自报。 */
  planInputHash: text('plan_input_hash'),
  soundInputHash: text('sound_input_hash'),
  storyboardProfileVersionId: integer('storyboard_profile_version_id'),
  soundProfileVersionId: integer('sound_profile_version_id'),
  reviewTaskId: integer('review_task_id'),
  reviewResultJson: text('review_result_json'),
  evidenceJson: text('evidence_json'),
  createdAt: text('created_at').notNull(),
  approvedAt: text('approved_at'),
})

/** 质检提示独立版本；不参与成片文件身份或用户确认资格。 */
export const qualityHintRevisions = sqliteTable('quality_hint_revisions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  filmId: integer('film_id'),
  exportId: integer('export_id'),
  fileHash: text('file_hash').notNull(),
  revision: integer('revision').notNull(),
  reportJson: text('report_json').notNull(),
  createdAt: text('created_at').notNull(),
})

/** 只由可信交互会话写入的正式交付确认。 */
export const userConfirmationEvents = sqliteTable('user_confirmation_events', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  filmId: integer('film_id').notNull(),
  exportId: integer('export_id'),
  fileHash: text('file_hash').notNull(),
  userId: text('user_id').notNull(),
  interactionSessionId: text('interaction_session_id').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  confirmedAt: text('confirmed_at').notNull(),
})

/** 短期、单次、同源签发的交互票据；正式确认必须消费该记录。 */
export const trustedInteractionTickets = sqliteTable('trusted_interaction_tickets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  ticketHash: text('ticket_hash').notNull(),
  nonceHash: text('nonce_hash').notNull(),
  source: text('source').notNull(),
  interactionSessionId: text('interaction_session_id').notNull(),
  origin: text('origin').notNull(),
  action: text('action').notNull(),
  episodeId: integer('episode_id').notNull(),
  filmId: integer('film_id').notNull(),
  exportId: integer('export_id'),
  fileHash: text('file_hash').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdAt: text('created_at').notNull(),
})

export const crewWorks = sqliteTable('crew_works', {
  id: integer('id').primaryKey({ autoIncrement: true }), storyboardId: integer('storyboard_id').notNull(),
  episodeId: integer('episode_id').notNull(), dramaId: integer('drama_id').notNull(),
  profileVersionId: integer('profile_version_id').notNull(), reviewerProfileVersionId: integer('reviewer_profile_version_id').notNull(),
  inputJson: text('input_json').notNull(), inputHash: text('input_hash').notNull(), idempotencyKey: text('idempotency_key').notNull(),
  status: text('status').notNull(), revision: integer('revision').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull(), reservedAttempts: integer('reserved_attempts').notNull().default(0),
  activeTaskId: integer('active_task_id'), artifactJson: text('artifact_json'), reviewJson: text('review_json'),
  createdAt: text('created_at').notNull(), updatedAt: text('updated_at').notNull(),
})
export const crewWorkEvents = sqliteTable('crew_work_events', {
  id: integer('id').primaryKey({ autoIncrement: true }), workId: integer('work_id').notNull(),
  taskId: integer('task_id').notNull(), kind: text('kind').notNull(), payloadJson: text('payload_json').notNull(),
  eventKey: text('event_key').notNull(), createdAt: text('created_at').notNull(),
})
export const crewProfileVersions = sqliteTable('crew_profile_versions', {
  id: integer('id').primaryKey({ autoIncrement: true }), agentType: text('agent_type').notNull(),
  revision: integer('revision').notNull(), contentJson: text('content_json').notNull(),
  contentHash: text('content_hash').notNull(), createdAt: text('created_at').notNull(),
})
export const crewProfileHeads = sqliteTable('crew_profile_heads', {
  agentType: text('agent_type').primaryKey(), generation: integer('generation').notNull(),
  versionId: integer('version_id').notNull().references(() => crewProfileVersions.id), updatedAt: text('updated_at').notNull(),
})

export const videoSwapRunLogs = sqliteTable('video_swap_run_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: integer('run_id').notNull().references(() => videoSwapRuns.id, { onDelete: 'cascade' }),
  shotId: integer('shot_id'),
  chunkId: integer('chunk_id'),
  level: text('level').notNull().default('info'),
  stage: text('stage').notNull(),
  message: text('message').notNull(),
  detailJson: text('detail_json'),
  createdAt: text('created_at').notNull(),
})
