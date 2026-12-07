// SPDX-License-Identifier: AGPL-3.0-or-later
// Native snapshot of legacy SQLite schema and additive v1.1/v1.2 migrations.
export const schema = String.raw`
        CREATE TABLE IF NOT EXISTS users (
            user_id     TEXT PRIMARY KEY,
            nickname    TEXT NOT NULL UNIQUE,
            created_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS worlds (
            world_id       TEXT PRIMARY KEY,
            user_id        TEXT NOT NULL REFERENCES users(user_id),
            name           TEXT NOT NULL,
            description    TEXT NOT NULL DEFAULT '',
            world_history  TEXT NOT NULL DEFAULT '',
            rules          TEXT NOT NULL DEFAULT '[]',
            initial_event  TEXT NOT NULL DEFAULT '{}',
            -- 故事线/章节纲领/文风/阵营/时间线/世界知识问答（v1.4，JSON）
            meta           TEXT NOT NULL DEFAULT '{}',
            is_preset      INTEGER NOT NULL DEFAULT 0,
            is_deleted     INTEGER NOT NULL DEFAULT 0,
            created_at     INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_worlds_user ON worlds(user_id);
        CREATE INDEX IF NOT EXISTS idx_worlds_preset ON worlds(is_preset);
        CREATE INDEX IF NOT EXISTS idx_worlds_not_deleted ON worlds(is_deleted);

        CREATE TABLE IF NOT EXISTS world_characters (
            character_id     TEXT PRIMARY KEY,
            world_id         TEXT NOT NULL REFERENCES worlds(world_id),
            name             TEXT NOT NULL,
            identity         TEXT NOT NULL DEFAULT '',
            personality      TEXT NOT NULL DEFAULT '',
            speech_style     TEXT NOT NULL DEFAULT '',
            goal             TEXT NOT NULL DEFAULT '',
            attitudes        TEXT NOT NULL DEFAULT '{}',
            backstory        TEXT NOT NULL DEFAULT '',
            initial_location TEXT NOT NULL DEFAULT '',
            initial_state    TEXT NOT NULL DEFAULT '',
            accent_color     TEXT NOT NULL DEFAULT '',
            sort_order       INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_world_chars_world ON world_characters(world_id);

        CREATE TABLE IF NOT EXISTS world_evolutions (
            evolution_id       TEXT PRIMARY KEY,
            user_id            TEXT NOT NULL REFERENCES users(user_id),
            world_id           TEXT NOT NULL REFERENCES worlds(world_id),
            status             TEXT NOT NULL DEFAULT 'idle',
            current_round      INTEGER NOT NULL DEFAULT 0,
            max_rounds         INTEGER NOT NULL DEFAULT 20,
            global_notify_count INTEGER DEFAULT 0,
            current_scene_id   TEXT NOT NULL DEFAULT '',
            director_context   TEXT NOT NULL DEFAULT '[]',
            character_contexts TEXT NOT NULL DEFAULT '{}',
            timeline           TEXT NOT NULL DEFAULT '[]',
            relationships      TEXT NOT NULL DEFAULT '{}',
            is_deleted         INTEGER NOT NULL DEFAULT 0,
            created_at         INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_evolutions_world ON world_evolutions(world_id);
        CREATE INDEX IF NOT EXISTS idx_evolutions_user ON world_evolutions(user_id);

        CREATE TABLE IF NOT EXISTS novels (
            novel_id        TEXT PRIMARY KEY,
            user_id         TEXT NOT NULL REFERENCES users(user_id),
            world_id        TEXT NOT NULL REFERENCES worlds(world_id),
            evolution_id    TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
            title           TEXT NOT NULL,
            content         TEXT NOT NULL,
            world_snapshot  TEXT NOT NULL,
            is_deleted      INTEGER NOT NULL DEFAULT 0,
            created_at      INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_novels_user ON novels(user_id);

        CREATE TABLE IF NOT EXISTS novel_tasks (
            task_id       TEXT PRIMARY KEY,
            novel_id      TEXT NOT NULL REFERENCES novels(novel_id),
            evolution_id  TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
            status        TEXT NOT NULL DEFAULT 'processing',
            result        TEXT,
            error         TEXT,
            created_at    INTEGER NOT NULL,
            completed_at  INTEGER
        );

        CREATE TABLE IF NOT EXISTS novel_characters (
            character_id        TEXT PRIMARY KEY,
            novel_id            TEXT NOT NULL REFERENCES novels(novel_id),
            user_id             TEXT NOT NULL REFERENCES users(user_id),
            source_character_id TEXT NOT NULL REFERENCES world_characters(character_id),
            character_snapshot  TEXT NOT NULL,
            story_context       TEXT NOT NULL DEFAULT '',
            accent_color        TEXT NOT NULL DEFAULT '',
            is_deleted          INTEGER NOT NULL DEFAULT 0,
            created_at          INTEGER NOT NULL,
            UNIQUE (novel_id, source_character_id)
        );
        CREATE INDEX IF NOT EXISTS idx_novel_chars_novel ON novel_characters(novel_id);

        CREATE TABLE IF NOT EXISTS character_chats (
            chat_id       TEXT PRIMARY KEY,
            user_id       TEXT NOT NULL REFERENCES users(user_id),
            novel_id      TEXT NOT NULL REFERENCES novels(novel_id),
            character_id  TEXT NOT NULL REFERENCES novel_characters(character_id),
            messages      TEXT NOT NULL DEFAULT '[]',
            is_deleted    INTEGER NOT NULL DEFAULT 0,
            created_at    INTEGER NOT NULL,
            modified_at   INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chats_user_char ON character_chats(user_id, character_id);

        CREATE TABLE IF NOT EXISTS memories (
            memory_id        TEXT PRIMARY KEY,
            user_id          TEXT NOT NULL REFERENCES users(user_id),
            novel_id         TEXT NOT NULL REFERENCES novels(novel_id),
            character_id     TEXT NOT NULL REFERENCES novel_characters(character_id),
            memory_type      TEXT NOT NULL CHECK(memory_type IN ('user_fact', 'event')),
            content          TEXT NOT NULL,
            keywords         TEXT,
            created_at       INTEGER NOT NULL,
            updated_at       INTEGER NOT NULL,
            expires_at       INTEGER,
            last_recalled_at INTEGER,
            recall_count     INTEGER DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_memories_novel ON memories(novel_id);
        CREATE INDEX IF NOT EXISTS idx_memories_user_novel ON memories(user_id, novel_id);

        CREATE TABLE IF NOT EXISTS memory_bm25 (
            memory_id       TEXT NOT NULL REFERENCES memories(memory_id) ON DELETE CASCADE,
            token           TEXT NOT NULL,
            term_frequency  INTEGER NOT NULL,
            PRIMARY KEY (memory_id, token)
        );

        CREATE TABLE IF NOT EXISTS care_settings (
            user_id       TEXT NOT NULL REFERENCES users(user_id),
            novel_id      TEXT NOT NULL REFERENCES novels(novel_id),
            character_id  TEXT NOT NULL REFERENCES novel_characters(character_id),
            level         INTEGER DEFAULT 80,
            PRIMARY KEY (user_id, novel_id, character_id)
        );

        -- 立绘/全身像：draft 行是出站的门票（详设 §10.3，migrate_v1_3 同构）
        CREATE TABLE IF NOT EXISTS image_assets (
            asset_id      TEXT PRIMARY KEY,
            evolution_id  TEXT NOT NULL,
            world_id      TEXT NOT NULL DEFAULT '',
            character     TEXT NOT NULL DEFAULT '',
            kind          TEXT NOT NULL DEFAULT 'portrait',
            prompt        TEXT NOT NULL DEFAULT '',
            size          TEXT NOT NULL DEFAULT '1024x1024',
            model         TEXT NOT NULL DEFAULT '',
            status        TEXT NOT NULL DEFAULT 'draft',
            url           TEXT NOT NULL DEFAULT '',
            file_path     TEXT NOT NULL DEFAULT '',
            bytes         INTEGER NOT NULL DEFAULT 0,
            usage         TEXT NOT NULL DEFAULT '{}',
            error         TEXT NOT NULL DEFAULT '',
            style_hint    TEXT NOT NULL DEFAULT '',
            created_at    INTEGER NOT NULL,
            updated_at    INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_image_assets_evo
            ON image_assets(evolution_id, character, kind, created_at);

        -- 设置中心：scope=global 时 target_id 为空串；scope=world/novel 时为目标 id。
        -- 一列 JSON 而不是一张大表：设置项由前端按 key 增删，迁移成本最低。
        CREATE TABLE IF NOT EXISTS app_settings (
            scope      TEXT NOT NULL,
            target_id  TEXT NOT NULL DEFAULT '',
            key        TEXT NOT NULL,
            value      TEXT NOT NULL DEFAULT '{}',
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (scope, target_id, key)
        );

        CREATE TABLE IF NOT EXISTS llm_call_ledger (
            request_id TEXT PRIMARY KEY,
            evolution_id TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
            chapter INTEGER NOT NULL,
            role TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_llm_call_ledger_scope
            ON llm_call_ledger(evolution_id, chapter);

        CREATE TABLE IF NOT EXISTS llm_budget_extensions (
            id TEXT PRIMARY KEY,
            evolution_id TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
            chapter INTEGER NOT NULL,
            additional_calls INTEGER NOT NULL CHECK(additional_calls > 0),
            user_id TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        -- Pending chapter replay survives process restarts and is scoped for world reset.
        CREATE TABLE IF NOT EXISTS chapter_replays (
            evolution_id TEXT PRIMARY KEY REFERENCES world_evolutions(evolution_id) ON DELETE CASCADE,
            chapter INTEGER NOT NULL,
            restore_scene_id TEXT NOT NULL DEFAULT '',
            restore_chapter INTEGER NOT NULL DEFAULT 0,
            chief_guidance TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS chapter_causal_plans (
            plan_id TEXT PRIMARY KEY,
            evolution_id TEXT NOT NULL REFERENCES world_evolutions(evolution_id) ON DELETE CASCADE,
            chapter INTEGER NOT NULL,
            source_hash TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_causal_plans_version ON chapter_causal_plans(evolution_id,chapter,created_at);

        CREATE TABLE IF NOT EXISTS evolution_state_snapshots (
            snapshot_id TEXT PRIMARY KEY,
            evolution_id TEXT NOT NULL REFERENCES world_evolutions(evolution_id) ON DELETE CASCADE,
            chapter INTEGER NOT NULL,
            scene_id TEXT NOT NULL,
            content TEXT NOT NULL,
            source_event_ids TEXT NOT NULL DEFAULT '[]',
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_actual_state_evo ON evolution_state_snapshots(evolution_id,created_at);

        -- 章节级成文：一场只演，不写；本章全部场次 done 后写一次整章。
        CREATE TABLE IF NOT EXISTS chapter_reviews (
            review_id     TEXT PRIMARY KEY,
            evolution_id  TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
            chapter       INTEGER NOT NULL,
            round         INTEGER NOT NULL DEFAULT 0,
            attempt       INTEGER NOT NULL DEFAULT 1,
            scene_ids     TEXT NOT NULL DEFAULT '[]',
            text          TEXT NOT NULL DEFAULT '',
            chars         INTEGER NOT NULL DEFAULT 0,
            turns         INTEGER NOT NULL DEFAULT 0,
            verdict       TEXT NOT NULL DEFAULT '{}',
            decision      TEXT NOT NULL DEFAULT 'pending',
            notes         TEXT NOT NULL DEFAULT '',
            created_at    INTEGER NOT NULL,
            decided_at    INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_chapter_reviews_evo
            ON chapter_reviews(evolution_id, chapter, created_at);
    

-- 局面卡：一场戏一份
CREATE TABLE IF NOT EXISTS scene_specs (
    scene_id        TEXT PRIMARY KEY,
    evolution_id    TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
    chapter         INTEGER NOT NULL DEFAULT 1,
    seq             INTEGER NOT NULL DEFAULT 1,
    time_label      TEXT NOT NULL DEFAULT '',
    place           TEXT NOT NULL DEFAULT '',
    pov             TEXT NOT NULL DEFAULT '',
    present         TEXT NOT NULL DEFAULT '[]',
    wants           TEXT NOT NULL DEFAULT '{}',
    fears           TEXT NOT NULL DEFAULT '{}',
    wont_give       TEXT NOT NULL DEFAULT '{}',
    facts_locked    TEXT NOT NULL DEFAULT '[]',
    must_happen     TEXT NOT NULL DEFAULT '[]',
    forbidden       TEXT NOT NULL DEFAULT '[]',
    anchors         TEXT NOT NULL DEFAULT '[]',
    tension_curve   TEXT NOT NULL DEFAULT '[]',
    review_gate     TEXT NOT NULL DEFAULT 'scene_end',
    opening_state   TEXT NOT NULL DEFAULT '',
    exit_condition  TEXT NOT NULL DEFAULT '',
    source_card     TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'pending',
    created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scene_specs_evo ON scene_specs(evolution_id, chapter, seq);

-- 场景检查点
CREATE TABLE IF NOT EXISTS scene_checkpoints (
    checkpoint_id        TEXT PRIMARY KEY,
    evolution_id         TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
    scene_id             TEXT NOT NULL REFERENCES scene_specs(scene_id),
    round                INTEGER NOT NULL,
    turn                 INTEGER NOT NULL DEFAULT 0,
    kind                 TEXT NOT NULL DEFAULT 'full',
    timeline_len         INTEGER NOT NULL,
    relationships        TEXT NOT NULL DEFAULT '{}',
    character_contexts   TEXT NOT NULL DEFAULT '{}',
    memory_watermark     INTEGER NOT NULL,
    created_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkpoints_evo ON scene_checkpoints(evolution_id, round);

-- 第一人称演剧记忆
CREATE TABLE IF NOT EXISTS story_memories (
    seq           INTEGER PRIMARY KEY AUTOINCREMENT,
    memory_id     TEXT NOT NULL UNIQUE,
    evolution_id  TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
    character     TEXT NOT NULL,
    chapter       INTEGER NOT NULL DEFAULT 1,
    scene_id      TEXT,
    turn          INTEGER NOT NULL DEFAULT 0,
    kind          TEXT NOT NULL DEFAULT 'event',
    content       TEXT NOT NULL,
    source        TEXT NOT NULL DEFAULT 'witnessed',
    certainty     TEXT NOT NULL DEFAULT 'certain',
    emotion       TEXT,
    weight        REAL NOT NULL DEFAULT 0.5,
    tags          TEXT NOT NULL DEFAULT '[]',
    visible_to    TEXT NOT NULL DEFAULT '[]',
    created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_story_mem_owner ON story_memories(evolution_id, character, chapter);
CREATE INDEX IF NOT EXISTS idx_story_mem_scene ON story_memories(evolution_id, scene_id);

CREATE TABLE IF NOT EXISTS story_memory_bm25 (
    memory_id      TEXT NOT NULL REFERENCES story_memories(memory_id) ON DELETE CASCADE,
    token          TEXT NOT NULL,
    term_frequency INTEGER NOT NULL,
    PRIMARY KEY (memory_id, token)
);

-- 工作记忆
CREATE TABLE IF NOT EXISTS work_memories (
    id          TEXT PRIMARY KEY,
    evolution_id TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
    role        TEXT NOT NULL,
    kind        TEXT NOT NULL,
    scope       TEXT NOT NULL DEFAULT 'global',
    subject     TEXT NOT NULL DEFAULT '',
    content     TEXT NOT NULL,
    authority   TEXT NOT NULL DEFAULT 'system',
    created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_mem ON work_memories(evolution_id, role, kind);

-- 否决史
CREATE TABLE IF NOT EXISTS rejections (
    id          TEXT PRIMARY KEY,
    scope       TEXT NOT NULL DEFAULT 'global',
    quote       TEXT NOT NULL,
    reason      TEXT NOT NULL,
    action      TEXT NOT NULL DEFAULT '',
    rule_id     TEXT,
    authority   TEXT NOT NULL DEFAULT 'user',
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rejections_status ON rejections(status);

-- 干预补投队列
CREATE TABLE IF NOT EXISTS pending_injections (
    id           TEXT PRIMARY KEY,
    evolution_id TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
    round        INTEGER NOT NULL,
    event_text   TEXT NOT NULL,
    state        TEXT NOT NULL DEFAULT 'pending',
    attempts     INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    injected_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_pending_inj ON pending_injections(evolution_id, state);

-- 媒体任务
CREATE TABLE IF NOT EXISTS media_jobs (
    job_id       TEXT PRIMARY KEY,
    evolution_id TEXT NOT NULL,
    kind         TEXT NOT NULL,
    ref_id       TEXT NOT NULL,
    prompt       TEXT NOT NULL DEFAULT '',
    params       TEXT NOT NULL DEFAULT '{}',
    status       TEXT NOT NULL DEFAULT 'draft',
    url          TEXT,
    error        TEXT,
    cost_hint    TEXT,
    created_at   INTEGER NOT NULL,
    finished_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_media_jobs ON media_jobs(evolution_id, status);

-- 幂等键
CREATE TABLE IF NOT EXISTS idempotency_keys (
    key         TEXT PRIMARY KEY,
    result      TEXT,
    created_at  INTEGER NOT NULL
);


-- 成文审阅：一次 compose 一份；打回/通过只改 decision，不覆盖历史
CREATE TABLE IF NOT EXISTS scene_reviews (
    review_id     TEXT PRIMARY KEY,
    evolution_id  TEXT NOT NULL REFERENCES world_evolutions(evolution_id),
    scene_id      TEXT NOT NULL REFERENCES scene_specs(scene_id),
    round         INTEGER NOT NULL DEFAULT 0,
    attempt       INTEGER NOT NULL DEFAULT 1,   -- 同一场景第几次成文（重演后 +1）
    text          TEXT NOT NULL DEFAULT '',
    chars         INTEGER NOT NULL DEFAULT 0,
    turns         INTEGER NOT NULL DEFAULT 0,
    verdict       TEXT NOT NULL DEFAULT '{}',   -- JSON: {pass, first_fail, facts, rejections, reader}
    decision      TEXT NOT NULL DEFAULT 'pending',  -- pending|pass|reject
    notes         TEXT NOT NULL DEFAULT '',     -- 用户打回意见（decision=reject 时）
    created_at    INTEGER NOT NULL,
    decided_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_scene_reviews_evo
    ON scene_reviews(evolution_id, scene_id, created_at);
`
export const columns = [
  ['world_characters', 'voice_id', "TEXT DEFAULT ''"],
  ['world_characters', 'voice_speed', 'REAL DEFAULT 1.0'],
  ['world_characters', 'voice_note', "TEXT DEFAULT ''"],
  ['world_characters', 'visual_seed', "TEXT DEFAULT ''"],
  ['world_characters', 'portrait_url', "TEXT DEFAULT ''"],
  ['world_characters', 'fullbody_url', "TEXT DEFAULT ''"],
  ['world_evolutions', 'current_scene_id', "TEXT DEFAULT ''"],
  ['world_evolutions', 'pause_reason', "TEXT DEFAULT ''"],
  ['memories', 'source', "TEXT DEFAULT 'witnessed'"],
  ['memories', 'certainty', "TEXT DEFAULT 'certain'"],
  ['memories', 'scene_id', "TEXT DEFAULT ''"],
  ['memories', 'chapter', 'INTEGER DEFAULT 0'],
  ['memories', 'visible_to', "TEXT DEFAULT '[]'"],
  ['memories', 'importance', 'REAL DEFAULT 0.5'],
  ['scene_specs', 'source_card', "TEXT NOT NULL DEFAULT ''"],
  ['world_evolutions', 'global_notify_count', 'INTEGER DEFAULT 0'],
  ['worlds', 'meta', "TEXT NOT NULL DEFAULT '{}'"],
  ['scene_specs', 'act_state', "TEXT NOT NULL DEFAULT '{}'"],
  ['scene_specs', 'turn_count', 'INTEGER NOT NULL DEFAULT 0'],
  ['chapter_reviews', 'novel_id', 'TEXT'],
  ['chapter_reviews', 'task_id', 'TEXT'],
  ['chapter_reviews', 'source_hash', 'TEXT'],
  ['chapter_reviews', 'editorial_text', "TEXT NOT NULL DEFAULT ''"],
  ['chapter_reviews', 'editorial_issues', "TEXT NOT NULL DEFAULT '[]'"],
  ['chapter_reviews', 'editorial_status', "TEXT NOT NULL DEFAULT 'legacy_unreviewed'"],
  ['chapter_reviews', 'adopted_version', "TEXT NOT NULL DEFAULT ''"],
  ['chapter_reviews', 'adopted_text', "TEXT NOT NULL DEFAULT ''"],
]
