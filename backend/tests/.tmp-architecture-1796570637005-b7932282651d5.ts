
    process.env.SQLITE_PATH = "C:\\Users\\Administrator\\AppData\\Local\\Temp\\huobao-plan-architecture-9BfSHN\\test.sqlite3";
    process.env.HUOBAO_TEST_CLOSE_HOOK = '1';
    const { createHash } = await import('node:crypto');
    const { db, schema } = await import("file:///F:/work/huobao/huobao-drama/backend/src/db/index.ts");
    const { getApprovedDirectorPlan, getLatestDirectorPlan } = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan.ts");
    const { episodeWorkflowState } = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/episode-workflow-state.ts");
    const ts = new Date().toISOString();
    const content = '石桥夜话，雨夜。';
    const hash = createHash('sha256').update(content).digest('hex');
    const drama = db.insert(schema.dramas).values({ title: '测试', createdAt: ts, updatedAt: ts }).returning().get();
    const episode = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '第一集', content, createdAt: ts, updatedAt: ts }).returning().get();
    const makePlan = (version, status) => {
      const document = {
        schemaVersion: 1,
        kind: 'director',
        stage: 'preproduction',
        source: { kind: 'raw_content', hash, snapshot: content, episodeId: episode.id, dramaId: drama.id },
        context: { skills: { hash: 'skill' }, knowledge: { version: 'knowledge' } },
        plan: { episodeIntent: '测试', scenes: [], keyShots: [] },
        gates: { issues: [], gate: { passed: true, errorCount: 0, warningCount: 0 } },
      };
      return db.insert(schema.storyboardV2Plans).values({
        episodeId: episode.id, dramaId: drama.id, planKind: 'director', stage: 'preproduction',
        sourceKind: 'raw_content', sourceHash: hash, planHash: 'hash-' + version, schemaVersion: 1,
        version, status, planJson: JSON.stringify(document), createdAt: ts, updatedAt: ts,
      }).returning().get();
    };
    const approved = makePlan(1, 'approved');
    const draft = makePlan(2, 'draft');
    const baseline = getApprovedDirectorPlan(episode.id, 'preproduction');
    const latest = getLatestDirectorPlan(episode.id, 'preproduction');
    const workflow = await episodeWorkflowState(episode.id);
    const rewrite = workflow.nodes.script.actions.find(action => action.id === 'script.rewrite');
    console.log(JSON.stringify({
      approvedId: approved.id, draftId: draft.id, baselineId: baseline?.id ?? null, latestId: latest?.id ?? null,
      d0State: workflow.nodes.d0.state, rewriteEnabled: rewrite?.enabled ?? false,
    }));
    globalThis.__huobaoCloseDb?.();
  