/**
 * 语速口径统一回归测试
 *
 * 守住【时长建议】：对白时长计算控制在 4 个字 1 秒，严格按对白字数计算，禁止压缩对白。
 * 重点防两件事：①语速被改回更快的值（等于压缩对白）；②多口径并存导致
 * "计划层按一个语速排镜、审计层按另一个语速判装不下"。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const timingUrl = pathToFileURL(path.join(here, 'src/services/dialogue-timing.ts')).href
const sheetUrl = pathToFileURL(path.join(here, 'src/services/dialogue-sheet-model.ts')).href
const auditUrl = pathToFileURL(path.join(here, 'src/services/storyboard-audit-rules.ts')).href
const tmp = path.join(here, 'tests', `.tmp-speed-${Date.now()}.ts`)

fs.writeFileSync(tmp, `
  import { DIALOGUE_CHARS_PER_SECOND, DIALOGUE_LINE_PAUSE_SECONDS, DIALOGUE_LATIN_WORDS_PER_SECOND, speechTextChars } from '${timingUrl}';
  import { estimateSpeechMs } from '${sheetUrl}';
  import { CHARS_PER_SECOND } from '${auditUrl}';

  const out = {
    rate: DIALOGUE_CHARS_PER_SECOND,
    pause: DIALOGUE_LINE_PAUSE_SECONDS,
    latin: DIALOGUE_LATIN_WORDS_PER_SECOND,
    auditRate: CHARS_PER_SECOND,
    // 10 个汉字 = 2.5 秒
    ten: estimateSpeechMs('一二三四五六七八九十', 1),
    // 40 个汉字 = 10 秒
    forty: estimateSpeechMs('一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十', 1),
    // 标点不计
    punctuation: speechTextChars('你倒替我把主意拿了。'),
    // 语速加倍 → 时长减半
    fast: estimateSpeechMs('一二三四五六七八九十', 2),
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

test('语速为 4 字/秒（不得改回更快的值，否则等于压缩对白）', () => {
  assert.equal(r.rate, 4, '中文语速必须是 4 字/秒')
  assert.equal(r.pause, 0.25, '计划期停顿预算保持 0.25 秒')
  assert.equal(r.latin, 2.6, '拉丁词折算保持 2.6 词/秒')
})

test('口播时长严格按 4 字/秒计算', () => {
  assert.equal(r.ten, 2500, '10 个汉字应为 2.5 秒')
  assert.equal(r.forty, 10000, '40 个汉字应为 10 秒')
  assert.equal(r.fast, 1250, '语速加倍时时长减半')
})

test('标点不计入语速估算', () => {
  assert.equal(r.punctuation, 9, '「你倒替我把主意拿了。」去标点后 9 字')
})

test('审计层与计划层语速同源（禁止多口径并存）', () => {
  assert.equal(r.auditRate, r.rate, 'storyboard-audit-rules 的 CHARS_PER_SECOND 必须取自 dialogue-timing')
})

test('全仓不再有硬编码的对白语速', () => {
  const servicesDir = path.join(here, 'src/services')
  const offenders = []
  for (const name of fs.readdirSync(servicesDir)) {
    if (!name.endsWith('.ts')) continue
    const src = fs.readFileSync(path.join(servicesDir, name), 'utf8')
    const code = src.split('\n').filter(line => !/^\s*(?:\*|\/\/|\/\*)/.test(line)).join('\n')
    // 字面 4.6 语速
    if (/cjk\s*\/\s*4\.6|CHARS_PER_SECOND\s*=\s*4\.6/.test(code)) offenders.push(`${name}: 4.6`)
    // 字面 /4 语速（应引用常量）
    if (/length\s*\/\s*4\s*[+)]/.test(code)) offenders.push(`${name}: 字面 /4`)
  }
  assert.deepEqual(offenders, [], `仍有硬编码语速：${offenders.join('、')}`)
})

test('motion-plan 的图文动画语速与对白语速互不干扰', () => {
  // 图文动画不是对白，独立口径，不纳入统一
  const src = fs.readFileSync(path.join(here, 'src/services/motion-plan.ts'), 'utf8')
  assert.match(src, /CHARS_PER_SECOND = 4\.5/)
  assert.ok(!src.includes('dialogue-timing'), 'motion-plan 不应引用对白语速')
})
