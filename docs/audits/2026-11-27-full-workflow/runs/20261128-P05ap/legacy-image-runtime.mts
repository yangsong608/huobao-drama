import fs from 'node:fs'
await import('../20261128-P05am/image-retry-runtime.mts')
const { db, schema } = await import('../../../../../backend/src/db/index.js')
const { eq } = await import('../../../../../backend/node_modules/drizzle-orm/index.js')
const { generateImage } = await import('../../../../../backend/src/services/generation.js')
const asset = db.select().from(schema.assets).where(eq(schema.assets.id, 2)).get()!
db.update(schema.storyboards).set({ firstFrameImage: asset.url, composedImage: null }).where(eq(schema.storyboards.id, 2)).run()
const before = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
const taskId = await generateImage({ configId: 2, storyboardId: 2, dramaId: 1, frameType: 'first_frame', prompt: 'controlled legacy completion, preserve selected frame' })
for (let attempt = 0; attempt < 200; attempt++) {
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, 2)).get()!
  if (shot.composedImage) {
    if (shot.firstFrameImage !== before.firstFrameImage || shot.firstFrameRevision !== before.firstFrameRevision) throw new Error('completion changed selected frame')
    fs.writeFileSync(`${process.env.HUOBAO_DATA_DIR}/legacy-results.json`, JSON.stringify({ taskId, before: { url: before.firstFrameImage, revision: before.firstFrameRevision }, after: { url: shot.firstFrameImage, revision: shot.firstFrameRevision, composedImage: shot.composedImage } }, null, 2))
    console.log('legacy candidate completed; selected frame unchanged')
    break
  }
  if (attempt === 199) throw new Error('candidate completion timed out')
  await new Promise(resolve => setTimeout(resolve, 25))
}
