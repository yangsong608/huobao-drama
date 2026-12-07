import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const profiles = await import('../../../../../backend/src/services/crew-profiles.js')
const { validateCrewPackage } = await import('../../../../../backend/src/agents/crew-package.js')
const { createOpeningCrewWork, reserveCrewAttempt, readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { recordCrewComposition } = await import('../../../../../backend/src/services/crew-results.js')
const { generateCrewOpeningImage } = await import('../../../../../backend/src/services/crew-execution.js')
const { crewMonetaryBudget } = await import('../../../../../backend/src/services/crew-monetary-budget.js')
for (const agent of ['photography', 'script_supervisor']) {
  const state = profiles.profileState(agent)
  const old = profiles.readProfileVersion(agent)!
  const saved = profiles.saveProfileDraft({ ...old.content, budget: { maxAttempts: 3,
    monetary: { currency: 'CNY', scopeLimitMinor: 100, reservationMinor: 100 } } }, state.draft!.revision)
  profiles.publishProfile(agent, saved.revision, state.head!.generation, validateCrewPackage)
}
const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
db.update(schema.storyboards).set({ description: shot.description, videoPrompt: shot.videoPrompt, firstFrameImage: null }).where(eq(schema.storyboards.id, 3)).run()
const work = await createOpeningCrewWork(3, 'controlled-monetary-budget-01')
const reserved = await reserveCrewAttempt(work.id, work.revision)
await recordCrewComposition(work.id, reserved.activeTaskId!, { composition: 'controlled composition only', missing: [], verdict: 'ready' })
const current = readCrewWork(work.id)
const count = db.select().from(schema.sysTask).all().length
await assert.rejects(generateCrewOpeningImage(work.id, current.revision), /金额预算不足/)
assert.equal(db.select().from(schema.sysTask).all().length, count)
assert.equal(crewMonetaryBudget(current).heldMinor, 100)
console.log(JSON.stringify({ mode: 'controlled-budget-no-provider-call', workId: work.id, status: current.status,
  revision: current.revision, budget: crewMonetaryBudget(current), imageTaskCreated: false }))
