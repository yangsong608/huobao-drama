export const crewDdl = [
  `CREATE TABLE IF NOT EXISTS shot_specialist_works (
    id INTEGER PRIMARY KEY AUTOINCREMENT, storyboard_id INTEGER NOT NULL,
    role TEXT NOT NULL, input_hash TEXT NOT NULL, brief TEXT NOT NULL,
    status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
    producer TEXT, content TEXT, reviewer TEXT, review_note TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shot_specialist ON shot_specialist_works(storyboard_id, role, id)`,
  `CREATE TABLE IF NOT EXISTS specialist_segment_candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    drama_id INTEGER NOT NULL,
    segment_id TEXT NOT NULL,
    role TEXT NOT NULL,
    need_key TEXT NOT NULL,
    source_script_hash TEXT NOT NULL,
    candidate_version INTEGER NOT NULL,
    content TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    producer TEXT,
    reviewer TEXT,
    review_note TEXT,
    repair_count INTEGER NOT NULL DEFAULT 0,
    takeover_from_id INTEGER,
    takeover_diff TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(episode_id, segment_id, role, need_key, candidate_version)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_specialist_segment_candidate_scope
    ON specialist_segment_candidates(episode_id, segment_id, role, status, candidate_version)`,
  `CREATE TABLE IF NOT EXISTS plan_shot_specialist_requirements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    plan_id INTEGER NOT NULL,
    plan_version INTEGER NOT NULL,
    plan_shot_id TEXT NOT NULL,
    role TEXT NOT NULL,
    applicable INTEGER NOT NULL,
    need_key TEXT,
    requirement TEXT NOT NULL,
    source_candidate_id INTEGER,
    source_candidate_version INTEGER,
    source_script_hash TEXT NOT NULL,
    decided_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(plan_id, plan_version, plan_shot_id, role)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plan_shot_specialist_requirements
    ON plan_shot_specialist_requirements(plan_id, plan_version, applicable, role)`,
  `CREATE TABLE IF NOT EXISTS plan_shot_specialist_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    plan_version INTEGER NOT NULL,
    plan_shot_id TEXT NOT NULL,
    role TEXT NOT NULL,
    segment_candidate_id INTEGER,
    segment_candidate_version INTEGER,
    content TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'delivered',
    producer TEXT NOT NULL,
    reviewer TEXT,
    review_note TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    is_final_consumed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(plan_id, plan_version, plan_shot_id, role)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plan_shot_specialist_final
    ON plan_shot_specialist_submissions(plan_id, plan_version, status, is_final_consumed)`,
  `CREATE TABLE IF NOT EXISTS plan_storyboard_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    plan_version INTEGER NOT NULL,
    plan_shot_id TEXT NOT NULL,
    storyboard_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    superseded_at TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_storyboard_active
    ON plan_storyboard_mappings(plan_id, plan_version, plan_shot_id)
    WHERE status = 'active'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_storyboard_active_storyboard
    ON plan_storyboard_mappings(plan_id, plan_version, storyboard_id)
    WHERE status = 'active'`,
  `CREATE TABLE IF NOT EXISTS video_prompt_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    storyboard_id INTEGER NOT NULL,
    plan_id INTEGER NOT NULL,
    plan_version INTEGER NOT NULL,
    plan_shot_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    prompt_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'candidate',
    producer TEXT NOT NULL,
    reviewer TEXT,
    review_note TEXT,
    created_at TEXT NOT NULL,
    approved_at TEXT,
    UNIQUE(storyboard_id, revision)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_video_prompt_one_approved
    ON video_prompt_revisions(storyboard_id)
    WHERE status = 'approved'`,
  `CREATE TABLE IF NOT EXISTS sound_prompt_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    sound_plan_id INTEGER NOT NULL,
    sound_plan_version INTEGER NOT NULL,
    cue_id INTEGER,
    plan_shot_id TEXT,
    storyboard_id INTEGER,
    revision INTEGER NOT NULL,
    content TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'candidate',
    producer TEXT NOT NULL,
    reviewer TEXT,
    review_note TEXT,
    created_at TEXT NOT NULL,
    approved_at TEXT,
    UNIQUE(sound_plan_id, sound_plan_version, cue_id, plan_shot_id, revision)
  )`,
  `CREATE TABLE IF NOT EXISTS plan_pair_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    plan_id INTEGER NOT NULL,
    plan_version INTEGER NOT NULL,
    plan_hash TEXT NOT NULL,
    sound_plan_id INTEGER NOT NULL,
    sound_plan_version INTEGER NOT NULL,
    sound_plan_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    reviewer TEXT,
    review_note TEXT,
    plan_input_hash TEXT,
    sound_input_hash TEXT,
    storyboard_profile_version_id INTEGER,
    sound_profile_version_id INTEGER,
    review_task_id INTEGER,
    review_result_json TEXT,
    evidence_json TEXT,
    created_at TEXT NOT NULL,
    approved_at TEXT,
    UNIQUE(plan_id, plan_version, sound_plan_id, sound_plan_version)
  )`,
  `CREATE TABLE IF NOT EXISTS quality_hint_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    film_id INTEGER,
    export_id INTEGER,
    file_hash TEXT NOT NULL,
    revision INTEGER NOT NULL,
    report_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(episode_id, film_id, export_id, file_hash, revision)
  )`,
  `CREATE TABLE IF NOT EXISTS user_confirmation_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    film_id INTEGER NOT NULL,
    export_id INTEGER,
    file_hash TEXT NOT NULL,
    user_id TEXT NOT NULL,
    interaction_session_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    confirmed_at TEXT NOT NULL,
    UNIQUE(episode_id, film_id, file_hash, user_id, interaction_session_id)
  )`,
  `CREATE TABLE IF NOT EXISTS trusted_interaction_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_hash TEXT NOT NULL UNIQUE,
    nonce_hash TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL,
    interaction_session_id TEXT NOT NULL,
    origin TEXT NOT NULL,
    action TEXT NOT NULL,
    episode_id INTEGER NOT NULL,
    film_id INTEGER NOT NULL,
    export_id INTEGER,
    file_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trusted_interaction_scope
    ON trusted_interaction_tickets(episode_id, film_id, action, expires_at, used_at)`,
  `CREATE TABLE IF NOT EXISTS crew_work_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, work_id INTEGER NOT NULL REFERENCES crew_works(id),
    task_id INTEGER NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
    event_key TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
  )`,
  `CREATE TRIGGER IF NOT EXISTS crew_events_no_update BEFORE UPDATE ON crew_work_events
    BEGIN SELECT RAISE(ABORT, 'crew work events are immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS crew_events_no_delete BEFORE DELETE ON crew_work_events
    BEGIN SELECT RAISE(ABORT, 'crew work events are immutable'); END`,
  `CREATE TABLE IF NOT EXISTS crew_works (
    id INTEGER PRIMARY KEY AUTOINCREMENT, storyboard_id INTEGER NOT NULL,
    episode_id INTEGER NOT NULL, drama_id INTEGER NOT NULL,
    profile_version_id INTEGER NOT NULL REFERENCES crew_profile_versions(id),
    reviewer_profile_version_id INTEGER NOT NULL REFERENCES crew_profile_versions(id),
    input_json TEXT NOT NULL, input_hash TEXT NOT NULL, idempotency_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL, reserved_attempts INTEGER NOT NULL DEFAULT 0,
    active_task_id INTEGER, artifact_json TEXT, review_json TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS crew_profile_trials (
    id INTEGER PRIMARY KEY AUTOINCREMENT, agent_type TEXT NOT NULL,
    draft_revision INTEGER NOT NULL, content_hash TEXT NOT NULL, language TEXT NOT NULL,
    model TEXT NOT NULL, config_id INTEGER NOT NULL, status TEXT NOT NULL,
    result_json TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS crew_profile_drafts (
    agent_type TEXT PRIMARY KEY, revision INTEGER NOT NULL,
    content_json TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS crew_profile_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, agent_type TEXT NOT NULL,
    revision INTEGER NOT NULL, content_json TEXT NOT NULL,
    content_hash TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE(agent_type, revision)
  )`,
  `CREATE TABLE IF NOT EXISTS crew_profile_heads (
    agent_type TEXT PRIMARY KEY, generation INTEGER NOT NULL,
    version_id INTEGER NOT NULL REFERENCES crew_profile_versions(id), updated_at TEXT NOT NULL
  )`,
  `CREATE TRIGGER IF NOT EXISTS crew_versions_no_update BEFORE UPDATE ON crew_profile_versions
    BEGIN SELECT RAISE(ABORT, 'published crew profiles are immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS crew_versions_no_delete BEFORE DELETE ON crew_profile_versions
    BEGIN SELECT RAISE(ABORT, 'published crew profiles are immutable'); END`,
]
