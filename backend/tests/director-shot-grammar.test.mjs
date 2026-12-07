/**
 * 架构契约测试：镜头切换/画面调度的知识必须固化在 D1 创作层（director_planner），
 * 而不是漏到视频提示词层去临时按原文改机位。
 *
 * 守住两件事：
 * 1) D1 生成指令包含系统化的拆镜决策顺序与隔空对话不得用过肩的规则；
 * 2) 视频提示词层不再做任何"按原文隔空覆盖机位"的下游补丁。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const agentsIndex = fs.readFileSync(path.join(here, 'src/agents/index.ts'), 'utf8')
const videoPrompts = fs.readFileSync(path.join(here, 'src/services/video-prompts.ts'), 'utf8')

test('D1 生成指令固化了镜头调度的决策顺序', () => {
  // 取 director_planner 段落，避免匹配到别的岗位
  const start = agentsIndex.indexOf('director_planner:')
  assert.ok(start >= 0, '找不到 director_planner 岗位定义')
  const block = agentsIndex.slice(start, start + 6000)
  for (const rule of [
    '先调度',
    '再轴线',
    '180°',
    '视线',
    '再景别',
    '再构图',
    '再运镜',
    '推（push_in）',
    '拉（pull_back）',
    '动接动',
    '隔空对话',
    '不要用 OTS/过肩',
    '后拉全景',
  ]) {
    assert.ok(block.includes(rule), `D1 生成指令缺少调度规则：${rule}`)
  }
})

test('视频提示词层不含按原文隔空改机位的下游补丁', () => {
  assert.ok(!videoPrompts.includes('hasSpatialSeparation'), '提示词层不应 import 隔空判定')
  assert.ok(!videoPrompts.includes('距离约束（原文事实）'), '提示词层不应注入原文距离约束覆盖机位')
  assert.ok(!/原文写明对话双方相距较远/.test(videoPrompts), '审核 scope 不应再要求按原文改机位')
})
