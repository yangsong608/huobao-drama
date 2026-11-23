import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { ffmpeg } from '../src/utils/ffmpeg.js'
import { mergeStoryboardSlices, trimStoryboardSlice } from '../src/services/ffmpeg-merge.js'

const require = createRequire(import.meta.url)
const ffmpegBin: string = process.env.FFMPEG_BIN || require('ffmpeg-static') || 'ffmpeg'

function makeClip(file: string, seconds: number, freq = 440) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  execFileSync(ffmpegBin, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=size=320x240:rate=24:duration=${seconds}`,
    '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${seconds}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000',
    '-shortest', file,
  ])
}

function probeSeconds(file: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(file, (err: Error | null, metadata: { format?: { duration?: string } }) => {
      if (err) return reject(err)
      resolve(Number(metadata?.format?.duration || 0))
    })
  })
}

test('两段切片按 timelineSeconds 裁剪并以 seamless 缝合，时长扣除 160ms 接缝', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-merge-'))
  try {
    const s1 = path.join(dir, 'slice-1.mp4')
    const s2 = path.join(dir, 'slice-2.mp4')
    makeClip(s1, 2.0, 440)
    makeClip(s2, 3.0, 660)
    const out = path.join(dir, 'merged.mp4')
    const result = await mergeStoryboardSlices([
      { path: s1, timelineSeconds: 1.2, seam: 'none' },
      { path: s2, timelineSeconds: 2.2, seam: 'seamless' },
    ], out)
    assert.deepEqual(result, { requested: 'seamless', actual: 'seamless', fallback: false, reason: null })
    assert.ok(fs.existsSync(out), '合并输出应存在')
    const duration = await probeSeconds(out)
    // 1.2 + 2.2 - 0.16 ≈ 3.24s
    assert.ok(Math.abs(duration - 3.24) < 0.3, `合并时长应约 3.24s，实际 ${duration}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('silent 模式跳过音轨缝合，直接拼接且去掉音轨', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-merge-silent-'))
  try {
    const s1 = path.join(dir, 'slice-1.mp4')
    const s2 = path.join(dir, 'slice-2.mp4')
    makeClip(s1, 1.5, 440)
    makeClip(s2, 1.5, 660)
    const out = path.join(dir, 'merged-silent.mp4')
    const result = await mergeStoryboardSlices([
      { path: s1, timelineSeconds: 1.2, seam: 'none' },
      { path: s2, timelineSeconds: 1.2, seam: 'seamless' },
    ], out, { audioMode: 'silent' })
    assert.deepEqual(result, { requested: 'seamless', actual: 'cut', fallback: true, reason: 'silent_audio_mode' })
    assert.ok(fs.existsSync(out))
    const duration = await probeSeconds(out)
    // silent 走硬切 concat：1.2 + 1.2 = 2.4s
    assert.ok(Math.abs(duration - 2.4) < 0.3, `静音合并时长应约 2.4s，实际 ${duration}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('单段切片直接输出，不做转场缝合', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-merge-single-'))
  try {
    const s1 = path.join(dir, 'slice-1.mp4')
    makeClip(s1, 2.0, 440)
    const out = path.join(dir, 'merged-single.mp4')
    const result = await mergeStoryboardSlices([{ path: s1, timelineSeconds: 1.5, seam: 'none' }], out)
    assert.deepEqual(result, { requested: 'none', actual: 'none', fallback: false, reason: null })
    assert.ok(fs.existsSync(out))
    const duration = await probeSeconds(out)
    assert.ok(Math.abs(duration - 1.5) < 0.3, `单段输出时长应约 1.5s，实际 ${duration}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('续段参考帧使用与合片相同的 timeline 裁切媒体', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-timeline-boundary-'))
  try {
    const generated = path.join(dir, 'generated-4s.mp4')
    const prepared = path.join(dir, 'timeline-2s.mp4')
    const output = path.join(dir, 'merged-2s.mp4')
    makeClip(generated, 4.0, 550)
    await trimStoryboardSlice(generated, prepared, 2.0)
    const preparedDuration = await probeSeconds(prepared)
    assert.ok(Math.abs(preparedDuration - 2.0) < 0.2, `规范化切片应约 2 秒，实际 ${preparedDuration}`)

    await mergeStoryboardSlices([
      { path: prepared, timelineSeconds: 2.0, seam: 'none', pretrimmed: true },
    ], output)
    const outputDuration = await probeSeconds(output)
    assert.ok(Math.abs(outputDuration - preparedDuration) < 0.2,
      `合片应消费规范化切片边界，准备时长 ${preparedDuration}，输出 ${outputDuration}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function makeColorClip(file: string, color: string, fps: number, audio: 'none' | 'zero' | 'tone') {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=160x120:r=${fps}:d=1`]
  if (audio !== 'none') args.push('-f', 'lavfi', '-i', audio === 'zero' ? 'anullsrc=r=48000:cl=stereo' : 'sine=frequency=660:sample_rate=48000:duration=1')
  args.push('-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p')
  if (audio !== 'none') args.push('-c:a', 'aac', '-ar', '48000')
  args.push(file)
  execFileSync(ffmpegBin, args)
}
function pixelAt(file: string, seconds: number) {
  const data = execFileSync(ffmpegBin, ['-hide_banner', '-loglevel', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  return [...data]
}
for (const [label, firstAudio, secondAudio, firstFps, secondFps] of [
  ['两段无音轨', 'none', 'none', 25, 25],
  ['两段已有全静音轨', 'zero', 'zero', 25, 25],
  ['一有一无音轨', 'tone', 'none', 24, 30],
  ['两段正常音轨且帧率不同', 'tone', 'tone', 24, 25],
] as const) {
  test(`${label}仍执行seamless画面淡化而非硬切`, async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-seam-pixels-'))
    try {
      const red = path.join(dir, 'red.mp4'), blue = path.join(dir, 'blue.mp4'), out = path.join(dir, 'out.mp4')
      makeColorClip(red, 'red', firstFps, firstAudio)
      makeColorClip(blue, 'blue', secondFps, secondAudio)
      const result = await mergeStoryboardSlices([{ path: red, timelineSeconds: 1, seam: 'none' }, { path: blue, timelineSeconds: 1, seam: 'seamless' }], out)
      assert.deepEqual(result, { requested: 'seamless', actual: 'seamless', fallback: false, reason: null })
      const before = pixelAt(out, 0.4), seam = pixelAt(out, 0.93), after = pixelAt(out, 1.3)
      assert.ok(before[0] > 200 && before[2] < 20, `前段应为红色: ${before}`)
      assert.ok(after[2] > 200 && after[0] < 20, `后段应为蓝色: ${after}`)
      assert.ok(seam[0] > 25 && seam[2] > 25, `接缝应同时包含红蓝，硬切不能通过: ${seam}`)
      const metadata = await new Promise<any>((resolve, reject) => ffmpeg.ffprobe(out, (err, data) => err ? reject(err) : resolve(data)))
      assert.ok(metadata.streams.some((s: any) => s.codec_type === 'audio'))
      const stats = spawnSync(ffmpegBin, ['-hide_banner','-i',out,'-vn','-af','astats=metadata=0:reset=0','-f','null','-'], {encoding:'utf8'})
      assert.equal(stats.status, 0, stats.stderr)
      assert.doesNotMatch(stats.stderr, /Number of (?:NaNs|Infs): [1-9]/)
      if (firstAudio !== 'tone' && secondAudio !== 'tone') assert.match(stats.stderr, /Peak level dB: -inf/)
      else assert.match(stats.stderr, /Peak level dB: -?\d/)
      t.diagnostic(JSON.stringify({ label, firstFps, secondFps, before, seam, after,
        outputSeconds: metadata.format.duration, audioProbeExit: stats.status, audioStats: stats.stderr }))
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
}

test('转场滤镜失败返回真实硬切降级，保留可恢复输入', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-fallback-'))
  try {
    const red = path.join(dir, 'red.mp4'), blue = path.join(dir, 'blue.mp4'), out = path.join(dir, 'out.mp4')
    makeColorClip(red, 'red', 25, 'tone')
    makeColorClip(blue, 'blue', 25, 'tone')
    const originalFilter = ffmpeg.prototype.complexFilter
  t.mock.method(ffmpeg.prototype, 'complexFilter', function (...args: any[]) {
    if (JSON.stringify(args).includes('xfade=')) throw new Error('injected transition filter failure')
    return originalFilter.apply(this, args)
  })
    const result = await mergeStoryboardSlices([
      { path: red, timelineSeconds: 1, seam: 'none', pretrimmed: true },
      { path: blue, timelineSeconds: 1, seam: 'seamless', pretrimmed: true },
    ], out)
    assert.deepEqual(result, { requested: 'seamless', actual: 'cut', fallback: true, reason: 'transition_failed' })
    assert.ok(pixelAt(out, 0.93)[0] > 200, '回退实际应为硬切')
    assert.ok(fs.existsSync(red) && fs.existsSync(blue))
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
