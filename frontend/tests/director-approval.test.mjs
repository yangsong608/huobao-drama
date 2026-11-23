import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '../app/views/drama/episode.vue'), 'utf8')
const approval = source.slice(source.indexOf('async function approveDirectorPlanUI()'), source.indexOf('function beginDirectorEdit()'))

test('警告审批展示具体问题并要求操作者填写非空例外理由', () => {
  assert.match(approval, /filter\(issue => issue\.severity === 'warning'\)/)
  assert.match(approval, /issue\.ruleId.*issue\.message/)
  assert.match(approval, /window\.prompt\(/)
  assert.match(approval, /entered === null \|\| !entered\.trim\(\)/)
  assert.doesNotMatch(approval, /接受 \$\{view\.gate\.warningCount\} 条非阻断警告/)
})
