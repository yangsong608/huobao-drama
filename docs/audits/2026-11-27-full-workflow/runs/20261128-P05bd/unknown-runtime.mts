import fs from 'node:fs'
import path from 'node:path'
await import('../20261128-P05am/image-retry-runtime.mts')
const { readCrewWork } = await import('../../../../../backend/src/services/crew-work.js')
const { setCrewAutomation } = await import('../../../../../backend/src/services/crew-automation.js')
globalThis.fetch = (async (input) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://example.invalid/')) throw new Error('external network disabled')
  fs.appendFileSync(path.join(path.dirname(process.env.SQLITE_PATH!), 'calls.jsonl'), `${JSON.stringify({ kind: 'image', status: 503 })}\n`)
  return new Response('controlled upstream acknowledgement unavailable', { status: 503 })
}) as typeof fetch
const work = readCrewWork(2)
setCrewAutomation(2, work.revision, true)
