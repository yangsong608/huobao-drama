/**
 * 列扩展与回填类迁移（计划点 4 裁决 B：自 sqlite-schema.ts 原始横幅段按原顺序下沉）。
 * 函数调用顺序必须与原 initSqliteSchema 内各横幅段的出现顺序一致；
 * 共享 PRAGMA 查列 / 幂等补列逻辑统一走 ./helpers.js，不复制实现。
 * 列清单为原文件逐字搬移（紧凑排版仅合并行，不改动任何列名/类型/默认值）。
 */
import type Database from 'better-sqlite3'
import { addColumnsIfMissing, tableColumns } from './helpers.js'
import { rebuildStoryboardLinesIfNeeded } from './rebuild.js'

/**
 * 原「===== V2 列扩展：只加列，不改旧列，历史数据保持原样 =====」段。
 */
export function applyV2ColumnExtensions(sqlite: Database.Database): void {
  const episodeColumns = tableColumns(sqlite, 'episodes')
  // 配音状态、字幕与单集 BGM/原声策略
  addColumnsIfMissing(sqlite, 'episodes', episodeColumns, {
    auto_dub: 'INTEGER DEFAULT 0', dub_status: 'TEXT', dub_progress: 'INTEGER DEFAULT 0',
    dub_note: 'TEXT', subtitle_url: 'TEXT', video_audio_mode: "TEXT DEFAULT 'auto'", bgm_url: 'TEXT',
  })
  // 激活音色的只读缓存，供角色列表展示；不参与配音解析
  addColumnsIfMissing(sqlite, 'characters', tableColumns(sqlite, 'characters'), {
    voice_prompt: 'TEXT', voice_status: 'TEXT',
  })
  // 合片/混音多版本与幂等判断
  addColumnsIfMissing(sqlite, 'video_merges', tableColumns(sqlite, 'video_merges'), {
    kind: "TEXT DEFAULT 'concat'", source_hash: 'TEXT', subtitle_url: 'TEXT',
    dialogue_track_url: 'TEXT', bgm_url: 'TEXT', mix_options: 'TEXT', transitions: 'TEXT',
  })
  // 过渡提示词来源 / 参考图三列：旧库补列，历史数据为空按原首尾帧与旧记录展示。
  // 过渡镜头类型扩展：历史行一律按 ai 处理；本地转场样式仅 fade 类型使用。
  addColumnsIfMissing(sqlite, 'video_transitions', tableColumns(sqlite, 'video_transitions'), {
    prompt_source: 'TEXT', first_frame_upload_url: 'TEXT', last_frame_upload_url: 'TEXT',
    reference_image_urls: 'TEXT', kind: "TEXT NOT NULL DEFAULT 'ai'", scene_id: 'INTEGER',
    text_content: 'TEXT', text_subtitle: 'TEXT', style: 'TEXT', edge_mode: "TEXT NOT NULL DEFAULT 'fade'",
  })
  sqlite.exec("UPDATE video_transitions SET kind = 'ai' WHERE kind IS NULL OR kind = ''")
  sqlite.exec("UPDATE video_transitions SET edge_mode = 'fade' WHERE edge_mode IS NULL OR edge_mode = ''")
  // 分镜内容指纹：台词抽取幂等；分镜计划层列与自动过渡分镜列
  const storyboardColumns = tableColumns(sqlite, 'storyboards')
  addColumnsIfMissing(sqlite, 'storyboards', storyboardColumns, {
    source_hash: 'TEXT', final_prompt_override: 'TEXT', transition: "TEXT DEFAULT 'cut'", continuity: 'TEXT',
    plan_id: 'INTEGER', plan_kind: 'TEXT', plan_version: 'INTEGER',
    generation_profile_json: 'TEXT', generation_slices_json: 'TEXT', director_shot_ids_json: 'TEXT',
    segment_key: 'TEXT',
    staging_job_id: 'INTEGER',
    // 自动插入的过渡分镜：类型与文字卡内容；历史分镜为空按普通分镜处理。
    transition_kind: 'TEXT', transition_text: 'TEXT', transition_subtitle: 'TEXT',
    // 参考素材区的人工覆盖（换资产包变体 / 钉图）：历史分镜为空即「完全按计划引用」。
    reference_overrides: 'TEXT',
  })
  // 镜头合同字段：旧数据 contract_version=0，解析后写入 1；全部可空，不阻断旧链路
  addColumnsIfMissing(sqlite, 'storyboards', storyboardColumns, {
    coverage_type: 'TEXT', axis_side: 'TEXT', screen_left: 'TEXT', screen_right: 'TEXT',
    foreground_shoulder: 'TEXT', cast_on_screen: 'TEXT', cast_off_screen: 'TEXT',
    blocking_start: 'TEXT', blocking_end: 'TEXT', action_start: 'TEXT', action_end: 'TEXT',
    gaze_target: 'TEXT', camera_side: 'TEXT', scene_geography_id: 'INTEGER', negative_constraints: 'TEXT',
    tags: 'TEXT', background_landmarks: 'TEXT', segment_plan: 'TEXT',
    // D1 段级拍摄方案建立的站位与纵深（JSON）；分镜计划继承，视频提示直接消费。
    staging_json: 'TEXT',
    contract_version: 'INTEGER NOT NULL DEFAULT 0', plan_unit_id: 'TEXT',
    // 第四步声音设计：单镜只存短增量与声音单元键
    sound_cue: 'TEXT', sound_unit_key: 'TEXT',
    // V3 里 shot_type 存镜头功能（master/ots），景别独立存列；
    // 旧数据从 description 的【D1-CAMERA-V1】景别= 回填，回填不到的按旧 shot_type 语义留空。
    shot_size: 'TEXT',
  })
  // 只回填明确带【D1-CAMERA-V1】景别= 的历史行；其余留空由插件数据自愈。
  const sizeFromDesc = (description: string | null): string => {
    const raw = String(description || '')
    const m = /【D1-CAMERA-V1】[^【]*?景别=([a-z_]+)/i.exec(raw)
    return m?.[1] || ''
  }
  const rowsWithDesc = sqlite.prepare(
    "SELECT id, description FROM storyboards WHERE (shot_size IS NULL OR shot_size = '') AND description LIKE '%景别=%'",
  ).all() as Array<{ id: number; description: string | null }>
  const updateSize = sqlite.prepare('UPDATE storyboards SET shot_size = ? WHERE id = ?')
  for (const row of rowsWithDesc) {
    const size = sizeFromDesc(row.description)
    if (size) updateSize.run(size, row.id)
  }
  // 分镜拆分：块间暂停请求（D10），旧任务默认 0
  addColumnsIfMissing(sqlite, 'storyboard_split_jobs', tableColumns(sqlite, 'storyboard_split_jobs'), {
    pause_requested: 'INTEGER NOT NULL DEFAULT 0',
  })
  // 动作检验策略快照：旧任务为空，按当前默认策略展示。
  addColumnsIfMissing(sqlite, 'storyboard_audit_jobs', tableColumns(sqlite, 'storyboard_audit_jobs'), {
    policy_json: 'TEXT',
  })
    // V3 落镜任务：旧库补齐唯一链 key、版本、参数、快照与当前步骤。
  addColumnsIfMissing(sqlite, 'storyboard_pipeline_jobs', tableColumns(sqlite, 'storyboard_pipeline_jobs'), {
      chain_key: "TEXT NOT NULL DEFAULT 'v3-five-layer'", chain_version: "TEXT DEFAULT '1'",
    parameters_json: 'TEXT', snapshot_json: 'TEXT', current_step_key: 'TEXT', run_started_at: 'TEXT',
  })
    sqlite.exec(`
      UPDATE storyboard_pipeline_jobs
      SET status = 'interrupted',
          error_msg = COALESCE(error_msg, '旧分镜生成链已下线；请从当前获批计划对重新落镜'),
          updated_at = COALESCE(updated_at, datetime('now'))
      WHERE status IN ('pending', 'running')
    `)
  // 台词时间段覆盖：旧库补列；为空时仍按分镜时长自动排布。
  addColumnsIfMissing(sqlite, 'storyboard_lines', tableColumns(sqlite, 'storyboard_lines'), {
    voice_start_ms: 'INTEGER', voice_duration_ms: 'INTEGER',
  })
  // 生成后验收的音频听审快照：旧报告为空，前端按“未记录”展示。
  addColumnsIfMissing(sqlite, 'acceptance_reports', tableColumns(sqlite, 'acceptance_reports'), {
    audio_json: 'TEXT',
  })
}

