import assert from 'node:assert/strict'
await import('../20261128-P05bp/success-budget-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { createOpeningCrewWork, reserveCrewAttempt, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { crewMonetaryBudget } = await import('../../../../../backend/src/services/crew-monetary-budget.js')
const work = await createOpeningCrewWork(3, 'reconciled-budget-reuse-controlled-01')
assert.equal(crewMonetaryBudget(work).remainingMinor, 225)
const before = db.select().from(schema.sysTask).all().length
const reserved = await reserveCrewAttempt(work.id, work.revision)
assert.equal(db.select().from(schema.sysTask).all().length, before + 1)
const budget = crewMonetaryBudget(readCrewWork(work.id))
assert.equal(budget.actualMinor, 75)
assert.equal(budget.heldMinor, 100)
assert.equal(budget.remainingMinor, 125)
console.log(JSON.stringify({ mode: 'reconciled-budget-reused-by-next-work', workId: work.id,
  revision: reserved.revision, taskId: reserved.activeTaskId, budget }))
