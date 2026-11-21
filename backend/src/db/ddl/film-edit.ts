/**
 * 剪辑域 DDL：合片 / 过渡 / 道具与素材资产 / 应用级全局设置。
 * 自 sqlite-schema.ts 原样拆出（计划点 4），语句顺序保持原数组相对顺序。
 */
export const filmEditDdl: string[] = [

  `CREATE TABLE IF NOT EXISTS video_merges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER,
    drama_id INTEGER,
    title TEXT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    scenes TEXT,
    merged_url TEXT,
    duration INTEGER,
    task_id TEXT,
    error_msg TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    deleted_at TEXT
  )`,

  // AI 过渡片段：相邻两镜的断点记录，一断点一行
  `CREATE TABLE IF NOT EXISTS video_transitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER,
    kind TEXT NOT NULL DEFAULT 'ai',
    scene_id INTEGER,
    text_content TEXT,
    text_subtitle TEXT,
    style TEXT,
    edge_mode TEXT NOT NULL DEFAULT 'fade',
    from_storyboard_id INTEGER NOT NULL,
    to_storyboard_id INTEGER NOT NULL,
    from_video_url TEXT,
    to_video_url TEXT,
    first_frame_url TEXT,
    last_frame_url TEXT,
    first_frame_upload_url TEXT,
    last_frame_upload_url TEXT,
    reference_image_urls TEXT,
    source_hash TEXT,
    prompt TEXT,
    prompt_source TEXT,
    provider TEXT,
    model TEXT,
    config_id INTEGER,
    config_base_url TEXT,
    duration_requested REAL,
    duration_effective REAL,
    duration_actual REAL,
    audio_mode TEXT DEFAULT 'ambient',
    status TEXT DEFAULT 'pending',
    video_url TEXT,
    sys_task_id INTEGER,
    error_msg TEXT,
    enabled INTEGER DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_video_transitions_boundary ON video_transitions (episode_id, from_storyboard_id, to_storyboard_id)`,
  `CREATE INDEX IF NOT EXISTS idx_video_transitions_episode ON video_transitions (episode_id)`,
  `CREATE INDEX IF NOT EXISTS idx_video_transitions_status ON video_transitions (status)`,

  `CREATE TABLE IF NOT EXISTS props (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    type TEXT,
    description TEXT,
    prompt TEXT,
    final_prompt TEXT,
    image_url TEXT,
    reference_images TEXT,
    local_path TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER,
    episode_id INTEGER,
    storyboard_id INTEGER,
    storyboard_num INTEGER,
    name TEXT,
    description TEXT,
    type TEXT,
    category TEXT,
    url TEXT,
    thumbnail_url TEXT,
    local_path TEXT,
    file_size INTEGER,
    mime_type TEXT,
    width INTEGER,
    height INTEGER,
    duration INTEGER,
    format TEXT,
    image_gen_id INTEGER,
    video_gen_id INTEGER,
    is_favorite INTEGER DEFAULT 0,
    view_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  // 应用级全局设置（key-value，如 AI 内容语言 content_language）
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
]

