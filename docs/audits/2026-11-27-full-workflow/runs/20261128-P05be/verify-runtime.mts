import assert from 'node:assert/strict'
const root = process.argv[2]
process.env.SQLITE_PATH = `${root}/test.sqlite3`
process.env.MYSQL_AUTO_IMPORT = 'false'
const { db } = await import('../../../../../backend/src/db/index.js')
const { crewRepairAttemptQuota } = await import('../../../../../backend/src/services/crew-repair-budget.js')
const { readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
try {
  const work = readCrewWork(2)
  assert.equal(work.status, 'signed')
  const quota = crewRepairAttemptQuota(work.storyboardId, work.inputHash)
  assert.equal(quota.used, 2)
  assert.equal(quota.remaining, 0)
  console.log(JSON.stringify({ workId: work.id, status: work.status, revision: work.revision, quota }, null, 2))
} finally { (db as any).$client.close() }
