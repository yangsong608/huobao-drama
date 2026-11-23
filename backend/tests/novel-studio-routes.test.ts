import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
const temp = await mkdtemp(path.join(os.tmpdir(), 'huobao-studio-routes-'))
process.env.SQLITE_PATH = path.join(temp, 'huobao.sqlite3')
process.env.HUOBAO_DATA_DIR = temp
process.env.MYSQL_AUTO_IMPORT = 'false'
const { createStudioRoutes } = await import('../src/routes/novelStudio.js')
const app = createStudioRoutes({
  status: async () => ({
    available: true,
    host: 'huobao',
    independent_data: true,
  }),
} as any)
after(() => rm(temp, { recursive: true, force: true }))
const source = {
  id: 'route-book',
  title: '路线测试',
  chapters: [{ index: 1, title: '一', content: '主角在雨夜追查旧案。' }],
}
async function post(
  route: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.request(route, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}
test('health identifies isolated local runtime; import/sync endpoints preserve envelopes and hashes', async () => {
  const health = await (await app.request('/health')).json()
  assert.equal(health.data.module, 'novel-studio')
  assert.equal(health.data.independent_data, true)
  const body = {
    source,
    options: { auto_extract: false, auto_pipeline: false },
  }
  const preview = await (await post('/imports/preview', body)).json()
  assert.equal(preview.code, 200)
  assert.ok(preview.data.source_hash)
  const applied = await (
    await post('/imports/apply', {
      ...body,
      source_hash: preview.data.source_hash,
    })
  ).json()
  assert.ok(applied.data.drama_id)
  const changed = {
    ...body,
    source: {
      ...source,
      chapters: [{ index: 1, title: '一', content: '主角找到新线索。' }],
    },
    import_id: applied.data.import_id,
  }
  const stale = await post('/sync/apply', {
    ...changed,
    source_hash: preview.data.source_hash,
  })
  assert.equal(stale.status, 409)
  const next = await (await post('/sync/preview', changed)).json()
  assert.equal(next.code, 200)
  const synced = await (
    await post('/sync/apply', {
      ...changed,
      source_hash: next.data.source_hash,
    })
  ).json()
  assert.equal(synced.code, 200)
  assert.equal(
    (await (await app.request(`/sources/${applied.data.novel_id}`)).json()).data
      .source_id,
    source.id,
  )
})
test('invalid JSON and cross-site writes are rejected before manuscript mutation', async () => {
  assert.equal(
    (
      await app.request('/imports/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{',
      })
    ).status,
    400,
  )
  assert.equal(
    (
      await post(
        '/imports/preview',
        { source },
        { origin: 'https://attacker.test' },
      )
    ).status,
    403,
  )
})
test('legacy archives remain readable/importable while novel authoring and AI routes return 410', async () => {
  const { default: archive } = await import('../src/routes/novelArchive.js')
  assert.equal((await archive.request('/')).status, 200)
  for (const route of [
    '/',
    '/1',
    '/1/architecture/generate',
    '/1/chapters/1/generate',
    '/1/graph/base',
  ])
    assert.equal(
      (
        await archive.request(route, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
      410,
    )
  assert.equal(
    (
      await archive.request('/999999/imports/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
    ).status,
    404,
  )
})
