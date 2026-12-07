/** 隔空对话识别：只认明确距离/喊话线索，普通对话不误判。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/dialogue-spacing.ts')).href
const tmp = path.join(here, 'tests', `.tmp-spacing-${Date.now()}.ts`)
fs.writeFileSync(tmp, `
  import { hasSpatialSeparation, cameraForSeparatedDialogue, SEPARATED_DIALOGUE_CAMERA, sanitizeSeparatedCameraHints, SPATIAL_SEPARATION_FLAG } from '${modUrl}';
  const cases = {
    '三十步': ['坡后三十步，标记桩边；郑铎摘下望远镜'],
    '隔空喊': ['陆昭朝坡后喊，声音压着：老郑别出来'],
    '数字步': ['两人相距二十步'],
    '普通对话': ['郑铎把望远镜挂到脖子上，摊开手'],
    '普通动作': ['陆昭半跪在板后，枪托抵肩'],
    '无文本': [null, undefined, ''],
  };
  const out = {};
  for (const [k, v] of Object.entries(cases)) out[k] = hasSpatialSeparation(v);
  out['后拉相机_隔空'] = cameraForSeparatedDialogue(cases['三十步']);
  out['后拉相机_普通'] = cameraForSeparatedDialogue(cases['普通对话']);
  // 隔空镜保护：D1 想把机位改回过肩/推近，必须被纠正回后拉全景。
  const d1Bad = { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'push_in' };
  out['保护_锁定'] = sanitizeSeparatedCameraHints(true, d1Bad);
  out['保护_非隔空原样'] = sanitizeSeparatedCameraHints(false, d1Bad);
  out['保护_保留其它字段'] = sanitizeSeparatedCameraHints(true, { ...d1Bad, purpose: '隔空质问' });
  out['标记常量'] = SPATIAL_SEPARATION_FLAG;
  console.log(JSON.stringify(out));
`, 'utf-8')
let r
try {
  r = JSON.parse(execFileSync(process.execPath, [tsxCli, tmp], { cwd: here, encoding: 'utf-8', timeout: 90000 }))
} finally {
  fs.unlinkSync(tmp)
}

test('明确距离/隔空喊判为分离', () => {
  assert.equal(r['三十步'], true)
  assert.equal(r['隔空喊'], true)
  assert.equal(r['数字步'], true)
})

test('普通对话与动作不误判', () => {
  assert.equal(r['普通对话'], false)
  assert.equal(r['普通动作'], false)
  assert.equal(r['无文本'], false)
})

test('隔空对话用后拉全景、普通对话不改变机位', () => {
  assert.deepEqual(r['后拉相机_隔空'], { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' })
  assert.equal(r['后拉相机_普通'], null)
})

test('隔空镜机位保护：D1 过肩/推近提示被纠正回后拉全景，其它提示不受影响', () => {
  assert.deepEqual(r['保护_锁定'], { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' })
  assert.deepEqual(r['保护_非隔空原样'], { shotSize: 'medium_close', angle: 'over_shoulder', movement: 'push_in' })
  assert.equal(r['保护_保留其它字段'].purpose, '隔空质问')
  assert.equal(r['保护_保留其它字段'].angle, 'eye_level')
  assert.equal(r['标记常量'], 'spatial_separation_locked')
})
