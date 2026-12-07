// API 门禁链路测试：验证 workflow-state 返回合法 JSON，且 D0→剧本的门禁链可读。
// 这是全流程能否走通的服务端前提（旧实例的 404 曾导致整页不可操作）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const BASE = process.env.HUOBAO_API || 'http://127.0.0.1:5679'

async function fetchJSON(path) {
  const res = await fetch(BASE + path)
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { throw new Error(`${path} 返回非 JSON: ${text.slice(0, 100)}`) }
  return { status: res.status, data }
}

test('健康检查可用', async () => {
  const { status, data } = await fetchJSON('/api/v1/health')
  assert.equal(status, 200)
  assert.equal(data.status, 'ok')
})

test('workflow-state 返回合法 JSON 且含主链节点', async () => {
  const dramas = await fetchJSON('/api/v1/dramas')
  assert.equal(dramas.status, 200)
  const first = dramas.data.data?.items?.[0]
  if (!first) return // 空库时跳过明细断言
  const episodes = first.episodes || []
  const ep = episodes[0]
  if (!ep) return
  const { status, data } = await fetchJSON(`/api/v1/episodes/${ep.id}/workflow-state`)
  assert.equal(status, 200)
  assert.equal(data.code, 200)
  const nodes = data.data?.nodes || {}
  for (const key of ['source', 'd0', 'script', 'assets', 'd1', 'storyboard']) {
    assert.ok(nodes[key], `workflow-state 缺少节点 ${key}`)
  }
})

test('D0 未批准时剧本改写被门禁阻断并给出原因', async () => {
  const dramas = await fetchJSON('/api/v1/dramas')
  const ep = dramas.data.data?.items?.[0]?.episodes?.[0]
  if (!ep) return
  const { data } = await fetchJSON(`/api/v1/episodes/${ep.id}/workflow-state`)
  const script = data.data?.nodes?.script
  if (!script) return
  const rewrite = (script.actions || []).find((a) => a.id === 'script.rewrite')
  if (script.state === 'blocked') {
    assert.equal(rewrite?.enabled, false)
    assert.ok(rewrite?.reason, '被阻断时应给出可读原因')
  }
})
