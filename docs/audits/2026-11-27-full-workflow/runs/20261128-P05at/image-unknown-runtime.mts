await import('../20261128-P05am/image-retry-runtime.mts')
const { generateCrewOpeningImage } = await import('../../../../../backend/src/services/crew-execution.js')
globalThis.fetch = (async () => new Response('controlled uncertain submission', { status: 503 })) as typeof fetch
const taskId = await generateCrewOpeningImage(2, 13, true)
console.log(JSON.stringify({ mode: 'controlled-image-503-not-real-provider', taskId }))
