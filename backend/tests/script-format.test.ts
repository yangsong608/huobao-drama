import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractFormattedScreenplay, validateFormattedScript } from '../src/services/script-format.ts'

test('可拍剧本通过场景头、动作行与对白检查', () => {
  const script = `# 第1集 招新

## S01 | 外景 · 操场 | 上午

△ 风把棚布吹得直响。

沈砚（抬头）：别动。

## S02 | 内景 · 仓库 | 深夜

△ 同时：许棠把电池塞进相机包；王珊举着授权须知站在门边。

△ 门被推开。

吕树（内心OS，嘴唇闭合）：查消防……用麻醉针？`
  assert.deepEqual(validateFormattedScript(script), [])
})

test('从 Agent 回复中提取格式化剧本并校验', () => {
  const reply = '我先读取本集原始内容。## S01 | 外景 · 操场 | 上午\n\n△ 风把棚布吹得直响。\n\n沈砚（抬头）：别动。'
  const script = extractFormattedScreenplay(reply)
  assert.match(script, /^## S01/)
  assert.deepEqual(validateFormattedScript(script), [])
  assert.equal(extractFormattedScreenplay('只有一段普通文字，没有场次头。'), '')
})

test('小说式动作段和缺场景头会被拒绝', () => {
  assert.ok(validateFormattedScript('沈砚：别动。').some(item => item.includes('场景头')))
  assert.ok(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n风把棚布吹得直响。').some(item => item.includes('动作行必须以')))
  assert.ok(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n沈砚：（抬头）别动。').length === 0)
})

test('镜头编号、视频提示词分区、时间帧和动作行镜头语言会被拒绝', () => {
  assert.ok(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n【镜头1】沈砚抬头。').some(item => item.includes('镜头编号')))
  assert.ok(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n画面调度：画面左：沈砚。').some(item => item.includes('画面调度')))
  assert.ok(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n0-3秒：沈砚抬头。').some(item => item.includes('时间帧')))
  assert.ok(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n△ 镜头推近沈砚。').some(item => item.includes('镜头语言')))
  assert.deepEqual(validateFormattedScript('## S01 | 外景 · 操场 | 上午\n△ 陆小满把相机镜头往下一压。'), [])
})
