import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import Database from '../../../../../backend/node_modules/better-sqlite3/lib/index.js'
const root = process.argv[2]
const database = new Database(path.join(root, 'test.sqlite3'), { readonly: true })
const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]
console.log(JSON.stringify({ tables: tables.map(table => table.name).filter(name => /crew|task/i.test(name)) }))
const work = database.prepare('SELECT * FROM crew_works WHERE id=3').get() as any
assert.equal(work.status, 'submission_unknown')
const tasks = database.prepare('SELECT * FROM sys_task WHERE storyboard_id=3').all() as any[]
assert.equal(tasks.length, 2)
assert.equal(tasks.filter(task => task.status === 'submission_unknown').length, 1)
const reservations = tasks.map(task => JSON.parse(task.params).crewMonetaryReservation)
assert.equal(reservations.reduce((sum, item) => sum + item.amountMinor, 0), 200)
const settlements = database.prepare("SELECT * FROM crew_work_events WHERE work_id=3 AND kind='cost_settlement'").all()
assert.equal(settlements.length, 0)
const calls = fs.readFileSync(path.join(root, 'calls.jsonl'), 'utf8').trim().split('\n')
assert.equal(calls.length, 1)
console.log(JSON.stringify({ mode: 'independent-restart-persistence-readonly', work, tasks: tasks.map(task => ({ id: task.id, status: task.status })), reservations, settlements, calls }))
database.close()
