/**
 * 配音域 DDL（三个片段，裁决 D）：声音设计段 / V2 台词与混音主段 / 配音索引块。
 * 自 sqlite-schema.ts 原样拆出（计划点 4），语句顺序保持原数组相对顺序。
 */

/**
 * 台词行 DDL：新库与旧库重建共用。
 * storyboard_id 可空以支持不绑定镜头的绝对锚点台词。
 */
export function storyboardLinesDdl(tableName = 'storyboard_lines') {
  return `CREATE TABLE IF NOT EXISTS ${tableName} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    storyboard_id INTEGER,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    line_no INTEGER NOT NULL,
    speaker_type TEXT NOT NULL DEFAULT 'dialogue',
    character_id INTEGER,
    voice_id INTEGER,
    voice_locked INTEGER DEFAULT 0,
    speaker_name TEXT,
    text TEXT NOT NULL,
    speak_text TEXT,
    subtitle_text TEXT,
    emotion TEXT,
    direction TEXT,
    speed REAL DEFAULT 1.0,
    planned_start_ms INTEGER,
    planned_end_ms INTEGER,
    start_ms INTEGER,
    end_ms INTEGER,
    voice_start_ms INTEGER,
    voice_duration_ms INTEGER,
    audio_url TEXT,
    audio_duration_ms INTEGER,
    audio_hash TEXT,
    status TEXT DEFAULT 'pending',
    overflow_ms INTEGER DEFAULT 0,
    stale INTEGER DEFAULT 0,
    source TEXT DEFAULT 'auto',
    locked INTEGER DEFAULT 0,
    needs_review INTEGER DEFAULT 0,
    error TEXT,
    anchor_type TEXT DEFAULT 'shot',
    sort_order INTEGER DEFAULT 0,
    origin_key TEXT,
    text_revision INTEGER DEFAULT 1,
    audio_stale INTEGER DEFAULT 0,
    active_take_id INTEGER,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (storyboard_id, line_no)
  )`
}

/** 声音设计段：声音计划与声音单元 */
export const soundDubbingPlansDdl: string[] = [

  `CREATE TABLE IF NOT EXISTS sound_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    plan_json TEXT,
    validation_json TEXT,
    fingerprint TEXT,
    model TEXT,
    config_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sound_plans_episode ON sound_plans (episode_id, version)`,

  `CREATE TABLE IF NOT EXISTS sound_cues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    unit_key TEXT NOT NULL,
    unit_label TEXT,
    kind TEXT NOT NULL,
    plan_shot_id TEXT,
    to_plan_shot_id TEXT,
    from_shot_id INTEGER,
    to_shot_id INTEGER,
    from_shot_number INTEGER,
    to_shot_number INTEGER,
    start_ms INTEGER,
    end_ms INTEGER,
    description TEXT NOT NULL,
    intensity TEXT,
    entry TEXT,
    exit TEXT,
    delivery TEXT DEFAULT 'native',
    sort_order INTEGER NOT NULL DEFAULT 0,
    asset_id INTEGER,
    generation_status TEXT DEFAULT 'idle',
    generation_error TEXT,
    generated_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sound_cues_plan ON sound_cues (plan_id, kind, sort_order)`,
]

