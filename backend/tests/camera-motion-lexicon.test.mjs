/**
 * 运镜用词合规回归测试
 *
 * 守住「镜头运动克制原则」：全片禁止缓慢推进/缓慢拉远等机械缓速运动。
 * 重点防两件事：①代码里重新出现硬编码的缓速运镜；②归一化把缓速词洗白成合法枚举。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const lexiconUrl = pathToFileURL(path.join(here, 'src/services/camera-motion-lexicon.ts')).href
const contractUrl = pathToFileURL(path.join(here, 'src/services/director-coverage-contract.ts')).href
const tmp = path.join(here, 'tests', `.tmp-motion-${Date.now()}.ts`)

fs.writeFileSync(tmp, `
  import { findSlowMotionWords, hasSlowMotionWord, sanitizeSlowMotionWords, ALLOWED_MOTION_WORDS } from '${lexiconUrl}';
  import { directorMovementOf } from '${contractUrl}';

  const banned = ['缓慢推近','缓慢拉远','缓慢横移','缓慢摇移','缓缓推进','慢慢拉远','徐徐推近','渐缓横移','匀速推镜','慢速摇移'];
  const allowed = ['固定','急推','快甩','跟拍','手持微晃','切镜','后拉成全景','推近','拉远','跟拍手持','人物缓慢坐下','他慢慢抬起头','慢镜头升格','慢动作','固定镜头，画面稳定'];

  const out = {
    banned: banned.map(t => [t, hasSlowMotionWord(t)]),
    allowed: allowed.map(t => [t, hasSlowMotionWord(t)]),
    hits: findSlowMotionWords('镜头缓慢拉远到远景，随后固定'),
    sanitize: {
      push: sanitizeSlowMotionWords('缓慢推近'),
      pull: sanitizeSlowMotionWords('缓慢拉远'),
      pan: sanitizeSlowMotionWords('缓慢横移'),
      mixed: sanitizeSlowMotionWords('固定机位，缓慢推近道具'),
    },
    words: [...ALLOWED_MOTION_WORDS],
    norm: {
      slowPull: directorMovementOf('缓慢拉远'),
      slowPush: directorMovementOf('缓慢推近'),
      slowPan: directorMovementOf('缓缓横移'),
      pull: directorMovementOf('后拉成全景'),
      pull2: directorMovementOf('拉远'),
      push: directorMovementOf('推近'),
      fixed: directorMovementOf('固定'),
      follow: directorMovementOf('跟拍'),
      enumPull: directorMovementOf('pull_back'),
    },
  };
  console.log(JSON.stringify(out));
`)

let r
try {
  const stdout = execFileSync(process.execPath, [tsxCli, tmp], { encoding: 'utf8' })
  r = JSON.parse(stdout.trim().split('\n').pop())
} finally {
  fs.unlinkSync(tmp)
}

test('检出各类机械缓速运镜词', () => {
  for (const [text, hit] of r.banned) {
    assert.equal(hit, true, `应检出：${text}`)
  }
})

test('合规运镜与无关文本不误判', () => {
  for (const [text, hit] of r.allowed) {
    assert.equal(hit, false, `不应误判：${text}`)
  }
})

test('命中片段带原文与位置，便于审核给出证据', () => {
  assert.equal(r.hits.length, 1)
  assert.equal(r.hits[0].text, '缓慢拉远')
  assert.equal(r.hits[0].index, 2)
})

test('清洗保留方向语义：推→急推、其余→手持微晃', () => {
  assert.equal(r.sanitize.push, '急推')
  assert.equal(r.sanitize.pull, '手持微晃')
  assert.equal(r.sanitize.pan, '手持微晃')
  assert.equal(r.sanitize.mixed, '固定机位，急推道具')
})

test('允许的运镜词表与克制原则一致', () => {
  assert.deepEqual(r.words, ['急推', '快甩', '跟拍', '手持微晃', '固定', '切镜'])
})

test('归一化不得把缓速词洗白成合法枚举', () => {
  // 最关键的防回归点：一旦洗白，违规词从字段表面消失、审核再也检不出来
  assert.equal(r.norm.slowPull, null, '缓慢拉远不得归一化成 pull_back')
  assert.equal(r.norm.slowPush, null, '缓慢推近不得归一化成 push_in')
  assert.equal(r.norm.slowPan, null, '缓缓横移不得归一化成 follow')
  // 合法的拉远/推近仍要正常归一化
  assert.equal(r.norm.pull, 'pull_back')
  assert.equal(r.norm.pull2, 'pull_back')
  assert.equal(r.norm.push, 'push_in')
  assert.equal(r.norm.fixed, 'static')
  assert.equal(r.norm.follow, 'follow')
  assert.equal(r.norm.enumPull, 'pull_back')
})

test('插入镜模板不再硬编码缓速运镜', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/storyboard-audit-insertion.ts'), 'utf8')
  // 只看会进入产出数据的代码行，排除注释（注释里会引用禁用词作为说明）
  const code = src.split('\n').filter(line => !/^\s*(?:\*|\/\/|\/\*)/.test(line)).join('\n')
  const hits = code.match(/(?:缓慢|缓缓|慢慢|徐徐|渐缓|匀速|慢速)\s*(?:推进|推近|推镜|拉远|拉镜|后拉|横移|摇移|摇镜|移动|平移|环绕)/g) || []
  assert.equal(hits.length, 0, `插入镜模板仍含缓速运镜：${hits.join('、')}`)
})

test('提示词生成规则写明运镜用词限制', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/video-prompts.ts'), 'utf8')
  assert.match(src, /运镜用词只用：急推、快甩、跟拍、手持微晃、固定、切镜/)
  assert.match(src, /全片禁止「缓慢推进」「缓慢拉远」/)
})

test('审核规则注册了缓速运镜拦截', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/storyboard-audit-rules.ts'), 'utf8')
  assert.match(src, /'shot_slow_motion_banned'/)
  assert.match(src, /findSlowMotionWords/)
})
