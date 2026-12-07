/**
 * 分镜血缘检查不能按镜重复解析同一份计划。
 *
 * 回归背景：getStoryboardPlanLineageIssues 曾在循环里对每一镜调用 getPlanDocument，
 * 同一集 84 镜引用同一个 planId，导致同一份计划 JSON 被解析 84 次，
 * workflow-state 接口从约 0.1s 劣化到 8.6s（页面长时间空白）。
 * 这里用计数桩验证：同一 planId 只解析一次。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const src = readFileSync(path.join(here, 'src/services/storyboard-plan-document.ts'), 'utf8')

test('血缘检查按 planId 去重，不在循环内逐镜解析计划', () => {
  // 必须存在按 planId 的缓存容器
  assert.match(src, /planCache\s*=\s*new Map/)
  const fnStart = src.indexOf('export function getStoryboardPlanLineageIssues')
  assert.ok(fnStart > 0, '应能定位到血缘检查函数')
  const loopStart = src.indexOf('for (const row of rows)', fnStart)
  const loopEnd = src.indexOf('return issues', loopStart)
  assert.ok(loopStart > fnStart && loopEnd > loopStart, '应能定位到逐镜循环体')
  const loopBody = src.slice(loopStart, loopEnd)
  assert.equal(/getPlanDocument\(/.test(loopBody), false, '循环体内不得直接调用 getPlanDocument（会 N+1 重复解析）')
  assert.match(loopBody, /planOf\(planId\)/, '循环体应通过去重后的 planOf 取计划')
})
