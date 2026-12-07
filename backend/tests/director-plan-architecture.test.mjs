/**
 * 架构级回归：导演方案 approved baseline / draft 分离，引用对齐不靠放宽门禁。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

function runTs(script) {
  const tmp = path.join(here, `.tmp-architecture-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 60000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const referencesUrl = moduleUrl('src/services/director-source-references.ts')

test('引号被吞掉的引用被映射回源文逐字片段', () => {
  const output = runTs(`
    import { alignDirectorSourceReferences, sourceReferenceValid, sourceReferenceCorrectionAllowed } from ${JSON.stringify(referencesUrl)};
    const source = '“你来了。”她声音很轻，灯灭了。';
    const plan = { scenes: [{ sourceRefs: [{ text: '你来了。她声音很轻' }] }] };
    const aligned = alignDirectorSourceReferences(plan, source);
    const ref = aligned.scenes[0].sourceRefs[0];
    console.log(JSON.stringify({
      ref,
      valid: sourceReferenceValid(ref, source),
      allowed: sourceReferenceCorrectionAllowed([], [ref], [source]),
    }));
  `).trim()
  const result = JSON.parse(output)
  assert.equal(result.valid, true)
  assert.equal(result.allowed, true)
  assert.equal(result.ref.start, 1)
  assert.equal(result.ref.end, 11)
  assert.equal(result.ref.text, '你来了。”她声音很轻')
})

test('字符串形态引用被归一化，已有有效引用保持不变', () => {
  const output = runTs(`
    import { alignDirectorSourceReferences, sourceReferenceValid } from ${JSON.stringify(referencesUrl)};
    const source = '灯灭了。门开了。';
    const validRef = { text: '灯灭了。', start: 0, end: 4 };
    const plan = { scenes: [{ sourceRefs: ['门开了。', validRef] }] };
    const aligned = alignDirectorSourceReferences(plan, source);
    const refs = aligned.scenes[0].sourceRefs;
    console.log(JSON.stringify({ refs, valid: refs.map(ref => sourceReferenceValid(ref, source)) }));
  `).trim()
  const result = JSON.parse(output)
  assert.equal(typeof result.refs[0], 'object')
  assert.equal(result.refs[0].text, '门开了。')
  assert.deepEqual(result.refs[1], { text: '灯灭了。', start: 0, end: 4 })
  assert.deepEqual(result.valid, [true, true])
})

test('新草稿不会让已批准基线失效', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-plan-architecture-'))
  const dbPath = path.join(tmpDir, 'test.sqlite3')
  const script = `
    process.env.SQLITE_PATH = ${JSON.stringify(dbPath)};
    process.env.HUOBAO_TEST_CLOSE_HOOK = '1';
    const { createHash } = await import('node:crypto');
    const { db, schema } = await import(${JSON.stringify(moduleUrl('src/db/index.ts'))});
    const { getApprovedDirectorPlan, getLatestDirectorPlan } = await import(${JSON.stringify(moduleUrl('src/services/director-plan.ts'))});
    const { episodeWorkflowState } = await import(${JSON.stringify(moduleUrl('src/services/episode-workflow-state.ts'))});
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
  `
  try {
    const output = runTs(script).trim()
    const result = JSON.parse(output)
    assert.equal(result.baselineId, result.approvedId)
    assert.equal(result.latestId, result.draftId)
    assert.equal(result.d0State, 'current')
    assert.equal(result.rewriteEnabled, true)
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* 平台文件锁可忽略 */ }
  }
})

test('补丁 set 可以新增缺失对象字段', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-plan-patch-'))
  const dbPath = path.join(tmpDir, 'test.sqlite3')
  const script = `
    process.env.SQLITE_PATH = ${JSON.stringify(dbPath)};
    process.env.HUOBAO_TEST_CLOSE_HOOK = '1';
    const { createHash } = await import('node:crypto');
    const { db, schema } = await import(${JSON.stringify(moduleUrl('src/db/index.ts'))});
    const { applyDirectorPlanPatch } = await import(${JSON.stringify(moduleUrl('src/services/director-plan.ts'))});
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
  `
  try {
    const result = JSON.parse(runTs(script).trim())
    assert.equal(result.actionId, 'AC-1')
    assert.equal(result.actionChains, 2)
    assert.equal(result.version, 3)
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* 平台文件锁可忽略 */ }
  }
})

