import assert from 'node:assert/strict'
await import('../20261128-P07v/v3-drift-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { getLatestPlanDocument, confirmPlanDocument } = await import('../../../../../backend/src/services/storyboard-plan-document.js')
const { applyPlanDocument } = await import('../../../../../backend/src/services/storyboard-plan-apply.js')
const plan = getLatestPlanDocument(2)!
assert.equal(plan.stale, true)
assert.match(plan.document.source.invalidatedReason!, /计划生成期间/)
const snapshot = () => [schema.storyboardV2Plans, schema.storyboards, schema.storyboardPipelineJobs].map(table => db.select().from(table).all())
const before = snapshot()
assert.throws(() => confirmPlanDocument(plan.id), /计划生成期间/)
assert.throws(() => applyPlanDocument(plan.id), /计划生成期间/)
assert.deepEqual(snapshot(), before)
console.log(JSON.stringify({ mode: 'invalidated-plan-blocked-at-all-consumers', id: plan.id, status: plan.status, stale: plan.stale,
  reason: plan.document.source.invalidatedReason }))
