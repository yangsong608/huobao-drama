// Run from backend/: Node 22 --import tsx ../docs/audits/2026-11-23-short-drama-review/evidence/reproduce-contract-gaps.mjs
// Pure contract reproduction: no database, provider or project mutation.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { normalizeShotPlanSceneSides } from '../../../../backend/src/services/storyboard-side-normalizer.ts'
import { normalizeDirectorContinuityStates } from '../../../../backend/src/services/director-plan-continuity.ts'

const shots = [
  { shotId: 'SH1', sceneId: 1, sceneLabel: 'S01', function: 'master', screenLeft: '甲', screenRight: '乙', axisSide: 'A' },
  { shotId: 'SH2', sceneId: 1, sceneLabel: 'S01', function: 'reaction', screenLeft: '乙', screenRight: '甲', axisSide: 'B', axisCrossingReason: '摄影机连续越轴，重新建立空间' },
]
const before = structuredClone(shots)
normalizeShotPlanSceneSides({ shots }, [{ shotId: 'SH1' }, { shotId: 'SH2' }])
assert.equal(shots[1].axisSide, 'A', 'Reproduces approved B-axis being overwritten')

const plan = { continuityStates: { shots: [{ shotRef: 'D1-SH01', sceneKey: 'S01', entry: {}, exit: {}, changes: [] }] } }
const sfc = fs.readFileSync(new URL('../../../../frontend/app/components/episode/DirectorPreviewDialog.vue', import.meta.url), 'utf8')
const expression = /const continuityStates = computed\(\(\) => \{([\s\S]*?)\n\}\)/.exec(sfc)
assert.ok(expression, 'Locate actual frontend computed expression')
const frontend = vm.runInNewContext(`(() => {${expression[1]}\n})()`, { props: { directorPlan: plan } })
const backend = normalizeDirectorContinuityStates(plan.continuityStates)
assert.equal(backend.length, 1)
assert.equal(frontend.length, 0)
console.log(JSON.stringify({ axis: { before, after: shots }, continuityShape: { backendCount: backend.length, frontendCount: frontend.length } }, null, 2))