test('D1 连续状态差异自动并入已有剧本事件变化', () => {
  const output = runTs(`
    import { autofixDirectorPlan } from ${JSON.stringify(moduleUrl('src/services/director-plan-autofix.ts'))};
    const d0 = {
      scenes: [{ sceneKey: 'S1-bridge', beatIds: ['B1'], sourceRefs: [{ text: '灯灭了。' }] }],
      keyShots: [{ directorShotId: 'D0S1-01', sceneKey: 'S1-bridge', beatIds: ['B1'], sourceRefs: [{ text: '灯灭了。' }] }],
    };
    const plan = {
      scenes: [{ sceneKey: 'S1-bridge', beatIds: ['B1'], sourceRefs: [{ text: '灯灭了。' }] }],
      keyShots: [
        { directorShotId: 'D1S1-01', sceneKey: 'S1-bridge', beatIds: ['B1'], sourceD0ShotId: 'D0S1-01', sourceRefs: [{ text: '灯灭了。' }] },
        { directorShotId: 'D1S1-02', sceneKey: 'S1-bridge', beatIds: ['B1'], sourceD0ShotId: 'D0S1-01', sourceRefs: [{ text: '灯灭了。' }] },
      ],
      continuityStates: [
        { directorShotId: 'D1S1-01', entry: { pose: '站' }, exit: { pose: '站', screenPosition: '左' }, changes: [] },
        { directorShotId: 'D1S1-02', entry: { pose: '坐', screenPosition: '右' }, exit: { pose: '坐' }, changes: [] },
      ],
    };
    const fixed = autofixDirectorPlan('production', plan, { d0Plan: d0 });
    console.log(JSON.stringify(fixed.continuityStates[1].changes));
  `).trim()
  const changes = JSON.parse(output)
  assert.ok(changes.length > 0)
  const fields = changes[0].changedFields
  assert.ok(fields.includes('pose'))
  assert.ok(fields.includes('screenPosition'))
  assert.ok(changes[0].eventRef)
  assert.ok(changes[0].sourceRefs.length > 0)
})

test('D1 动作覆盖映射会被无损归一化为覆盖项数组', () => {
  const output = runTs(`
    import { normalizeDirectorActionChains } from ${JSON.stringify(moduleUrl('src/services/director-plan-action-chains.ts'))};
    const chains = normalizeDirectorActionChains([{
      actionId: 'AC-S02-letter-handover',
      kind: 'other',
      sceneKey: 'S2-boat-under-bridge',
      coverage: {
        main: 'D1S2-02 中近景承载取信全过程',
        geography: 'D1S2-01 已建立上下分层与桥栏地标',
        reaction: 'D1S2-02 尾部林砚接信迟疑半拍',
        insert: 'D1S2-02 内手部交接插入',
        vfxSlowMotion: '不使用慢镜',
        safetyBoundary: '不跨越桥栏',
      },
    }]);
    console.log(JSON.stringify(chains[0].coverage));
  `).trim()
  const coverage = JSON.parse(output)
  const types = coverage.map(item => item.type)
  for (const type of ['main', 'geography', 'reaction', 'insert', 'slow_motion']) {
    assert.ok(types.includes(type), `应识别覆盖类型 ${type}`)
  }
  assert.equal(coverage.find(item => item.type === 'main').shotRef, 'D1S2-02')
  assert.ok(coverage.find(item => item.type === 'main').purpose.includes('取信'))
  assert.ok(!types.includes('safetyboundary'), '安全边界不是覆盖类型')
})

test('逐镜专业需求会归一化岗位模型字段别名', () => {
  const output = runTs(`
    import { normalizeShotNeedsPayload } from ${JSON.stringify(moduleUrl('src/services/crew-specialist-automation.ts'))};
    console.log(JSON.stringify(normalizeShotNeedsPayload({
      requirements: [
        { shotId: 'S1-01', role: '武指', applicable: true, reason: '桥栏边取信动作需武指' },
        { shotId: 'S1-02', role: '特效', applicable: false, reason: '不适用' },
      ],
    })));
  `).trim()
  const rows = JSON.parse(output).requirements
  assert.equal(rows[0].planShotId, 'S1-01')
  assert.equal(rows[0].role, 'action')
  assert.equal(rows[0].requirement, '桥栏边取信动作需武指')
  assert.equal(rows[0].applicable, true)
  assert.equal(rows[1].planShotId, 'S1-02')
  assert.equal(rows[1].role, 'effects')
  assert.equal(rows[1].applicable, false)
})

test('逐镜专业需求按段落级批准结果收敛', () => {
  const output = runTs(`
    import { clampShotNeedsToApprovedCandidates } from ${JSON.stringify(moduleUrl('src/services/crew-specialist-automation.ts'))};
    const view = {
      document: { layers: { shotPlan: { shots: [
        { shotId: 'S1-01', sceneLabel: 'S01' },
        { shotId: 'S1-02', sceneLabel: 'S02' },
      ] } } },
    };
    const approved = [{ segmentId: 'S01', role: 'action', candidateId: 11 }];
    const rows = clampShotNeedsToApprovedCandidates([
      { planShotId: 'S1-01', role: 'action', applicable: true, requirement: '桥栏边取信' },
      { planShotId: 'S1-02', role: 'action', applicable: true, requirement: '登船动作' },
    ], view, approved);
    console.log(JSON.stringify(rows));
  `).trim()
  const rows = JSON.parse(output)
  assert.equal(rows[0].applicable, true)
  assert.equal(rows[0].requirement, '桥栏边取信')
  assert.equal(rows[1].applicable, false)
  assert.match(rows[1].requirement, /段落方案未批准本岗适用/)
})