/**
 * 原「===== 配音工作台：台词锚点/排序/修订字段；旧库重建为 storyboard_id 可空 =====」段。
 */
export function applyDubbingWorkbenchColumns(sqlite: Database.Database): void {
  const lineColumns = tableColumns(sqlite, 'storyboard_lines')
  const workbenchLineColumns: Record<string, string> = {
    anchor_type: "TEXT DEFAULT 'shot'", sort_order: 'INTEGER DEFAULT 0', origin_key: 'TEXT',
    text_revision: 'INTEGER DEFAULT 1', audio_stale: 'INTEGER DEFAULT 0', active_take_id: 'INTEGER',
    deleted_at: 'TEXT', direction: 'TEXT',
  }
  addColumnsIfMissing(sqlite, 'storyboard_lines', lineColumns, workbenchLineColumns)
  rebuildStoryboardLinesIfNeeded(sqlite)
  // 多轨混音增量字段：只加可空列/带默认值列，历史轨道与片段保持可读。
  addColumnsIfMissing(sqlite, 'episode_audio_tracks', tableColumns(sqlite, 'episode_audio_tracks'), {
    role: 'TEXT', pan: 'REAL DEFAULT 0', bus_id: 'INTEGER', locked: 'INTEGER DEFAULT 0',
    hidden: 'INTEGER DEFAULT 0', color: 'TEXT', height: 'INTEGER DEFAULT 72', stem_asset_id: 'INTEGER',
    duck_attack_ms: 'INTEGER DEFAULT 20', duck_release_ms: 'INTEGER DEFAULT 250', origin: 'TEXT',
  })
  addColumnsIfMissing(sqlite, 'episode_audio_clips', tableColumns(sqlite, 'episode_audio_clips'), {
    asset_id: 'INTEGER', gain_db: 'REAL DEFAULT 0', pan: 'REAL DEFAULT 0',
    fade_curve: "TEXT DEFAULT 'linear'", locked: 'INTEGER DEFAULT 0', muted: 'INTEGER DEFAULT 0',
    name: 'TEXT', color: 'TEXT', take_id: 'INTEGER', follow_take: 'INTEGER DEFAULT 1',
    loop: 'INTEGER DEFAULT 0', sound_cue_id: 'INTEGER',
  })
  addColumnsIfMissing(sqlite, 'sound_cues', tableColumns(sqlite, 'sound_cues'), {
    plan_shot_id: 'TEXT', to_plan_shot_id: 'TEXT', asset_id: 'INTEGER', generation_status: "TEXT DEFAULT 'idle'",
    generation_error: 'TEXT', generated_at: 'TEXT',
  })
  const episodeColumns = tableColumns(sqlite, 'episodes')
  // 配音交付形态：text 表示只交付配音对白文本，不调用 TTS；历史集按 audio 处理
  if (!episodeColumns.has('dub_mode')) sqlite.exec("ALTER TABLE episodes ADD COLUMN dub_mode TEXT DEFAULT 'audio'")
  if (!episodeColumns.has('mix_revision_id')) sqlite.exec('ALTER TABLE episodes ADD COLUMN mix_revision_id INTEGER')
  if (!episodeColumns.has('mix_virtual_tracks')) sqlite.exec('ALTER TABLE episodes ADD COLUMN mix_virtual_tracks TEXT')
  if (!episodeColumns.has('last_extract_at')) sqlite.exec('ALTER TABLE episodes ADD COLUMN last_extract_at TEXT')
  // 项目级旁白音色与默认 BGM
  const dramaColumns = tableColumns(sqlite, 'dramas')
  if (!dramaColumns.has('narrator_voice_id')) sqlite.exec('ALTER TABLE dramas ADD COLUMN narrator_voice_id INTEGER')
  if (!dramaColumns.has('bgm_url')) sqlite.exec('ALTER TABLE dramas ADD COLUMN bgm_url TEXT')
  // 旁白形态：对白驱动 / 旁白驱动小说改编
  if (!dramaColumns.has('narration_form')) sqlite.exec(`ALTER TABLE dramas ADD COLUMN narration_form TEXT DEFAULT 'dialogue'`)
}

