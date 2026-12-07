// 页面全流程操作 E2E：真实驱动浏览器，走通 首页 → 项目 → 剧集制作 → 各面板。
// 每个测试自包含导航，不依赖前序测试状态。
// 运行：先启动 backend(5679)、frontend(3013) 与 Chrome --remote-debugging-port=9222，
//      再 HUOBAO_E2E=1 node --test tests/episode-full-flow.e2e.test.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { connectCDP, shouldRunE2E, sleep } from './helpers/cdp.mjs'

const BASE = process.env.HUOBAO_BASE || 'http://localhost:3013'
const OUT = 'tmp/e2e-evidence'
let browser

before(async () => {
  if (!shouldRunE2E()) return
  browser = await connectCDP('127.0.0.1:9222')
})
after(() => browser?.close())

async function waitClick(text, { timeout = 12000, exact = false } = {}) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const r = await browser.click(text, { exact })
    if (r?.ok) return r
    await sleep(500)
  }
  return { ok: false, timeout: true }
}

async function gotoEpisode() {
  const dramas = await fetch(`${process.env.HUOBAO_API || 'http://127.0.0.1:5679'}/api/v1/dramas`).then((r) => r.json())
  const drama = dramas?.data?.items?.find((d) => d.episodes?.length)
  if (!drama) return null
  const ep = drama.episodes[0]
  const num = ep.episode_number || ep.episodeNumber || 1
  await browser.goto(`${BASE}/drama/${drama.id}/episode/${num}`, 4500)
  return `${BASE}/drama/${drama.id}/episode/${num}`
}

test('首页可加载且显示项目', { skip: !shouldRunE2E() }, async () => {
  await browser.goto(BASE + '/')
  const text = await browser.bodyText()
  assert.match(text, /火宝短剧/)
  assert.match(text, /项目启动台/)
  assert.match(text, /新建项目/)
  await browser.shot(OUT, '01-home')
})

test('可从首页进入项目详情页', { skip: !shouldRunE2E() }, async () => {
  await browser.goto(BASE + '/')
  // 点击第一个项目卡片（含"国风"等风格标签）
  const card = await browser.click('国风')
  assert.equal(card.ok, true, '应能点击项目卡片')
  await sleep(2500)
  assert.match(await browser.url(), /\/drama\/\d+/)
  await browser.shot(OUT, '02-drama-detail')
})

test('剧集制作页可直达且无 JSON 解析错误', { skip: !shouldRunE2E() }, async () => {
  const url = await gotoEpisode()
  assert.ok(url, '应存在含剧集的项目')
  assert.match(await browser.url(), /\/episode\/\d+$/)
  const text = await browser.bodyText()
  assert.doesNotMatch(text, /Unexpected non-whitespace character after JSON/, 'workflow-state 不应返回非 JSON')
  await browser.shot(OUT, '03-episode')
})

test('主链与三个工作台入口齐全', { skip: !shouldRunE2E() }, async () => {
  await gotoEpisode()
  const text = await browser.bodyText()
  for (const name of ['原文', '导演', '剧本', '资产', '镜头', '分镜']) {
    assert.ok(text.includes(name), `主链缺少「${name}」`)
  }
  for (const name of ['拼接导出', '配音工作台', '剪辑工作台']) {
    assert.ok(text.includes(name), `工作台缺少「${name}」`)
  }
})

test('页面主链不暴露 D0/D1/V3', { skip: !shouldRunE2E() }, async () => {
  await gotoEpisode()
  const text = await browser.bodyText()
  assert.doesNotMatch(text, /\bD0\b|\bD1\b|\bV3\b/, '页面不应暴露内部代号')
})

test('导演页可打开且可滚动', { skip: !shouldRunE2E() }, async () => {
  await gotoEpisode()
  const clicked = await waitClick('导演')
  assert.equal(clicked.ok, true, '应能打开导演页')
  await sleep(2000)
  const scroll = await browser.ev(`(() => {
    const e = document.querySelector('.director-page-shell');
    if (!e) return { found:false };
    return { found:true, overflow:getComputedStyle(e).overflowY };
  })()`)
  assert.equal(scroll.found, true, 'D0 页面容器应存在')
  assert.equal(scroll.overflow, 'auto', 'D0 页面应具备滚动能力')
  const moved = await browser.ev(`(() => {
    const e = document.querySelector('.director-page-shell');
    if (!e) return false;
    const before = e.scrollTop; e.scrollTop = e.scrollHeight;
    return e.scrollTop > before;
  })()`)
  assert.equal(moved, true, 'D0 页面应能滚动到底部')
  await browser.shot(OUT, '04-director-screenplay-plan')
})

test('页面无 JS 运行时异常', { skip: !shouldRunE2E() }, async () => {
  await gotoEpisode()
  const errors = await browser.exceptions()
  assert.deepEqual(errors, [], `页面不应有运行时异常: ${errors.join(' | ')}`)
})