export const soundDubbingDdl: string[] = [

  // ===== V2：音色档案 / 台词 / 宫格 / 剧本导入 / 持久化队列 =====

  // 一个可复现的声音。旁白用 scope='narrator' + character_id=NULL
  `CREATE TABLE IF NOT EXISTS character_voices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    character_id INTEGER,
    scope TEXT NOT NULL DEFAULT 'character',
    name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'design',
    provider TEXT,
    model TEXT,
    external_voice_id TEXT,
    voice_prompt TEXT,
    voice_prompt_source TEXT DEFAULT 'llm',
    design_instruct TEXT,
    ref_audio_url TEXT,
    ref_text TEXT,
    x_vector_only INTEGER DEFAULT 0,
    sample_url TEXT,
    sample_text TEXT,
    gender TEXT,
    age_range TEXT,
    pitch TEXT,
    speed REAL DEFAULT 1.0,
    emotion TEXT,
    language TEXT DEFAULT 'Chinese',
    seed INTEGER,
    consent_confirmed_at TEXT,
    status TEXT DEFAULT 'draft',
    error TEXT,
    is_active INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  // 最小配音单位：一个分镜里的一句话（storyboard_id 为空表示绝对锚点）
  storyboardLinesDdl(),

  // 成片附加音轨与时间段片段（V3 多轨混音）
  `CREATE TABLE IF NOT EXISTS episode_audio_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'ambience',
    name TEXT NOT NULL,
    volume REAL DEFAULT 1.0,
    muted INTEGER DEFAULT 0,
    solo INTEGER DEFAULT 0,
    ducking INTEGER DEFAULT 1,
    loop INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT 0,
    origin TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS episode_audio_clips (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id INTEGER NOT NULL,
    episode_id INTEGER NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    source_start_ms INTEGER DEFAULT 0,
    fade_in_ms INTEGER DEFAULT 0,
    fade_out_ms INTEGER DEFAULT 0,
    source_url TEXT,
    text TEXT,
    voice_id INTEGER,
    audio_url TEXT,
    status TEXT DEFAULT 'ready',
    error TEXT,
    line_id INTEGER,
    sound_cue_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  // 配音工作台：每句台词的多次合成结果；同句最多一条 is_active=1
  `CREATE TABLE IF NOT EXISTS line_takes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    line_id INTEGER NOT NULL,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    take_no INTEGER NOT NULL,
    text TEXT NOT NULL,
    speak_text TEXT,
    text_revision INTEGER DEFAULT 1,
    voice_id INTEGER,
    voice_fingerprint TEXT,
    provider TEXT,
    model TEXT,
    config_id INTEGER,
    params_json TEXT,
    context_mode TEXT DEFAULT 'off',
    context_json TEXT,
    context_hash TEXT,
    audio_url TEXT,
    duration_ms INTEGER,
    hash TEXT,
    status TEXT DEFAULT 'generating',
    error TEXT,
    is_active INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  // 音色试听 / 自由试音历史
  `CREATE TABLE IF NOT EXISTS voice_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voice_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    kind TEXT DEFAULT 'audition',
    text TEXT NOT NULL,
    text_source TEXT DEFAULT 'default',
    seed INTEGER,
    provider TEXT,
    model TEXT,
    params_json TEXT,
    audio_url TEXT,
    duration_ms INTEGER,
    hash TEXT,
    status TEXT DEFAULT 'generating',
    error TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  // 已删除台词的墓碑：重抽时跳过，避免已删台词复活
  `CREATE TABLE IF NOT EXISTS line_tombstones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    storyboard_id INTEGER,
    origin_key TEXT NOT NULL,
    text_hash TEXT,
    speaker_key TEXT,
    reason TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  // 原声分离素材：原声 / 人声 / 伴奏 / 对白 / 环境等
  `CREATE TABLE IF NOT EXISTS episode_audio_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    source_hash TEXT,
    url TEXT,
    duration_ms INTEGER,
    sample_rate INTEGER,
    channels INTEGER,
    engine TEXT,
    model TEXT,
    model_license TEXT,
    confidence REAL,
    status TEXT DEFAULT 'ready',
    error TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  // 混音总线：dialogue / original / sfx / bgm / master
  `CREATE TABLE IF NOT EXISTS audio_buses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    volume REAL DEFAULT 1.0,
    muted INTEGER DEFAULT 0,
    solo INTEGER DEFAULT 0,
    ducking INTEGER DEFAULT 1,
    duck_ratio REAL DEFAULT 6,
    duck_attack_ms INTEGER DEFAULT 20,
    duck_release_ms INTEGER DEFAULT 250,
    lufs_target REAL,
    limiter_ceiling REAL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (episode_id, key)
  )`,

  // 混音计划版本快照
  `CREATE TABLE IF NOT EXISTS mix_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    revision_no INTEGER NOT NULL,
    plan_json TEXT NOT NULL,
    plan_hash TEXT,
    note TEXT,
    is_current INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (episode_id, revision_no)
  )`,

  // 从混音移除的台词：虚拟对白轨不再生成对应片段（不影响台词准备/生成页）
  `CREATE TABLE IF NOT EXISTS episode_mix_line_exclusions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    line_id INTEGER NOT NULL,
    reason TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (episode_id, line_id)
  )`,

  // 导出记录：混音 / 成片 / 分轨 / 字幕
  `CREATE TABLE IF NOT EXISTS episode_exports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    preset TEXT,
    params_json TEXT,
    plan_revision_id INTEGER,
    plan_hash TEXT,
    source_video_hash TEXT,
    subtitle_hash TEXT,
    status TEXT DEFAULT 'pending',
    progress INTEGER DEFAULT 0,
    error TEXT,
    output_url TEXT,
    duration_ms INTEGER,
    size_bytes INTEGER,
    lufs REAL,
    true_peak REAL,
    lra REAL,
    is_current INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    finished_at TEXT,
    deleted_at TEXT
  )`,

  // 每集一份可变剪辑草稿
  `CREATE TABLE IF NOT EXISTS episode_edit_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER,
    plan_json TEXT NOT NULL,
    plan_hash TEXT,
    edit_sync_hash TEXT,
    version INTEGER NOT NULL DEFAULT 0,
    base_revision_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  // 不可变剪辑版本快照
  `CREATE TABLE IF NOT EXISTS edit_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    revision_no INTEGER NOT NULL,
    plan_json TEXT NOT NULL,
    plan_hash TEXT NOT NULL,
    edit_sync_hash TEXT NOT NULL,
    render_hash TEXT,
    duration_ms INTEGER,
    clip_count INTEGER,
    note TEXT,
    is_current INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,

  // 剪辑轨 / 原声参考 / 精确预览 / 缩略图缓存
  `CREATE TABLE IF NOT EXISTS edit_renders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    edit_revision_id INTEGER,
    render_hash TEXT,
    edit_sync_hash TEXT,
    dialogue_sync_hash TEXT,
    subtitle_hash TEXT,
    mix_revision_id INTEGER,
    audio_version INTEGER,
    cache_key TEXT,
    range_start_ms INTEGER,
    range_end_ms INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    progress INTEGER NOT NULL DEFAULT 0,
    output_url TEXT,
    output_path TEXT,
    duration_ms INTEGER,
    size_bytes INTEGER,
    error TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT,
    deleted_at TEXT
  )`,

  // 预览代理：低码率/低分辨率源，按源指纹失效
  `CREATE TABLE IF NOT EXISTS episode_media_proxies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER,
    source_url TEXT NOT NULL,
    source_fingerprint TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    progress INTEGER NOT NULL DEFAULT 0,
    output_url TEXT,
    width INTEGER,
    height INTEGER,
    error TEXT,
    created_at TEXT NOT NULL,
    finished_at TEXT
  )`,

  // 编辑 / 导出互斥锁
  `CREATE TABLE IF NOT EXISTS episode_locks (
    episode_id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    owner TEXT NOT NULL,
    acquired_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,

  // 配音持久化任务（试听不落库；批量生成/分离/导出走这里）
  `CREATE TABLE IF NOT EXISTS dubbing_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER,
    kind TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    progress INTEGER DEFAULT 0,
    step TEXT,
    payload_json TEXT,
    result_json TEXT,
    error TEXT,
    started_at TEXT,
    finished_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  // 宫格图：一次生成 N 格，再按坐标切分
  `CREATE TABLE IF NOT EXISTS grid_sheets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    episode_id INTEGER,
    kind TEXT NOT NULL,
    rows INTEGER NOT NULL,
    cols INTEGER NOT NULL,
    prompt TEXT,
    image_url TEXT,
    cells TEXT,
    inset REAL DEFAULT 0.015,
    status TEXT DEFAULT 'pending',
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  // 整本剧本导入：同项目同文件只解析一次
  `CREATE TABLE IF NOT EXISTS script_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    filename TEXT,
    source_hash TEXT NOT NULL,
    raw_text TEXT,
    chapter_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'parsed',
    created_at TEXT NOT NULL,
    UNIQUE (drama_id, source_hash)
  )`,

  `CREATE TABLE IF NOT EXISTS script_chapters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    import_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    chapter_index INTEGER NOT NULL,
    part_no INTEGER DEFAULT 1,
    title TEXT,
    content TEXT NOT NULL,
    char_count INTEGER DEFAULT 0,
    episode_id INTEGER,
    created_at TEXT NOT NULL,
    UNIQUE (import_id, chapter_index, part_no)
  )`,

  // 持久化队列：心跳恢复 + 资源锁
  `CREATE TABLE IF NOT EXISTS pipeline_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    drama_id INTEGER,
    episode_id INTEGER,
    resource TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    priority INTEGER DEFAULT 0,
    payload TEXT,
    progress INTEGER DEFAULT 0,
    note TEXT,
    error TEXT,
    attempts INTEGER DEFAULT 0,
    max_attempts INTEGER DEFAULT 2,
    locked_by TEXT,
    heartbeat_at TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  )`,
]

/** 配音索引块：V2 主段各表的索引 */
export const soundDubbingIndexesDdl: string[] = [

  `CREATE INDEX IF NOT EXISTS idx_character_voices_char ON character_voices (character_id)`,
  `CREATE INDEX IF NOT EXISTS idx_character_voices_drama ON character_voices (drama_id, scope)`,
  `CREATE INDEX IF NOT EXISTS idx_lines_storyboard ON storyboard_lines (storyboard_id, line_no)`,
  `CREATE INDEX IF NOT EXISTS idx_lines_episode ON storyboard_lines (episode_id, start_ms)`,
  `CREATE INDEX IF NOT EXISTS idx_line_takes_line ON line_takes (line_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_line_takes_active ON line_takes (line_id) WHERE is_active = 1`,
  `CREATE INDEX IF NOT EXISTS idx_line_takes_episode_status ON line_takes (episode_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_voice_samples_voice ON voice_samples (voice_id, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_line_tombstones_origin ON line_tombstones (episode_id, origin_key)`,
  `CREATE INDEX IF NOT EXISTS idx_audio_assets_episode ON episode_audio_assets (episode_id, kind, source_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_mix_revisions_episode ON mix_revisions (episode_id, revision_no)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_mix_revisions_current ON mix_revisions (episode_id) WHERE is_current = 1`,
  `CREATE INDEX IF NOT EXISTS idx_edit_renders_cache ON edit_renders (episode_id, kind, status, render_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_edit_renders_sync ON edit_renders (episode_id, kind, status, edit_sync_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_edit_renders_revision ON edit_renders (edit_revision_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_media_proxies_source ON episode_media_proxies (episode_id, source_url, source_fingerprint)`,
  `CREATE INDEX IF NOT EXISTS idx_episode_exports_episode ON episode_exports (episode_id, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_episode_exports_current ON episode_exports (episode_id, kind) WHERE is_current = 1`,
  `CREATE INDEX IF NOT EXISTS idx_dubbing_jobs_episode ON dubbing_jobs (episode_id, kind, status)`,
  `CREATE INDEX IF NOT EXISTS idx_pipeline_jobs_status ON pipeline_jobs (status, resource, priority)`,
  `CREATE INDEX IF NOT EXISTS idx_pipeline_jobs_episode ON pipeline_jobs (episode_id)`,
  `CREATE INDEX IF NOT EXISTS idx_script_chapters_import ON script_chapters (import_id, chapter_index)`,
]

