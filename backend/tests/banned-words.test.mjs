/**
 * 违规词汇检查回归测试
 *
 * 守住【每个镜头固定格式 · 违规词汇】：检查本镜对白里是否出现网络不良敏感词，
 * 有则列出具体词汇，无则写「无」。台词必须一字不改，所以只标注不改写。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsxCli = path.join(here, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const modUrl = pathToFileURL(path.join(here, 'src/services/banned-words.ts')).href
const tmp = path.join(here, 'tests', `.tmp-banned-${Date.now()}.ts`)

fs.writeFileSync(tmp, `
  import { findBannedWords, hasBannedWord, bannedWordList, formatBannedWordsField, BANNED_WORDS } from '${modUrl}';

  const out = {
    // 命中
    wocao: findBannedWords(['卧槽，这也行？']),
    multi: bannedWordList(['卧槽，你他妈别过来', '我靠，真的假的']),
    // 分隔符绕过
    spaced: hasBannedWord(['卧 槽']),
    dashed: hasBannedWord(['卧-槽']),
    upper: hasBannedWord(['TMD']),
    // 干净台词不误判
    clean: hasBannedWord(['你倒替我把主意拿了。', '省弹随你——我就问一句']),
    // 普通口语不在词表
    mild: hasBannedWord(['我去看看情况', '这事儿靠谱', '你别扯别的']),
    // 展示格式
    fieldClean: formatBannedWordsField(['你倒替我把主意拿了。']),
    fieldHit: formatBannedWordsField(['卧槽', '我靠！']),
    // 行号与原文
    lineIndex: findBannedWords(['干净的句子', '我靠，第二句']),
    wordCount: BANNED_WORDS.length,
    empty: hasBannedWord([]),
    nullLine: hasBannedWord([null, undefined, '', '   ']),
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

test('检出网络不良敏感词', () => {
  assert.equal(r.wocao.length, 1)
  assert.equal(r.wocao[0].word, '卧槽')
  assert.equal(r.wocao[0].lineIndex, 0)
  assert.equal(r.wocao[0].line, '卧槽，这也行？')
})

test('多句多个违规词去重列出', () => {
  assert.deepEqual(r.multi.sort(), ['卧槽', '他妈', '我靠'].sort())
})

test('空格与分隔符不能绕过检查', () => {
  assert.equal(r.spaced, true, '「卧 槽」应被检出')
  assert.equal(r.dashed, true, '「卧-槽」应被检出')
  assert.equal(r.upper, true, '大小写应归一化')
})

test('干净台词不误判', () => {
  assert.equal(r.clean, false)
})

test('普通口语不在违规词表内', () => {
  assert.equal(r.mild, false, '「我去看看」「靠谱」「扯别的」不是违规词')
})

test('【违规词汇】字段格式：无则写「无」，有则列出', () => {
  assert.equal(r.fieldClean, '无')
  assert.equal(r.fieldHit, '有："卧槽"、"我靠"')
})

test('命中带行号与原文，便于审核定位', () => {
  assert.equal(r.lineIndex.length, 1)
  assert.equal(r.lineIndex[0].lineIndex, 1)
  assert.equal(r.lineIndex[0].line, '我靠，第二句')
})

test('空输入不报错', () => {
  assert.equal(r.empty, false)
  assert.equal(r.nullLine, false)
})

test('词表覆盖三类：粗口、网络口头禅、侮辱蔑称', () => {
  assert.ok(r.wordCount >= 30, `词表应有足够覆盖，当前 ${r.wordCount}`)
})

test('审核规则注册了违规词汇检查', () => {
  const src = fs.readFileSync(path.join(here, 'src/services/storyboard-audit-rules.ts'), 'utf8')
  assert.match(src, /'dialogue_banned_word'/)
  assert.match(src, /findBannedWords/)
  assert.match(src, /bannedWordList/)
})

test('上下文相关词：感叹用法判违规，正常动词用法放行', async () => {
  const { execFileSync: run } = await import('node:child_process')
  const { pathToFileURL: toUrl } = await import('node:url')
  const probe = path.join(here, 'tests', `.tmp-banned-ctx-${Date.now()}.ts`)
  fs.writeFileSync(probe, `
    import { hasBannedWord, bannedWordList } from '${modUrl}';
    console.log(JSON.stringify({
      // 感叹脏话 → 违规
      exclaim1: hasBannedWord(['我去，这也行？']),
      exclaim2: hasBannedWord(['我靠！']),
      exclaim3: bannedWordList(['我去，真没想到']),
      // 正常动词/口语 → 放行
      normal1: hasBannedWord(['我去看看情况']),
      normal2: hasBannedWord(['我靠着他的肩睡着了']),
      normal3: hasBannedWord(['这事儿靠谱']),
      normal4: hasBannedWord(['你别扯别的']),
    }));
  `)
  let out
  try {
    out = JSON.parse(run(process.execPath, [tsxCli, probe], { encoding: 'utf8' }).trim().split('\n').pop())
  } finally {
    fs.unlinkSync(probe)
  }
  assert.equal(out.exclaim1, true, '「我去，这也行？」是感叹脏话')
  assert.equal(out.exclaim2, true, '「我靠！」是感叹脏话')
  assert.ok(out.exclaim3.includes('我去'))
  assert.equal(out.normal1, false, '「我去看看情况」是正常口语')
  assert.equal(out.normal2, false, '「我靠着他的肩」是正常动词')
  assert.equal(out.normal3, false)
  assert.equal(out.normal4, false)
})
