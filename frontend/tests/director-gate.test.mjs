import { test } from 'node:test'
import assert from 'node:assert/strict'
import { directorGateStatus, isDirectorGateReady } from '../app/utils/director-gate.js'

test('没有导演计划时门禁状态为 missing', () => {
  assert.equal(directorGateStatus(null), 'missing')
  assert.equal(isDirectorGateReady(null), false)
})

test('草案未批准时门禁状态为 draft', () => {
  assert.equal(directorGateStatus({ status: 'draft', stale: false }), 'draft')
  assert.equal(isDirectorGateReady({ status: 'draft', stale: false }), false)
})

test('批准且未过期时门禁通过', () => {
  assert.equal(directorGateStatus({ status: 'approved', stale: false }), 'approved')
  assert.equal(isDirectorGateReady({ status: 'approved', stale: false }), true)
})

test('已过期的计划即使曾批准也不通过', () => {
  assert.equal(directorGateStatus({ status: 'approved', stale: true }), 'stale')
  assert.equal(isDirectorGateReady({ status: 'approved', stale: true }), false)
})

test('被替代的计划不通过', () => {
  assert.equal(directorGateStatus({ status: 'superseded', stale: false }), 'stale')
  assert.equal(isDirectorGateReady({ status: 'superseded', stale: false }), false)
})