import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const profiles = await import('../../../../../backend/src/services/crew-profiles.js')
const { validateCrewPackage } = await import('../../../../../backend/src/agents/crew-package.js')
const { createOpeningCrewWork, reserveCrewAttempt, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { recordCrewComposition, reserveCompositionReview } = await import('../../../../../backend/src/services/crew-results.js')
const { crewMonetaryBudget } = await import('../../../../../backend/src/services/crew-monetary-budget.js')
for (const agent of ['photography', 'script_supervisor']) {
  const state = profiles.profileState(agent)
  const old = profiles.readProfileVersion(agent)!
  const saved = profiles.saveProfileDraft({ ...old.content, budget: { maxAttempts: 3,
    monetary: { currency: 'CNY', scopeLimitMinor: 250, reservationMinor: 100 } } }, state.draft!.revision)
  profiles.publishProfile(agent, saved.revision, state.head!.generation, validateCrewPackage)
}
const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
db.update(schema.storyboards).set({ description: shot.description, videoPrompt: shot.videoPrompt, firstFrameImage: null }).where(eq(schema.storyboards.id, 3)).run()
const work = await createOpeningCrewWork(3, 'text-review-budget-controlled-01')
const reserved = await reserveCrewAttempt(work.id, work.revision)
const event = await recordCrewComposition(work.id, reserved.activeTaskId!, { composition: 'Controlled composition; not content acceptance', missing: [], verdict: 'ready' })
const review = reserveCompositionReview(work.id, event.id, readCrewWork(work.id).revision)
assert.equal(JSON.parse(review.params!).crewMonetaryReservation.profileVersionId, work.reviewerProfileVersionId)
const budget = crewMonetaryBudget(readCrewWork(work.id))
assert.equal(budget.heldMinor, 200)
assert.equal(budget.remainingMinor, 50)
assert.equal(budget.reason, '')
console.log(JSON.stringify({ mode: 'internal-text-review-money-reservation-no-provider', workId: work.id,
  status: readCrewWork(work.id).status, revision: readCrewWork(work.id).revision, taskId: review.id, budget }))
