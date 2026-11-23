import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { Hono } from 'hono'
import {
  createLocalStudio,
  studioPaths,
} from '../src/services/novel-studio-runtime.js'

test('embedded runtime explicitly isolates data and streams HTTP/SSE locally', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'huobao-studio-runtime-'))
  const paths = studioPaths({
    dataRoot: path.join(temp, 'data'),
    bundleRoot: path.join(temp, 'shared'),
  })
  await mkdir(path.join(paths.workshop, 'dsh-plugin/lib/server'), {
    recursive: true,
  })
  await writeFile(
    path.join(paths.workshop, 'dsh-plugin/lib/server/runtime.js'),
    '',
  )
  let config: any,
    calls = 0
  const studio = createLocalStudio({
    paths,
    loadModule: async (file) =>
      file.endsWith('agent-service.js')
        ? {
            createRemoteAgentBridge: ({ instanceId }: any) => ({
              status: () => ({ instanceId }),
            }),
          }
        : {
            createRuntime: (input: any) => {
              config = input
              calls++
              const store = { instanceId: 'test-isolated-instance' }
              const agent = input.agentOverride({ store })
              return {
                store,
                agent,
                close: async () => {},
                handle: async (req: any, res: any) => {
                  if (
                    req.headers.origin &&
                    new URL(req.headers.origin).host !== req.headers.host
                  ) {
                    res.writeHead(403)
                    return res.end()
                  }
                  if (req.url.startsWith('/yinghui/events')) {
                    res.writeHead(200, { 'content-type': 'text/event-stream' })
                    res.write('data: first\n\n')
                    setTimeout(() => res.end('data: last\n\n'), 15)
                    return
                  }
                  let data = ''
                  for await (const chunk of req) data += chunk
                  res.writeHead(200, { 'content-type': 'application/json' })
                  res.end(
                    JSON.stringify({
                      url: req.url,
                      data,
                      host: req.headers.host,
                    }),
                  )
                },
              }
            },
          },
  })
  try {
    const response = await studio.handle(
      new Request('http://localhost:5679/yinghui/api/example?a=1', {
        method: 'POST',
        headers: { origin: 'http://localhost:5679' },
        body: '正文',
      }),
    )
    assert.deepEqual(await response.json(), {
      url: '/yinghui/api/example?a=1',
      data: '正文',
      host: 'localhost:5679',
    })
    assert.equal(config.host, 'huobao')
    assert.equal(
      config.databasePath,
      path.join(temp, 'data/novel-studio/app.db'),
    )
    assert.equal(config.workDir, path.join(temp, 'data/novel-studio/work'))
    assert.equal(calls, 1)
    const denied = await studio.handle(
      new Request('http://localhost:5679/yinghui/api/x', {
        method: 'POST',
        headers: { origin: 'https://attacker.test' },
      }),
    )
    assert.equal(denied.status, 403)
    const sse = await studio.handle(
      new Request('http://localhost:5679/yinghui/events'),
    )
    assert.equal(sse.headers.get('content-type'), 'text/event-stream')
    const reader = sse.body!.getReader()
    const first = await reader.read()
    assert.match(new TextDecoder().decode(first.value), /first/)
    const last = await reader.read()
    assert.match(new TextDecoder().decode(last.value), /last/)
    assert.equal((await studio.status()).independent_data, true)
  } finally {
    await studio.close()
    await rm(temp, { recursive: true, force: true })
  }
})

test('missing shared code fails with installation guidance without remote fallback', async () => {
  const studio = createLocalStudio({
    paths: studioPaths({
      bundleRoot: '/missing-huobao-studio-test',
      dataRoot: os.tmpdir(),
    }),
  })
  assert.equal((await studio.status()).available, false)
  const response = await studio.handle(
    new Request('http://localhost/yinghui/worlds'),
  )
  assert.equal(response.status, 503)
  assert.match((await response.json()).detail, /共享代码/)
})
test('canonical shared runtime persists Huobao data independently and serves API through streaming mount', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'huobao-studio-real-'))
  const paths = studioPaths({ dataRoot: temp })
  const studio = createLocalStudio({ paths })
  const mount = new Hono()
  mount.all('/yinghui/*', (c) => studio.handle(c.req.raw))
  try {
    const health = await (
      await mount.request('http://localhost/yinghui/__plugin/health')
    ).json()
    assert.equal(health.host, 'huobao')
    assert.equal(health.python, false)
    assert.ok(health.instance_id)
    const settings = await studio.handle(
      new Request('http://localhost/yinghui/api/settings/global'),
    )
    assert.notEqual(settings.status, 500)
    await settings.text()
    const invalid = await studio.handle(
      new Request('http://localhost/yinghui/api/settings/global', {
        method: 'PUT',
        headers: {
          origin: 'https://attacker.test',
          'content-type': 'application/json',
        },
        body: '{}',
      }),
    )
    assert.equal(invalid.status, 403)
    await invalid.text()
    const current = await studio.runtime()
    current.store.db
      .prepare('INSERT INTO users(user_id,nickname,created_at) VALUES (?,?,?)')
      .run('huobao-only', 'huobao-only', Date.now())
    const second = createLocalStudio({
      paths: studioPaths({ dataRoot: path.join(temp, 'separate-instance') }),
    })
    try {
      const other = await second.runtime()
      assert.notEqual(other.store.instanceId, current.store.instanceId)
      assert.equal(
        other.store.db
          .prepare('SELECT COUNT(*) AS n FROM users WHERE user_id=?')
          .get('huobao-only').n,
        0,
      )
    } finally {
      await second.close()
    }
    await studio.close()
    const reopened = createLocalStudio({ paths })
    try {
      assert.equal((await reopened.status()).instance_id, health.instance_id)
    } finally {
      await reopened.close()
    }
  } finally {
    await studio.close()
    await rm(temp, { recursive: true, force: true })
  }
})
