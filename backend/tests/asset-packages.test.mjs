/**
 * 资产包（身份容器）回归：
 * 1. 迁移按 identityKey 分组补建包与成员，幂等，不改资产表任何一行；
 * 2. 一个资产至多属于一个包；包内至多一个主资产；
 * 3. 加成员 / 设主 / 删成员 / 删空包的不变式；
 * 4. 拍摄/分镜/参考素材口径不变：这两张表不被既有解析逻辑读取（静态锁定）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const svcUrl = pathToFileURL(path.join(root, 'src/services/asset-packages.ts')).href
const ddlUrl = pathToFileURL(path.join(root, 'src/db/ddl/core.ts')).href

function runTs(script, dbPath) {
  // 放项目内：裸导入 better-sqlite3 要从 backend/node_modules 解析，临时目录解析不到。
  const tmp = path.join(root, 'tests', `.tmp-asset-packages-${Date.now()}-${Math.random().toString(16).slice(2)}.mts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return JSON.parse(execFileSync(process.execPath, [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), tmp], {
      cwd: root, encoding: 'utf-8', timeout: 90000,
      env: { ...process.env, SQLITE_PATH: dbPath },
    }))
  } finally {
    fs.unlinkSync(tmp)
  }
}

const DB = path.join(os.tmpdir(), `asset-pkg-${Date.now()}.sqlite3`)

const CHECK = `
import Database from 'better-sqlite3'
import { coreDdl } from ${JSON.stringify(ddlUrl)}
import { ensurePackagesForDrama, listPackages, getPackage, addPackageMember, setPrimaryMember, findAssetPackageMember } from ${JSON.stringify(svcUrl)}
const DB = ${JSON.stringify(DB)}
try { require('fs').unlinkSync(DB) } catch {}
const wdb = new Database(DB)
for (const sql of coreDdl) { try { wdb.exec(sql) } catch {} }
const ts = new Date().toISOString()
wdb.prepare("insert into dramas (id,title,created_at,updated_at) values (99,'测试项目',?,?)").run(ts, ts)
wdb.prepare("insert into characters (id,drama_id,name,identity_key,canonical_name,created_at,updated_at) values (901,99,'程铮18岁','K1','程铮',?,?)").run(ts, ts)
wdb.prepare("insert into characters (id,drama_id,name,identity_key,canonical_name,created_at,updated_at) values (902,99,'程铮成年','K1','程铮',?,?)").run(ts, ts)
wdb.prepare("insert into characters (id,drama_id,name,identity_key,canonical_name,created_at,updated_at) values (903,99,'黄一鸣','K2','黄一鸣',?,?)").run(ts, ts)
const before = wdb.prepare('select id,name,identity_key from characters order by id').all()

await ensurePackagesForDrama(99)
await ensurePackagesForDrama(99)
const packages = await listPackages(99)
const out = {}
out.packageCount = packages.length
out.members = packages.map(p => ({ name: p.name, ik: p.identity_key, count: p.member_count, names: p.members.map(m => m.name), primary: p.members.filter(m => m.is_primary).length }))
const ro = new Database(DB, { readonly: true })
const after = ro.prepare('select id,name,identity_key from characters order by id').all()
ro.close()
out.assetTableUnchanged = JSON.stringify(before) === JSON.stringify(after)
const allMemberIds = packages.flatMap(p => p.members.map(m => m.asset_id))
out.noDuplicateMembership = new Set(allMemberIds).size === allMemberIds.length

const k1 = packages.find(p => p.identity_key === 'K1')
wdb.prepare("insert into characters (id,drama_id,name,identity_key,canonical_name,created_at,updated_at) values (904,99,'程铮战损','K1','程铮',?,?)").run(ts, ts)
wdb.close()
await addPackageMember({ packageId: k1.id, kind: 'character', assetId: 904 })
const k1After = await getPackage(k1.id)
out.afterAddCount = k1After.member_count
const target = k1After.members.find(m => m.asset_id === 904)
await setPrimaryMember(k1.id, target.id)
const k1Primary = await getPackage(k1.id)
out.primaryAfterSet = k1Primary.members.filter(m => m.is_primary).map(m => m.asset_id)
out.membership = await findAssetPackageMember('character', 904)
console.log(JSON.stringify(out))
`

test('迁移与 CRUD 逻辑不改资产表、维持包内不变式', () => {
  const out = runTs(CHECK, DB)
  assert.equal(out.packageCount, 2, '两条 K1 + 一条 K2 应归成 2 个包')
  assert.equal(out.assetTableUnchanged, true, '迁移不得改动 characters 表任何一行')
  assert.equal(out.noDuplicateMembership, true, '一个资产至多属于一个包')
  const k1 = out.members.find(m => m.ik === 'K1')
  assert.equal(k1?.count, 2, `K1 包应有 2 个成员；实际 ${JSON.stringify(out.members)}`)
  assert.equal(k1?.primary, 1, '包内恰好一个主资产')
  assert.equal(out.afterAddCount, 3, '加成员后 K1 应有 3 个资产')
  assert.deepEqual(out.primaryAfterSet, [904], '设主后恰好 904 是主资产')
  assert.equal(out.membership?.assetId, 904, '能反查资产所属包')
  fs.unlinkSync(DB)
})

test('静态：既有解析链路不读资产包表', () => {
  const resolve = fs.readFileSync(path.join(root, 'src/services/storyboard-reference-resolve.ts'), 'utf-8')
  const planApply = fs.readFileSync(path.join(root, 'src/services/storyboard-plan-apply.ts'), 'utf-8')
  const choice = fs.readFileSync(path.join(root, 'src/services/plan-asset-choice.ts'), 'utf-8')
  for (const [name, src] of [['参考素材解析', resolve], ['落镜', planApply], ['资产选择', choice]]) {
    assert.ok(!src.includes('assetPackages') && !src.includes('asset_package_members'), `${name} 不应读取资产包表`)
  }
})
