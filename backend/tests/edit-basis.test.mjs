/**
 * 架构级回归：剪辑工作台的作业对象必须是「拼接成片」。
 *
 * 事故形态：从导出工作区点「剪辑工作台」时传入的是当前成片（kind=edit，剪辑产出）。
 * 旧逻辑直接按这个成片开工程，于是新建了一个单片段工程、丢掉原有剪辑结构，
 * 并把 episodes.edit_project_id 改指新工程 —— 导出与交付血缘立刻失配，
 * 状态机判定「未导出」，确认动作被门禁拦住。只打开工作台就把链路弄坏了。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const modelUrl = pathToFileURL(path.join(root, 'src/services/edit-basis-model.ts')).href
const { resolveBasisFilmId, isPassThroughPlan } = await import(modelUrl)

const concatFilm = { id: 32, kind: 'concat', sourceMergeId: null, exportId: null }
const editFilm = { id: 36, kind: 'edit', sourceMergeId: 32, exportId: 8 }

function lookup(overrides = {}) {
  const films = new Map([
    [32, { id: 32, episodeId: 63, mergedUrl: 'static/merged/32.mp4', deletedAt: null }],
    [36, { id: 36, episodeId: 63, mergedUrl: 'static/exports/8.mp4', deletedAt: null }],
  ])
  return {
    sourceFilm: id => films.get(id) ?? null,
    exportBasisFilm: () => null,
    ...overrides,
  }
}

test('拼接/混音成片本身就是作业对象，不做归一', () => {
  assert.equal(resolveBasisFilmId(63, concatFilm, lookup()), 32)
  assert.equal(resolveBasisFilmId(63, { id: 40, kind: 'mix' }, lookup()), 40)
})

test('剪辑产出归一到它的来源拼接成片，避免另开单片段工程', () => {
  assert.equal(resolveBasisFilmId(63, editFilm, lookup()), 32)
})

test('来源合片缺失或不可读时，退回该次导出所属工程的源成片', () => {
  const brokenSource = lookup({
    sourceFilm: () => ({ id: 32, episodeId: 63, mergedUrl: '', deletedAt: null }),
    exportBasisFilm: exportId => (exportId === 8 ? 32 : null),
  })
  assert.equal(resolveBasisFilmId(63, editFilm, brokenSource), 32)

  const deletedSource = lookup({
    sourceFilm: () => ({ id: 32, episodeId: 63, mergedUrl: 'x.mp4', deletedAt: '2026-12-01' }),
    exportBasisFilm: () => 32,
  })
  assert.equal(resolveBasisFilmId(63, editFilm, deletedSource), 32)
})

test('来源跨集不可用，不能拿别的集成片当作业对象', () => {
  const otherEpisode = lookup({
    sourceFilm: () => ({ id: 32, episodeId: 64, mergedUrl: 'x.mp4', deletedAt: null }),
    exportBasisFilm: () => null,
  })
  assert.equal(resolveBasisFilmId(63, editFilm, otherEpisode), 36)
})

test('完全追溯不到来源时保持原成片，不把可编辑成片判死', () => {
  const noTrace = lookup({ sourceFilm: () => null, exportBasisFilm: () => null })
  assert.equal(resolveBasisFilmId(63, editFilm, noTrace), 36)
  assert.equal(resolveBasisFilmId(63, { id: 99, kind: 'edit', exportId: 77 }, noTrace), 99)
})

test('整段直通：单片段满时长原速无留白才算，改过时间轴就不算', () => {
  const source = { kind: 'merge', id: 32, durationMs: 49326 }
  const clip = (over = {}) => ({ kind: 'video', source, sourceInMs: 0, sourceOutMs: 49326, speed: 1, gapBeforeMs: 0, ...over })
  assert.equal(isPassThroughPlan({ clips: [clip()] }, 32), true)
  // 裁掉片头
  assert.equal(isPassThroughPlan({ clips: [clip({ sourceInMs: 1200 })] }, 32), false)
  // 变速
  assert.equal(isPassThroughPlan({ clips: [clip({ speed: 1.5 })] }, 32), false)
  // 前置留白
  assert.equal(isPassThroughPlan({ clips: [clip({ gapBeforeMs: 300 })] }, 32), false)
  // 多片段
  assert.equal(isPassThroughPlan({ clips: [clip(), clip()] }, 32), false)
  // 不是同一个源成片
  assert.equal(isPassThroughPlan({ clips: [clip()] }, 99), false)
  assert.equal(isPassThroughPlan({ clips: [clip()] }, null), false)
})
