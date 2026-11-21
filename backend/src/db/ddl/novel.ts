/**
 * 小说域 DDL：novels 及其从属表（章节 / 图谱快照 / 任务 / 导入）。
 * 自 sqlite-schema.ts 原样拆出（计划点 4），语句顺序保持原数组相对顺序。
 */
export const novelDdl: string[] = [

  // ===== V3：小说创作（novels 及其从属表） =====

  `CREATE TABLE IF NOT EXISTS novels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    topic TEXT,
    genre TEXT,
    background TEXT,
    writing_style TEXT,
    number_of_chapters INTEGER DEFAULT 100,
    word_number INTEGER DEFAULT 3000,
    user_guidance TEXT,
    core_seed TEXT,
    character_dynamics TEXT,
    world_building TEXT,
    plot_architecture TEXT,
    character_state TEXT,
    chapter_blueprint TEXT,
    global_summary TEXT,
    graph_meta TEXT,
    architecture_generated INTEGER DEFAULT 0,
    blueprint_generated INTEGER DEFAULT 0,
    status TEXT DEFAULT 'draft',
    content_updated_at TEXT,
    narrative_person TEXT DEFAULT 'first',
    timeline_events TEXT,
    world_map TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS novel_chapters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    novel_id INTEGER NOT NULL,
    chapter_no INTEGER NOT NULL,
    title TEXT,
    content TEXT,
    word_count INTEGER DEFAULT 0,
    content_hash TEXT,
    status TEXT DEFAULT 'draft',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (novel_id, chapter_no)
  )`,

  `CREATE TABLE IF NOT EXISTS novel_graph_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    novel_id INTEGER NOT NULL,
    chapter_no INTEGER NOT NULL,
    nodes TEXT,
    edges TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (novel_id, chapter_no)
  )`,

  `CREATE TABLE IF NOT EXISTS novel_chapter_graphs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    novel_id INTEGER NOT NULL,
    chapter_no INTEGER NOT NULL,
    nodes TEXT,
    edges TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (novel_id, chapter_no)
  )`,

  `CREATE TABLE IF NOT EXISTS novel_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    novel_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    chapter_no INTEGER,
    status TEXT NOT NULL DEFAULT 'queued',
    stage TEXT,
    progress INTEGER DEFAULT 0,
    total INTEGER DEFAULT 0,
    message TEXT,
    partial TEXT,
    result TEXT,
    error TEXT,
    error_code TEXT,
    cancel_requested INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  )`,

  `CREATE TABLE IF NOT EXISTS novel_imports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    novel_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    request_id TEXT,
    mode TEXT DEFAULT 'manual',
    status TEXT DEFAULT 'active',
    source_updated_at TEXT,
    last_synced_at TEXT,
    last_sync_summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (novel_id, drama_id)
  )`,

  `CREATE TABLE IF NOT EXISTS novel_import_episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    import_id INTEGER NOT NULL,
    chapter_no INTEGER NOT NULL,
    part_no INTEGER DEFAULT 1,
    episode_id INTEGER NOT NULL,
    content_hash TEXT,
    chapter_hash TEXT,
    synced_title TEXT,
    status TEXT DEFAULT 'synced',
    synced_at TEXT,
    UNIQUE (import_id, chapter_no, part_no)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_novels_updated ON novels (deleted_at, updated_at)`,
  `CREATE INDEX IF NOT EXISTS idx_novel_chapters_novel ON novel_chapters (novel_id, chapter_no)`,
  `CREATE INDEX IF NOT EXISTS idx_novel_jobs_novel ON novel_jobs (novel_id, status)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_novel_jobs_running ON novel_jobs (novel_id) WHERE status = 'running'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_novel_imports_request ON novel_imports (request_id)`,
  `CREATE INDEX IF NOT EXISTS idx_novel_imports_drama ON novel_imports (drama_id)`,
  `CREATE INDEX IF NOT EXISTS idx_novel_import_eps_import ON novel_import_episodes (import_id, chapter_no)`,
]

