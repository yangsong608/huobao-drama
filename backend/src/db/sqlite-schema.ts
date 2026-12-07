/**
 * SQLite 启动建表 DDL + 种子数据（自 mysql-schema.ts 翻译）
 * - 计划点 4：DDL 按业务域拆入 ./ddl/（core / pipeline-tasks / sound-dubbing /
 *   film-edit / novel / video-swap / remote），迁移段与种子下沉 ./migrations/。
 *   本文件保留为聚合入口：按原相对顺序显式拼接各域语句数组（聚合后的
 *   sqliteSchemaStatements 与拆分前逐元素相等），并承载 initSqliteSchema 编排骨架
 *   （PRAGMA 查列、补列/索引/种子调用调度、rebuild/migrate 调用）。
 * - AUTO_INCREMENT → AUTOINCREMENT；删除 ENGINE/CHARSET；TINYINT(1) → INTEGER
 * - 种子语句去掉 FROM DUAL（SQLite 非法），幂等语义（WHERE NOT EXISTS）保留
 */
import type Database from 'better-sqlite3'
import { backfillAssetIdentities } from './migrations/asset-identity.js'
import { dedupeAssetIdentities } from './migrations/asset-dedupe.js'
import { coreDdl } from './ddl/core.js'
import { pipelineTasksDdl, storyboardAuditDdl } from './ddl/pipeline-tasks.js'
import { soundDubbingPlansDdl, soundDubbingDdl, soundDubbingIndexesDdl } from './ddl/sound-dubbing.js'
import { filmEditDdl } from './ddl/film-edit.js'
import { novelDdl } from './ddl/novel.js'
import { videoSwapDdl } from './ddl/video-swap.js'
import { remoteDdl } from './ddl/remote.js'
import { crewDdl } from './ddl/crew.js'
import { migrateProductionCutoverContracts } from './migrations/production-cutover.js'
import {
  applyV2ColumnExtensions,
  applyDubbingWorkbenchColumns,
  applyNovelV3Columns,
  applyVideoDualModeColumns,
  applyEditWorkbenchColumns,
  applyNovelAtlasColumns,
  backfillDubbingWorkbench,
} from './migrations/column-migrations.js'
import { migrateFilmHub } from './migrations/film-hub.js'
import { addColumnsIfMissing, tableColumns } from './migrations/helpers.js'
import {
  LEGACY_SEED_PROMPTS,
  REMOVED_SEED_PROMPTS,
  REMOVE_SQL,
  SEED_SQL,
  UPGRADE_SQL,
  stylePresetSeeds,
} from './migrations/seeds.js'

// 聚合拼接：顺序即原 sqliteSchemaStatements 的元素顺序（重放顺序即依赖顺序：
// 关联表在主表后、索引随表、ALTER 与种子在 initSqliteSchema 建表后）
export const sqliteSchemaStatements: string[] = [
  ...coreDdl,
  ...pipelineTasksDdl,
  // 配音域前段（sound_plans/sound_cues）在源数组中位于自检任务表之前，按原序穿插
  ...soundDubbingPlansDdl,
  ...storyboardAuditDdl,
  ...filmEditDdl,
  ...soundDubbingDdl,
  ...novelDdl,
  ...soundDubbingIndexesDdl,
  ...videoSwapDdl,
  ...remoteDdl,
  ...crewDdl,
]

// 种子数据实体归属 migrations/seeds.ts；入口保留原导出面
export { stylePresetSeeds }

