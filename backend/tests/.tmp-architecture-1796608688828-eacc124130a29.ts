
    process.env.SQLITE_PATH = "C:\\Users\\Administrator\\AppData\\Local\\Temp\\huobao-plan-patch-AytMS0\\test.sqlite3";
    process.env.HUOBAO_TEST_CLOSE_HOOK = '1';
    const { createHash } = await import('node:crypto');
    const { db, schema } = await import("file:///F:/work/huobao/huobao-drama/backend/src/db/index.ts");
    const { applyDirectorPlanPatch } = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan.ts");
    const ts = new Date().toISOString();
    const content = '石桥夜话，雨夜。';
    const hash = createHash('sha256').update(content).digest('hex');
    const drama = db.insert(schema.dramas).values({ title: '测试', createdAt: ts, updatedAt: ts }).returning().get();
    const episode = db.insert(schema.episodes).values({ dramaId: drama.id, episodeNumber: 1, title: '第一集', content, createdAt: ts, updatedAt: ts }).returning().get();
    const document = {
      schemaVersion: 1,
      kind: 'director',
      stage: 'preproduction',
      source: { kind: 'raw_content', hash, snapshot: content, episodeId: episode.id, dramaId: drama.id },
      context: { skills: { hash: 'skill' }, knowledge: { version: 'knowledge' } },
      plan: { episodeIntent: '测试', scenes: [], keyShots: [], actionChains: [{ chainId: 'AC-1' }] },
      gates: { issues: [], gate: { passed: true, errorCount: 0, warningCount: 0 } },
    };
    const row = db.insert(schema.storyboardV2Plans).values({
      episodeId: episode.id, dramaId: drama.id, planKind: 'director', stage: 'preproduction',
      sourceKind: 'raw_content', sourceHash: hash, planHash: 'hash-patch-1', schemaVersion: 1,
      version: 1, status: 'draft', planJson: JSON.stringify(document), createdAt: ts, updatedAt: ts,
    }).returning().get();
    const next = applyDirectorPlanPatch(row.id, {
      baseHash: 'hash-patch-1',
      operations: [{ op: 'set', path: '/actionChains/0/actionId', value: 'AC-1' }],
      scope: { allowPaths: ['/actionChains'] },
      createdBy: 'test',
      reason: '补 actionId',
    });
    const appended = applyDirectorPlanPatch(next.id, {
      baseHash: next.plan_hash,
      operations: [{ op: 'set', path: '/actionChains/-', value: { chainId: 'AC-2' } }],
      scope: { allowPaths: ['/actionChains'] },
      createdBy: 'test',
      reason: '追加动作链',
    });
    console.log(JSON.stringify({
      actionId: appended.document.plan.actionChains[0].actionId,
      actionChains: appended.document.plan.actionChains.length,
      version: appended.version,
    }));
    globalThis.__huobaoCloseDb?.();
  