test('跨场景声音线索按场景边界拆分，单镜不重复归属单元', () => {
  const output = runTs(`
    import { normalizeSceneSoundUnits } from ${JSON.stringify(moduleUrl('src/services/storyboard-sound-design.ts'))};
    const shots = [
      { storyboardNumber: 1, sceneId: 81, location: 'S01', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 2, sceneId: 81, location: 'S01', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 3, sceneId: 81, location: 'S01', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 4, sceneId: 82, location: 'S02', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 5, sceneId: 82, location: 'S02', time: null, atmosphere: null, description: '' },
    ];
    const cues = [
      { kind: 'ambience', unit_key: 'SU01', delivery: 'post', from_shot_number: 1, to_shot_number: 3, description: '桥上' },
      { kind: 'bgm', unit_key: 'SU02', delivery: 'post', from_shot_number: 3, to_shot_number: 4, description: '桥接' },
      { kind: 'ambience', unit_key: 'SU03', delivery: 'post', from_shot_number: 4, to_shot_number: 5, description: '船下' },
    ];
    normalizeSceneSoundUnits(shots, cues);
    console.log(JSON.stringify(cues));
  `).trim()
  const cues = JSON.parse(output)
  const shotUnits = (number) => [...new Set(cues
    .filter(cue => cue.from_shot_number <= number && cue.to_shot_number >= number)
    .map(cue => cue.unit_key))]
  assert.deepEqual(shotUnits(3), ['SU01'])
  assert.deepEqual(shotUnits(4), ['SU03'])
  assert.equal(cues.filter(cue => cue.kind === 'bgm').length, 2)
})

test('同类独占声音线索重叠时合并区间', () => {
  const output = runTs(`
    import { collapseExclusiveCueOverlaps } from ${JSON.stringify(moduleUrl('src/services/sound-plan-contract.ts'))};
    const cues = [
      { kind: 'ambience', unit_key: 'SU03', delivery: 'post', from_shot_number: 4, to_shot_number: 7, description: '桥下', from_plan_shot_id: 'S02-01', to_plan_shot_id: 'S02-04' },
      { kind: 'ambience', unit_key: 'SU03', delivery: 'post', from_shot_number: 6, to_shot_number: 9, description: '船行', from_plan_shot_id: 'S02-03', to_plan_shot_id: 'S02-06' },
    ];
    collapseExclusiveCueOverlaps(cues);
    console.log(JSON.stringify(cues));
  `).trim()
  const cues = JSON.parse(output)
  assert.equal(cues.length, 1)
  assert.equal(cues[0].from_shot_number, 4)
  assert.equal(cues[0].to_shot_number, 9)
  assert.match(cues[0].description, /桥下/)
  assert.match(cues[0].description, /船行/)
})

test('模型 JSON 输出带尾部说明时仍能提取首个完整对象', () => {
  const output = runTs(`
    import { extractJson } from ${JSON.stringify(moduleUrl('src/services/text-call.ts'))};
    console.log(JSON.stringify(extractJson('{"requirements":[{"a":1}]} 说明文字 } 尾巴')));
  `).trim()
  assert.deepEqual(JSON.parse(output), { requirements: [{ a: 1 }] })
})

test('段落专业需求会补齐缺失的岗位对象', () => {
  const output = runTs(`
    import { normalizeSegmentNeedsPayload } from ${JSON.stringify(moduleUrl('src/services/crew-specialist-automation.ts'))};
    console.log(JSON.stringify(normalizeSegmentNeedsPayload({
      segments: [
        { segmentId: 'S01', action: { applicable: true, requirement: '桥头取信' } },
        { segmentId: 'S02', effects: '不适用' },
      ],
    })));
  `).trim()
  const rows = JSON.parse(output).segments
  assert.deepEqual(rows[0].effects, { applicable: false, requirement: '不适用' })
  assert.deepEqual(rows[1].action, { applicable: false, requirement: '不适用' })
  assert.equal(rows[1].effects.applicable, false)
})

test('分镜计划复核不再把后续声音阶段缺失当作错误', () => {
  const output = runTs(`
    import { withoutDeferredSoundPlanWarnings } from ${JSON.stringify(moduleUrl('src/services/crew-plan-automation.ts'))};
    const doc = {
      gates: { continuity: { issues: [
        { ruleId: 'P4-C3', message: '声音计划尚未提供' },
        { ruleId: 'P4-C3', message: '场景没有环境声覆盖' },
        { ruleId: 'P1', message: '真实错误' },
      ] } },
    };
    console.log(JSON.stringify(withoutDeferredSoundPlanWarnings(doc)));
  `).trim()
  const issues = JSON.parse(output).gates.continuity.issues
  assert.equal(issues.length, 2)
  assert.deepEqual(issues.map(item => item.message), ['场景没有环境声覆盖', '真实错误'])
})
