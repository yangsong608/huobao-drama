import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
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
    monetary: { currency: 'CNY', scopeLimitMinor: 500, reservationMinor: 100 } } }, state.draft!.revision)
  profiles.publishProfile(agent, saved.revision, state.head!.generation, validateCrewPackage)
}
const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
db.update(schema.storyboards).set({ description: shot.description, videoPrompt: shot.videoPrompt, firstFrameImage: null }).where(eq(schema.storyboards.id, 3)).run()
const work = await createOpeningCrewWork(3, 'unknown-budget-restart-controlled-01')
const reserved = await reserveCrewAttempt(work.id, work.revision)
await recordCrewComposition(work.id, reserved.activeTaskId!, { composition: 'Controlled composition; not content acceptance', missing: [], verdict: 'ready' })
let calls = 0
globalThis.fetch = (async input => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://example.invalid/') || !url.includes('/images/')) throw new Error('unexpected network request')
  calls++
  fs.appendFileSync(path.join(path.dirname(process.env.SQLITE_PATH!), 'calls.jsonl'), `${JSON.stringify({ kind: 'image', status: 503 })}\n`)
  return new Response('controlled acknowledgement unavailable', { status: 503 })
}) as typeof fetch
setCrewAutomation(work.id, readCrewWork(work.id).revision, true)
for (let attempt = 0; attempt < 600; attempt++) {
  if (readCrewWork(work.id).status === 'submission_unknown' && crewAutomationState(work.id)?.enabled === false) break
  if (attempt === 599) throw new Error('unknown state did not stop automation')
  await new Promise(resolve => setTimeout(resolve, 50))
}
const current = readCrewWork(work.id)
const budget = crewMonetaryBudget(current)
assert.equal(calls, 1)
assert.equal(budget.heldMinor, 200)
assert.equal(budget.actualMinor, 0)
const image = db.select().from(schema.sysTask).all().find(task => task.storyboardId === 3 && task.stage !== 'crew_photography')!
assert.equal(image.status, 'submission_unknown')
assert.throws(() => settleCrewTaskCost(work.id, current.revision, image.id, 'CNY', 0, 'controlled unknown must not settle', true), /提交未知/)
assert.equal(crewMonetaryBudget(readCrewWork(work.id)).heldMinor, 200)
console.log(JSON.stringify({ mode: 'actual-controlled-503-before-restart', workId: work.id, revision: current.revision,
  status: current.status, imageTaskId: image.id, calls, budget, automation: crewAutomationState(work.id) }))
