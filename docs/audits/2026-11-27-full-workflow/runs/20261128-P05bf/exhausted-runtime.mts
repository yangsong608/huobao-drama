await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { setCrewAutomation } = await import('../../../../../backend/src/services/crew-automation.js')
const work = readCrewWork(2)
const ts = new Date().toISOString()
db.insert(schema.sysTask).values({ type: 'image', stage: 'submitting', status: 'failed', storyboardId: work.storyboardId,
  dramaId: work.dramaId, episodeId: work.episodeId, params: JSON.stringify({ crewWorkId: work.id, crewInputHash: work.inputHash,
    crewImageRetryContext: { reviewEventId: JSON.parse(work.reviewJson!).eventId } }), createdAt: ts, updatedAt: ts }).run()
globalThis.fetch = (async () => { throw new Error('unexpected supplier request in exhausted fixture') }) as typeof fetch
setCrewAutomation(2, work.revision, true)
