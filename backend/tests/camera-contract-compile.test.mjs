/**
 * 回归测试（修复方案阶段 2.1/2.3/2.4/2.5）：
 * 画面调度合同段由代码从 shot_size 等字段编译，景别取 shot_size 而非镜型 master。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

function runTs(code) {
  const moduleUrl = pathToFileURL(path.join(root, 'src/services/v3-video-prompt.ts')).href
  const script = `
    import { buildCameraContractLine } from '${moduleUrl}';
    ${code}
  `
  const tmp = path.join(here, '.tmp-camera-contract-check.ts')
  fs.writeFileSync(tmp, script, 'utf-8')
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

test('编译段景别取 shot_size（wide→全景），不把镜型 master 当景别', () => {
  const output = runTs(`
    console.log(buildCameraContractLine({
      camera: { shotSize: 'wide', angle: 'eye_level', movement: 'pull_back' },
      screenLeft: ['陆昭'], screenRight: ['郑铎'], axisSide: 'A',
      blockingStart: '陆昭半跪在断水泥板后', blockingEnd: '郑铎靠在标记桩边',
    }));
  `)
  const result = output.trim()
  assert.ok(result.includes('景别=全景'), 'wide 应编译为「全景」')
  assert.ok(result.includes('运镜=后拉成全景'), 'pull_back 应编译为「后拉成全景」')
  assert.ok(result.includes('画面左=陆昭') && result.includes('画面右=郑铎'), '左右站位由合同编译')
  assert.ok(result.includes('轴线=A'), '轴线由合同编译')
  assert.ok(result.includes('动作起点=') && result.includes('动作终点='), '动作起止由合同编译')
  assert.ok(!result.includes('master'), '不得把镜型当景别')
})

test('编译段幂等：同样输入逐字一致', () => {
  const output = runTs(`
    const input = {
      camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
      screenLeft: ['陆昭'], screenRight: ['郑铎'], axisSide: 'A',
    };
    const once = buildCameraContractLine(input);
    const twice = buildCameraContractLine(input);
    console.log(JSON.stringify({ once, twice, equal: once === twice }));
  `)
  const r = JSON.parse(output.trim().split('\n').at(-1))
  assert.equal(r.equal, true, '两次编译应逐字一致')
})

test('视频提示词链路已接入编译段与 shot_size', () => {
  const src = fs.readFileSync(path.join(root, 'src/services/video-prompts.ts'), 'utf8')
  assert.ok(src.includes('buildCameraContractLine'), '应复用 v3-video-prompt 的编译函数')
  assert.ok(src.includes('storyboard.shotSize'), '信息头合同段应读 shot_size')
  assert.ok(src.includes('【画面调度·合同】'), '应有编译段标记')
  assert.ok(/const withCameraContract = ensureCameraContractLine\(/.test(src), 'finalizePromptText 应写入编译段')
})