/**
 * 原「===== V3 列扩展：小说来源与故事圣经 =====」段。
 * 补列循环保留原文写法（novel-schema-structure.test.mjs 按字面匹配）。
 */
export function applyNovelV3Columns(sqlite: Database.Database): void {
  const dramaColumns = tableColumns(sqlite, 'dramas')
  if (!dramaColumns.has('source_novel_id')) sqlite.exec('ALTER TABLE dramas ADD COLUMN source_novel_id INTEGER')
  if (!dramaColumns.has('story_bible')) sqlite.exec('ALTER TABLE dramas ADD COLUMN story_bible TEXT')
  const episodeColumns = tableColumns(sqlite, 'episodes')
  const novelEpisodeColumns: Record<string, string> = {
    source_chapter_no: 'INTEGER',
    source_part_no: 'INTEGER',
    source_stale: 'INTEGER DEFAULT 0',
  }
  for (const [name, type] of Object.entries(novelEpisodeColumns)) {
    if (!episodeColumns.has(name)) sqlite.exec(`ALTER TABLE episodes ADD COLUMN ${name} ${type}`)
  }
}

/**
 * 原「===== V3-D 视频制作双模式：旧库补列，默认原生模式 =====」段。
 */
export function applyVideoDualModeColumns(sqlite: Database.Database): void {
  addColumnsIfMissing(sqlite, 'episodes', tableColumns(sqlite, 'episodes'), {
    video_mode: "TEXT DEFAULT 'native'", comfyui_config_id: 'INTEGER', comfyui_workflow_json: 'TEXT',
  })
}

