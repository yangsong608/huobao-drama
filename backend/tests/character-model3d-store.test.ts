import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-3d-store-'))
process.env.SQLITE_PATH = path.join(tempRoot, 'test.sqlite3')
process.env.HUOBAO_DATA_DIR = tempRoot

const { db, getInsertId, schema } = await import('../src/db/index.js')
const { writeCharacterModel3d } = await import('../src/services/character-model3d-store.js')
const { enqueueCharacterImageIfMissing } = await import('../src/services/character-asset-generation.js')
const { getAbsolutePath } = await import('../src/utils/storage.js')

test('角色3D模型写入项目 models3d 目录并回写数据库', async () => {
  const ts = new Date().toISOString()
  const inserted = await db.insert(schema.characters).values({
    dramaId: 17,
    name: '吕小鱼',
    role: '主角',
    appearance: '十岁，白净',
    styling: '黑发，白色羽绒服',
    createdAt: ts,
    updatedAt: ts,
  })
  const id = getInsertId(inserted)
  const [row] = await db.select().from(schema.characters).where(eq(schema.characters.id, id))
  const result = await writeCharacterModel3d(row, { force: true })
  assert.equal(result.status, 'ready')
  assert.equal(result.url, `static/projects/17/models3d/character-${id}.gltf`)
  const absolute = getAbsolutePath(result.url)
  assert.ok(fs.existsSync(absolute))
  const gltf = JSON.parse(fs.readFileSync(absolute, 'utf8'))
  assert.equal(gltf.asset.version, '2.0')
  assert.ok(gltf.nodes.length > 10)
  const [updated] = await db.select().from(schema.characters).where(eq(schema.characters.id, id))
  assert.equal(updated.model3dUrl, result.url)
  assert.equal(updated.model3dStatus, 'ready')
  assert.ok(JSON.parse(updated.model3dMeta || '{}').palette)
})

test('已有角色成图时不再排队生图，避免提取重复计费', async () => {
  const row = {
    ...(await db.select().from(schema.characters).limit(1))[0],
    imageUrl: 'static/projects/17/images/existing.png',
  }
  const result = await enqueueCharacterImageIfMissing(row as any, 56)
  assert.deepEqual(result, { started: false, reason: 'exists' })
})