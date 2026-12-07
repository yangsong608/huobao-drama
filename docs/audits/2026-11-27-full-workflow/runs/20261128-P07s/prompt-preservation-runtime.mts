import assert from 'node:assert/strict'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { default: app } = await import('../../../../../backend/src/routes/storyboards.js')
const { createRequire } = await import('node:module')
const { eq } = createRequire(new URL('../../../../../backend/package.json', import.meta.url))('drizzle-orm')
const shot = db.select().from(schema.storyboards).all().find(row => row.episodeId === 1 && !row.deletedAt)!
db.update(schema.storyboards).set({ finalPromptOverride: '人工批准：窗边保持静止，不增加动作。' }).where(eq(schema.storyboards.id, shot.id)).run()
const response = await app.request(`/${shot.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ video_prompt: '画面：空房窗边保持静止。\n时间帧：0-6s 静止。' }) })
assert.equal(response.status, 200)
assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id, shot.id)).get()!.finalPromptOverride,
  '人工批准：窗边保持静止，不增加动作。')
console.log(JSON.stringify({ mode: 'upstream-edit-manual-preserved', shotId: shot.id, status: response.status }))