/**
 * 原「===== V3 剪辑工作台：旧库幂等补列，默认只读且不影响既有数据 =====」段
 * （含计划信封 / 导演预演补列与旧库回填）。
 */
export function applyEditWorkbenchColumns(sqlite: Database.Database): void {
  addColumnsIfMissing(sqlite, 'episodes', tableColumns(sqlite, 'episodes'), {
    edit_revision_id: 'INTEGER', edit_plan_hash: 'TEXT', edit_sync_hash: 'TEXT', edit_enabled: 'INTEGER DEFAULT 0',
  })
  addColumnsIfMissing(sqlite, 'mix_revisions', tableColumns(sqlite, 'mix_revisions'), {
    edit_revision_id: 'INTEGER', edit_sync_hash: 'TEXT', dialogue_sync_hash: 'TEXT',
    source_kind: "TEXT DEFAULT 'legacy'",
  })

  // 计划信封：旧库补 plan_kind，历史行默认 v2；v3 与 v2 共用版本与确认表。
  const planColumns = tableColumns(sqlite, 'storyboard_v2_plans')
  if (!planColumns.has('plan_kind')) {
    sqlite.exec("ALTER TABLE storyboard_v2_plans ADD COLUMN plan_kind TEXT NOT NULL DEFAULT 'v2'")
  }
  // 导演预演 D0/D1：同一计划信封的阶段行、来源/计划 hash 和 Skill/知识/资产版本。
  addColumnsIfMissing(sqlite, 'storyboard_v2_plans', planColumns, {
    stage: 'TEXT', family_id: 'INTEGER', source_plan_id: 'INTEGER', source_plan_version: 'INTEGER',
    source_kind: 'TEXT', source_hash: 'TEXT', plan_hash: 'TEXT', schema_version: 'INTEGER',
    skill_versions_json: 'TEXT', knowledge_versions_json: 'TEXT', asset_versions_json: 'TEXT',
    approved_by: 'TEXT', approved_at: 'TEXT', approval_note: 'TEXT',
    revision_of_plan_id: 'INTEGER', revision_of_plan_version: 'INTEGER',
    revision_reason: 'TEXT', revision_diff_json: 'TEXT', revised_by: 'TEXT', revised_at: 'TEXT',
  })
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_storyboard_v2_plans_stage ON storyboard_v2_plans (episode_id, plan_kind, stage, version)')

  addColumnsIfMissing(sqlite, 'episode_exports', tableColumns(sqlite, 'episode_exports'), {
    edit_revision_id: 'INTEGER', mix_revision_id: 'INTEGER', edit_plan_hash: 'TEXT',
    edit_sync_hash: 'TEXT', dialogue_sync_hash: 'TEXT', render_mode: 'TEXT',
    subtitle_mode: 'TEXT', file_name: 'TEXT',
  })

  // 旧库回填：已有剪辑版本的分集标记为启用，并指向当前版本；无版本保持默认 0。
  sqlite.exec(`
    UPDATE episodes
    SET edit_enabled = 1,
        edit_revision_id = COALESCE(edit_revision_id, (
          SELECT id FROM edit_revisions
          WHERE edit_revisions.episode_id = episodes.id AND is_current = 1
          LIMIT 1
        ))
    WHERE EXISTS (
      SELECT 1 FROM edit_revisions WHERE edit_revisions.episode_id = episodes.id
    )
  `)
}

/**
 * 小说故事坐标：旧库先加列再回填，避免被新库默认值 first 覆盖历史作品。
 * 剧集素材关联：先清掉旧库可能存在的重复行，再建唯一索引，防止并发自动关联重复写入。
 */
