import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSegmentRewriteBrief,
  mapShotsToSegments,
  normalizeSegmentKey,
  parseScriptSegments,
  replaceScriptSegment,
  type SegmentShot,
} from '../src/services/script-segments.js'

const SCRIPT = `# 第一集

## S01 | 内景 · 317宿舍 | 清晨

△ 赵一鸣抱着电脑坐在床上。

赵一鸣（念屏幕）：星火社，性价比二星。

## S02 | 内景 · 412宿舍 | 清晨

△ 同时：林知夏在镜前扎头发；许棠往包里塞电池；王珊举着须知站在门口；陆小满最后冲出来。

林知夏（对着镜子）：你们去哪个社团？

## S03 | 外景 · 操场招新区 | 上午

△ 太阳把地砖晒得发白。`

function shot(overrides: Partial<SegmentShot>): SegmentShot {
  return {
    storyboard_id: 1,
    storyboard_number: 1,
    title: '',
    description: '',
    scene_id: null,
    duration: 6,
    status: 'pending',
    validation_status: null,
    source_excerpt: '',
    source_missing: false,
    segment_key: null,
    segment_inferred: false,
    ...overrides,
  }
}

test('parseScriptSegments keeps scene keys, metadata and exact bodies', () => {
  const segments = parseScriptSegments(SCRIPT)
  assert.deepEqual(segments.map(segment => segment.key), ['S01', 'S02', 'S03'])
  assert.equal(segments[0].sceneType, '内景')
  assert.equal(segments[0].location, '317宿舍')
  assert.equal(segments[0].time, '清晨')
  assert.match(segments[1].text, /^## S02 \| 内景 · 412宿舍 \| 清晨/)
  assert.match(segments[1].body, /△ 同时/)
  assert.equal(segments[0].start, SCRIPT.indexOf('## S01'))
})

test('normalizeSegmentKey accepts compact and full-width variants', () => {
  assert.equal(normalizeSegmentKey('S2'), 'S02')
  assert.equal(normalizeSegmentKey('s 02'), 'S02')
  assert.equal(normalizeSegmentKey('第3场'), '第3场')
})

test('replaceScriptSegment only replaces the target scene', () => {
  const next = `## S02 | 内景 · 412宿舍 | 清晨

△ 同时：林知夏在镜前扎头发；许棠装电池；王珊举着须知；陆小满冲出宿舍。

林知夏（对着镜子）：你们去哪个社团？`
  const result = replaceScriptSegment(SCRIPT, 'S02', next)
  assert.match(result.script, /## S01 \| 内景 · 317宿舍 \| 清晨[\s\S]*赵一鸣（念屏幕）：星火社/)
  assert.match(result.script, /## S02 \| 内景 · 412宿舍 \| 清晨[\s\S]*△ 同时：/)
  assert.match(result.script, /## S03 \| 外景 · 操场招新区 \| 上午[\s\S]*△ 太阳把地砖晒得发白/)
  assert.equal((result.script.match(/## S02/g) || []).length, 1)
})

test('replaceScriptSegment rejects missing, mismatched and multi-scene content', () => {
  assert.throws(() => replaceScriptSegment(SCRIPT, 'S09', '## S09 | 内景 · 未知 | 夜\n\n△ 内容。'), /不存在 S09/)
  assert.throws(
    () => replaceScriptSegment(SCRIPT, 'S02', '## S03 | 外景 · 操场招新区 | 上午\n\n△ 内容。'),
    /目标场次不一致/,
  )
  assert.throws(
    () => replaceScriptSegment(SCRIPT, 'S02', '## S02 | 内景 · 412宿舍 | 清晨\n\n△ 内容。\n\n## S03 | 外景 · 操场 | 上午\n\n△ 内容。'),
    /只能返回一个场次/,
  )
})

test('mapShotsToSegments maps by source excerpt and marks stale mappings', () => {
  const segments = parseScriptSegments(SCRIPT)
  const shots = [
    shot({ storyboard_id: 11, storyboard_number: 1, source_excerpt: '△ 赵一鸣抱着电脑坐在床上。' }),
    shot({ storyboard_id: 12, storyboard_number: 2, source_excerpt: '△ 同时：林知夏在镜前扎头发；许棠往包里塞电池；王珊举着须知站在门口；陆小满最后冲出来。' }),
    shot({ storyboard_id: 13, storyboard_number: 3, source_excerpt: '' }),
    shot({ storyboard_id: 14, storyboard_number: 4, source_excerpt: '这一段已经不在当前剧本里。' }),
    shot({ storyboard_id: 15, storyboard_number: 5, source_excerpt: '△ 太阳把地砖晒得发白。' }),
  ]
  const result = mapShotsToSegments(SCRIPT, segments, shots)
  assert.equal(shots[0].segment_key, 'S01')
  assert.equal(shots[1].segment_key, 'S02')
  assert.equal(shots[2].segment_key, 'S02')
  assert.equal(shots[2].segment_inferred, true)
  assert.equal(shots[3].segment_key, 'S02')
  assert.equal(shots[3].segment_inferred, true)
  assert.equal(shots[4].segment_key, 'S03')
  assert.equal(result.byKey.get('S02')?.length, 3)
  assert.equal(result.unassigned.length, 0)
  assert.equal(result.stale.has('S02'), true)
})

test('buildSegmentRewriteBrief contains directory, target and locked save tool', () => {
  const brief = buildSegmentRewriteBrief(SCRIPT, 'S02', '保持群像并行。')
  assert.equal(brief.key, 'S02')
  assert.match(brief.message, /只重写目标场次/)
  assert.match(brief.message, /- S01｜/)
  assert.match(brief.message, /- S02｜/)
  assert.match(brief.message, /目标场次当前稿（S02）/)
  assert.match(brief.message, /save_script_segment/)
  assert.match(brief.message, /禁止调用 save_script/)
  assert.match(brief.message, /保持群像并行/)
})