export function initSqliteSchema(sqlite: Database.Database) {
  for (const statement of sqliteSchemaStatements) {
    sqlite.exec(statement)
  }
  migrateProductionCutoverContracts(sqlite)
  const assetIdentityColumns = { canonical_name: 'TEXT', identity_key: 'TEXT', asset_state: 'TEXT' }
  addColumnsIfMissing(sqlite, 'characters', tableColumns(sqlite, 'characters'), assetIdentityColumns)
  addColumnsIfMissing(sqlite, 'scenes', tableColumns(sqlite, 'scenes'), assetIdentityColumns)
  addColumnsIfMissing(sqlite, 'props', tableColumns(sqlite, 'props'), assetIdentityColumns)
  backfillAssetIdentities(sqlite)
  dedupeAssetIdentities(sqlite)
  // 视频换人：P4 先建表，P6 补代理路径；只加列，不改历史运行。
  addColumnsIfMissing(sqlite, 'assets', tableColumns(sqlite, 'assets'), {
    source_kind: 'TEXT', source_task_id: 'INTEGER', source_fingerprint: 'TEXT', media_sha256: 'TEXT',
  })
  addColumnsIfMissing(sqlite, 'storyboards', tableColumns(sqlite, 'storyboards'), { first_frame_revision: 'INTEGER NOT NULL DEFAULT 0' })
  sqlite.exec(`CREATE TRIGGER IF NOT EXISTS storyboard_first_frame_revision
    AFTER UPDATE OF first_frame_image ON storyboards
    WHEN OLD.first_frame_image IS NOT NEW.first_frame_image
    BEGIN UPDATE storyboards SET first_frame_revision = OLD.first_frame_revision + 1 WHERE id = NEW.id; END`)
  sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_frame_candidate_source ON assets
    (storyboard_id, source_kind, source_fingerprint, media_sha256)
    WHERE category = 'storyboard_frame' AND deleted_at IS NULL AND source_kind IS NOT NULL`)
  const videoRunColumns = new Set(
    (sqlite.prepare('PRAGMA table_info(video_swap_runs)').all() as { name: string }[]).map(c => c.name),
  )
  if (!videoRunColumns.has('proxy_path')) {
    sqlite.exec('ALTER TABLE video_swap_runs ADD COLUMN proxy_path TEXT')
  }
  for (const name of ['params_json', 'edl_json']) {
    if (!videoRunColumns.has(name)) sqlite.exec(`ALTER TABLE video_swap_runs ADD COLUMN ${name} TEXT`)
  }
  const videoShotColumns = new Set(
    (sqlite.prepare('PRAGMA table_info(video_swap_shots)').all() as { name: string }[]).map(c => c.name),
  )
  if (!videoShotColumns.has('scene_reference_candidates')) {
    sqlite.exec('ALTER TABLE video_swap_shots ADD COLUMN scene_reference_candidates TEXT')
  }
  const videoChunkColumns = new Set(
    (sqlite.prepare('PRAGMA table_info(video_swap_chunks)').all() as { name: string }[]).map(c => c.name),
  )
  if (!videoChunkColumns.has('seam_json')) {
    sqlite.exec('ALTER TABLE video_swap_chunks ADD COLUMN seam_json TEXT')
  }
  if (!videoChunkColumns.has('warmup_frames')) {
    sqlite.exec('ALTER TABLE video_swap_chunks ADD COLUMN warmup_frames INTEGER NOT NULL DEFAULT 0')
  }
  // 兼容已安装的桌面版；仅增加任务恢复元数据，不改写历史生成结果。
  addColumnsIfMissing(sqlite, 'sys_task', tableColumns(sqlite, 'sys_task'), {
    config_id: 'INTEGER',
    config_base_url: 'TEXT',
    stage: 'TEXT',
    error_code: 'TEXT',
    transition_id: 'INTEGER',
    director_sketch_id: 'INTEGER',
    episode_id: 'INTEGER',
  })
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_sys_task_transition_id ON sys_task (transition_id)')
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_sys_task_episode_id ON sys_task (episode_id)')
  // 角色音色由用户上传；旧库补充可空字段，不修改已有角色和图片。
  addColumnsIfMissing(sqlite, 'characters', tableColumns(sqlite, 'characters'), {
    voice_audio_url: 'TEXT',
    voice_audio_name: 'TEXT',
    model_3d_url: 'TEXT',
    model_3d_path: 'TEXT',
    model_3d_status: 'TEXT',
    model_3d_meta: 'TEXT',
  })
  // 场景参考图（生成场景图时的参考图，不替换场景成图）；旧库补列，不动已有数据。
  addColumnsIfMissing(sqlite, 'scenes', tableColumns(sqlite, 'scenes'), { reference_images: 'TEXT' })
  // 项目级媒体存储目录（绝对路径）；旧库补列，null 表示使用默认目录。
  // 项目背景（世界观/时代/地域），提示词生成时自动拼接；旧库补列，历史项目为空不受影响。
  // 视觉背景（场景/光影/色彩），仅注入视频提示词；旧库补列，历史项目为空不受影响。
  addColumnsIfMissing(sqlite, 'dramas', tableColumns(sqlite, 'dramas'), {
    storage_dir: 'TEXT',
    background: 'TEXT',
    visual_background: 'TEXT',
  })
  // 全自动流水线状态：旧库补列；历史集 automation_status 为 null，按「未启用自动化」处理。
  const episodeColumns = tableColumns(sqlite, 'episodes')
  addColumnsIfMissing(sqlite, 'episodes', episodeColumns, {
    auto_pipeline: 'INTEGER DEFAULT 0',
    automation_status: 'TEXT',
    automation_stage: 'TEXT',
    automation_progress: 'INTEGER DEFAULT 0',
    automation_note: 'TEXT',
    automation_error: 'TEXT',
    automation_started_at: 'TEXT',
    automation_finished_at: 'TEXT',
  })
  // 分镜拆分方案：旧库补可空列，历史集为空等同 standard。
  addColumnsIfMissing(sqlite, 'episodes', episodeColumns, { breakdown_method: 'TEXT' })
  const breakdownColumns = tableColumns(sqlite, 'breakdown_methods')
  addColumnsIfMissing(sqlite, 'breakdown_methods', breakdownColumns, {
    max_duration_seconds: 'INTEGER NOT NULL DEFAULT 15',
    min_duration_seconds: 'INTEGER NOT NULL DEFAULT 6',
    policy_json: 'TEXT',
    archived: 'INTEGER NOT NULL DEFAULT 0',
  })

  // 分镜计划层契约：旧库补列，历史骨架按旧字段继续可读。
  addColumnsIfMissing(sqlite, 'storyboard_skeletons', tableColumns(sqlite, 'storyboard_skeletons'), {
    action_start: 'TEXT',
    action_end: 'TEXT',
    coverage_type: 'TEXT',
    shot_type: 'TEXT',
    subject: 'TEXT',
    plan_unit_id: 'TEXT',
    beat_plan_json: 'TEXT',
    action_arc_json: 'TEXT',
    speech_requirement_json: 'TEXT',
    narrative_run_json: 'TEXT',
    speech_segments_json: 'TEXT',
    boundary_type: 'TEXT',
    boundary_word: 'TEXT',
    boundary_out_json: 'TEXT',
    screen_left: 'TEXT',
    screen_right: 'TEXT',
    axis_side: 'TEXT',
    landmark_side: 'TEXT',
    intent_type: 'TEXT',
    narration_json: 'TEXT',
    action_plan_json: 'TEXT',
    segment_key: 'TEXT',
    beat_ids_json: 'TEXT',
    plan_version: 'INTEGER NOT NULL DEFAULT 1',
  })

  // ===== 横幅迁移段：按原顺序调度（函数体见 migrations/） =====
  applyV2ColumnExtensions(sqlite)
  applyDubbingWorkbenchColumns(sqlite)
  applyNovelV3Columns(sqlite)
  applyVideoDualModeColumns(sqlite)
  applyEditWorkbenchColumns(sqlite)
  // ===== 成片中心迁移：补列、edit_projects、历史回填与索引重建 =====
  migrateFilmHub(sqlite)
  // 小说故事坐标回填 + 剧集素材关联唯一索引
  applyNovelAtlasColumns(sqlite)
  // ===== 配音工作台回填：旧音频生成首个 Take、轨道 role、每集默认总线 =====
  backfillDubbingWorkbench(sqlite)

  // 风格预设种子：补缺 + 内容寻址升级 + 内容寻址下架（实体与 SQL 见 migrations/seeds.ts）
  const insertSeed = sqlite.prepare(SEED_SQL)
  const upgradeSeed = sqlite.prepare(UPGRADE_SQL)
  const removeSeed = sqlite.prepare(REMOVE_SQL)
  for (const s of stylePresetSeeds) {
    const ts = new Date().toISOString()
    insertSeed.run(s.name, s.value, s.prompt, s.description, s.sortOrder, ts, ts, s.value)
    const legacyPrompt = LEGACY_SEED_PROMPTS[s.value]
    if (legacyPrompt) {
      const res = upgradeSeed.run(s.name, s.prompt, s.description, s.sortOrder, ts, s.value, legacyPrompt)
      if (res.changes > 0) console.log(`🎨 风格预设「${s.name}」已升级为结构化提示词`)
    }
  }
  for (const [value, prompt] of Object.entries(REMOVED_SEED_PROMPTS)) {
    const res = removeSeed.run(value, prompt)
    if (res.changes > 0) console.log(`🗑️ 风格预设「${value}」已下架`)
  }
}