export function applyNovelAtlasColumns(sqlite: Database.Database): void {
  const novelColumns = tableColumns(sqlite, 'novels')
  if (!novelColumns.has('narrative_person')) {
    sqlite.exec('ALTER TABLE novels ADD COLUMN narrative_person TEXT')
    sqlite.exec("UPDATE novels SET narrative_person = 'third_limited' WHERE narrative_person IS NULL")
  }
  if (!novelColumns.has('timeline_events')) sqlite.exec('ALTER TABLE novels ADD COLUMN timeline_events TEXT')
  if (!novelColumns.has('world_map')) sqlite.exec('ALTER TABLE novels ADD COLUMN world_map TEXT')
  if (!novelColumns.has('background')) sqlite.exec('ALTER TABLE novels ADD COLUMN background TEXT')
  if (!novelColumns.has('writing_style')) sqlite.exec('ALTER TABLE novels ADD COLUMN writing_style TEXT')
  for (const [table, assetColumn] of [
    ['episode_characters', 'character_id'],
    ['episode_scenes', 'scene_id'],
    ['episode_props', 'prop_id'],
  ]) {
    sqlite.exec(`DELETE FROM ${table} WHERE id NOT IN (SELECT MIN(id) FROM ${table} GROUP BY episode_id, ${assetColumn})`)
    sqlite.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_unique ON ${table} (episode_id, ${assetColumn})`)
  }
}

/**
 * 原「===== 配音工作台回填：旧音频生成首个 Take、轨道 role、每集默认总线 =====」段。
 */
export function backfillDubbingWorkbench(sqlite: Database.Database): void {
  const nowIso = new Date().toISOString()
  sqlite.prepare(
    `INSERT INTO line_takes (
       line_id, episode_id, drama_id, take_no, text, speak_text, text_revision, voice_id,
       params_json, context_mode, audio_url, duration_ms, hash, status, is_active, created_at
     )
     SELECT l.id, l.episode_id, l.drama_id, 1, l.text, l.speak_text, COALESCE(l.text_revision, 1), l.voice_id,
            NULL, 'off', l.audio_url, l.audio_duration_ms, l.audio_hash, 'ready', 1, COALESCE(l.updated_at, ?)
     FROM storyboard_lines l
     WHERE l.audio_url IS NOT NULL AND l.status = 'ready' AND l.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM line_takes t WHERE t.line_id = l.id AND t.is_active = 1)`,
  ).run(nowIso)
  sqlite.exec(
    `UPDATE storyboard_lines
     SET active_take_id = (SELECT t.id FROM line_takes t WHERE t.line_id = storyboard_lines.id AND t.is_active = 1)
     WHERE deleted_at IS NULL AND active_take_id IS NULL
       AND EXISTS (SELECT 1 FROM line_takes t WHERE t.line_id = storyboard_lines.id AND t.is_active = 1)`,
  )
  sqlite.exec(
    `UPDATE episode_audio_tracks
     SET role = CASE kind
       WHEN 'voice' THEN 'dialogue'
       WHEN 'ambience' THEN 'ambience'
       WHEN 'sfx' THEN 'sfx'
       WHEN 'bgm' THEN 'bgm'
       WHEN 'custom' THEN 'custom'
       ELSE 'custom'
     END
     WHERE role IS NULL`,
  )
  const defaultBuses = [
    { key: 'dialogue', name: '对白', ducking: 0, lufs: -16, ceiling: null },
    { key: 'original', name: '原声', ducking: 1, lufs: null, ceiling: null },
    { key: 'sfx', name: '音效', ducking: 0, lufs: null, ceiling: null },
    { key: 'bgm', name: '配乐', ducking: 1, lufs: null, ceiling: null },
    { key: 'master', name: '总输出', ducking: 0, lufs: -16, ceiling: -1.5 },
  ]
  const insertBus = sqlite.prepare(
    `INSERT INTO audio_buses (
       episode_id, key, name, volume, muted, solo, ducking, duck_ratio, duck_attack_ms, duck_release_ms,
       lufs_target, limiter_ceiling, created_at, updated_at
     )
     SELECT e.id, ?, ?, 1, 0, 0, ?, 6, 20, 250, ?, ?, ?, ?
     FROM episodes e
     WHERE NOT EXISTS (SELECT 1 FROM audio_buses b WHERE b.episode_id = e.id AND b.key = ?)`,
  )
  for (const bus of defaultBuses) {
    insertBus.run(bus.key, bus.name, bus.ducking, bus.lufs, bus.ceiling, nowIso, nowIso, bus.key)
  }
}
