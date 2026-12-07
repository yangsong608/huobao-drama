/**
 * 参考图说明回归。
 *
 * 事故：分镜视频把采用的首帧塞进 first_frame 通道，H3 只认首帧，
 * 角色 / 场景 / 道具参考图全部失效；提示词里也没有任何“第几张图是什么”的说明。
 *
 * 这里锁死：
 * 1) 首帧必须降级为参考图第 1 位，first_frame 通道清空；
 * 2) 首尾帧同时存在时不做降级（转场插值需要）；
 * 3) 说明段按图片顺序编号，首帧带“不得重新设计构图”的硬约束；
 * 4) 说明段幂等，重试不会叠加两份；
 * 5) 说明里的 @图片N 会被 H3 编译器翻成 <Picture N>。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

function runTs(script) {
  const tmp = path.join(here, `.tmp-refguide-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 90000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

const guideUrl = moduleUrl('src/services/video-reference-guide.ts')
const h3Url = moduleUrl('src/services/h3-prompt.ts')

test('首帧降级为参考图第 1 位，first_frame 通道清空', () => {
  const out = runTs(`
    import { demoteFirstFrameToReference } from '${guideUrl}';
    const result = demoteFirstFrameToReference({
      firstFrame: '/static/a/first.png',
      references: ['/static/a/first.png', '/static/a/scene.png', '/static/a/char.png'],
    });
    console.log(JSON.stringify(result));
  `)
  const result = JSON.parse(out)
  assert.equal(result.firstFrameUrl, '', '不能再走 first_frame 通道')
  assert.equal(result.moved, true)
  assert.deepEqual(result.references, ['/static/a/first.png', '/static/a/scene.png', '/static/a/char.png'], '首帧在第一，且不重复')
})

test('首帧不在参考图里时插到最前；首尾帧并存时保持原样', () => {
  const out = runTs(`
    import { demoteFirstFrameToReference } from '${guideUrl}';
    console.log(JSON.stringify({
      inserted: demoteFirstFrameToReference({ firstFrame: 'first.png', references: ['scene.png'] }),
      withLastFrame: demoteFirstFrameToReference({ firstFrame: 'first.png', lastFrame: 'last.png', references: ['scene.png'] }),
      empty: demoteFirstFrameToReference({ firstFrame: '', references: ['scene.png'] }),
    }));
  `)
  const result = JSON.parse(out)
  assert.deepEqual(result.inserted.references, ['first.png', 'scene.png'])
  assert.equal(result.inserted.firstFrameUrl, '')
  assert.equal(result.withLastFrame.firstFrameUrl, 'first.png', '首尾帧插值不能被拆成参考图')
  assert.equal(result.withLastFrame.moved, false)
  assert.deepEqual(result.empty.references, ['scene.png'])
  assert.equal(result.empty.moved, false)
})

test('说明段按图片顺序编号，首帧带硬约束', () => {
  const out = runTs(`
    import { buildReferenceGuideBlock } from '${guideUrl}';
    console.log(buildReferenceGuideBlock([
      { index: 1, name: '首帧', role: 'first_frame', url: '/f.png' },
      { index: 2, name: '古桥', role: 'scene', url: '/s.png' },
      { index: 3, name: '林砚', role: 'character', url: '/c.png' },
    ]));
  `)
  assert.match(out, /参考图用途/, '必须有段落开头')
  assert.match(out, /@图片1首帧/, '首帧必须点名第 1 张')
  assert.match(out, /0 秒开场画面/, '必须说明是 0 秒构图')
  assert.match(out, /不得重新设计构图/, '必须锁死构图，否则等于重新文生视频')
  assert.match(out, /@图片2古桥/, '场景图编号必须与顺序一致')
  assert.match(out, /@图片3林砚/, '人物图编号必须与顺序一致')
  assert.ok(out.indexOf('@图片1首帧') < out.indexOf('@图片2古桥'), '编号必须升序')
})

test('说明段幂等，重复追加只保留一份', () => {
  const out = runTs(`
    import { appendReferenceGuide, hasReferenceGuide, buildReferenceGuideBlock } from '${guideUrl}';
    const block = buildReferenceGuideBlock([{ index: 1, name: '首帧', role: 'first_frame', url: '/f.png' }]);
    const once = appendReferenceGuide('原始提示词', block);
    const twice = appendReferenceGuide(once, block);
    console.log(JSON.stringify({ once, twice, detected: hasReferenceGuide(once) }));
  `)
  const result = JSON.parse(out)
  assert.ok(result.once.startsWith('原始提示词'), '不能覆盖原提示词')
  assert.equal(result.twice, result.once, '重复追加必须无变化')
  assert.equal(result.detected, true)
  assert.equal(result.once.split('参考图用途').length - 1, 1)
})

test('说明里的 @图片N 会编译成 H3 的 <Picture N>', () => {
  const out = runTs(`
    import { buildReferenceGuideBlock } from '${guideUrl}';
    import { compileH3Prompt } from '${h3Url}';
    const block = buildReferenceGuideBlock([{ index: 1, name: '首帧', role: 'first_frame', url: '/f.png' }]);
    console.log(compileH3Prompt('画面延续\\n' + block, 'silent'));
  `)
  assert.match(out, /<Picture 1>首帧/, 'H3 只认 <Picture N>，编号不能丢')
  assert.doesNotMatch(out, /@图片1/)
})
