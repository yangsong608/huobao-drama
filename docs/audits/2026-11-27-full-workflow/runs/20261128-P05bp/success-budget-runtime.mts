import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const profiles = await import('../../../../../backend/src/services/crew-profiles.js')
const { validateCrewPackage } = await import('../../../../../backend/src/agents/crew-package.js')
const { createOpeningCrewWork, reserveCrewAttempt, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { recordCrewComposition } = await import('../../../../../backend/src/services/crew-results.js')
const { setCrewAutomation, crewAutomationState } = await import('../../../../../backend/src/services/crew-automation.js')
const { crewMonetaryBudget, settleCrewTaskCost } = await import('../../../../../backend/src/services/crew-monetary-budget.js')
for (const agent of ['photography', 'script_supervisor']) {
  const state = profiles.profileState(agent)
  const old = profiles.readProfileVersion(agent)!
  const saved = profiles.saveProfileDraft({ ...old.content, budget: { maxAttempts: 3,
    monetary: { currency: 'CNY', scopeLimitMinor: 300, reservationMinor: 100 } } }, state.draft!.revision)
  profiles.publishProfile(agent, saved.revision, state.head!.generation, validateCrewPackage)
}
const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
db.update(schema.storyboards).set({ description: shot.description, videoPrompt: shot.videoPrompt, firstFrameImage: null }).where(eq(schema.storyboards.id, 3)).run()
const work = await createOpeningCrewWork(3, 'success-budget-controlled-01')
const reserved = await reserveCrewAttempt(work.id, work.revision)
await recordCrewComposition(work.id, reserved.activeTaskId!, { composition: 'Controlled composition; not content acceptance', missing: [], verdict: 'ready' })
setCrewAutomation(work.id, readCrewWork(work.id).revision, true)
for (let attempt = 0; attempt < 600; attempt++) {
  if (readCrewWork(work.id).status === 'signed' && crewAutomationState(work.id)?.enabled === false) break
  if (attempt === 599) throw new Error(`success did not finish: ${readCrewWork(work.id).status}`)
  await new Promise(resolve => setTimeout(resolve, 50))
}
const tasks = db.select().from(schema.sysTask).all().filter(task => task.storyboardId === 3)
assert.equal(tasks.length, 3)
assert.ok(tasks.every(task => task.status === 'completed'))
assert.equal(crewMonetaryBudget(readCrewWork(work.id)).heldMinor, 300)
console.log(JSON.stringify({ mode: 'three-completed-reservations-before-settlement', budget: crewMonetaryBudget(readCrewWork(work.id)) }))
for (const task of tasks) {
  settleCrewTaskCost(work.id, readCrewWork(work.id).revision, task.id, 'CNY', 25, 'Controlled final cost fixture only; not a real invoice', true)
}
const final = readCrewWork(work.id)
const budget = crewMonetaryBudget(final)
assert.equal(budget.heldMinor, 0)
assert.equal(budget.actualMinor, 75)
assert.equal(budget.remainingMinor, 225)
assert.equal(final.status, 'signed')
assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 3)).get()!.firstFrameImage, null)
console.log(JSON.stringify({ mode: 'three-completed-reservations-reconciled-controlled-cost', workId: work.id,
  status: final.status, revision: final.revision, budget, automation: crewAutomationState(work.id), automaticallyAdopted: false }))
