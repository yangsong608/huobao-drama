// Isolated synthetic media; no real provider or production DB.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-recheck-media-'))
process.env.HUOBAO_DATA_DIR = root
process.env.SQLITE_PATH = path.join(root, 'audit.sqlite3')
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
const { ffmpeg, resolveFfmpegSuite } = await import('../../../../backend/src/utils/ffmpeg.ts')
const { mergeStoryboardSlices } = await import('../../../../backend/src/services/ffmpeg-merge.ts')
const { db } = await import('../../../../backend/src/db/index.ts')
const binary = resolveFfmpegSuite().ffmpeg.path
const errors = []
const commands = []
const transitionArgs = []
const emit = ffmpeg.prototype.emit
ffmpeg.prototype.emit = function(event, ...args) {
  if (event === 'error') errors.push({ message: args[0]?.message, stderr: args[2] })
  if (event === 'start') {
    commands.push(args[0].replaceAll(root, '<TEMP>'))
    const argv = this._getArguments()
    if (argv.includes('-filter_complex')) transitionArgs.push([...argv])
  }
  return emit.call(this, event, ...args)
}
try {
  const inputs = [path.join(root, 'a.mp4'), path.join(root, 'b.mp4')]
  inputs.forEach((file, i) => execFileSync(binary, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=320x240:rate=24:duration=${i ? 3 : 2}`, '-f', 'lavfi', '-i', `sine=frequency=${i ? 660 : 440}:duration=${i ? 3 : 2}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '48000', '-shortest', file]))
  const output = path.join(root, 'out.mp4')
  const result = await mergeStoryboardSlices(inputs.map((file, i) => ({ path: file, timelineSeconds: i ? 2.2 : 1.2, seam: i ? 'seamless' : 'none' })), output)
  const metadata = await new Promise((resolve, reject) => ffmpeg.ffprobe(output, (err, data) => err ? reject(err) : resolve(data)))
  const duration = Number(metadata.format.duration)
  assert.equal(result, undefined)
  assert.ok(Math.abs(duration - 3.24) < 0.3, 'Existing duration assertion accepts this output')
  const audioSuccess = { duration, errors: structuredClone(errors), commands: [...commands] }
  errors.length = 0
  commands.length = 0
  const silentInputs = inputs.map((file, i) => path.join(root, `silent-${i}.mp4`))
  silentInputs.forEach(file => execFileSync(binary, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=2:r=25', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]))
  const silentOutput = path.join(root, 'filled-audio.mp4')
  await mergeStoryboardSlices(silentInputs.map((file, i) => ({ path: file, timelineSeconds: 1, seam: i ? 'seamless' : 'none' })), silentOutput)
  const silentMetadata = await new Promise((resolve, reject) => ffmpeg.ffprobe(silentOutput, (err, data) => err ? reject(err) : resolve(data)))
  // Work files are cleaned by mergeStoryboardSlices; replay using the original
  // no-audio sources with independently muxed silence, then isolate loudnorm.
  const replayInputs = silentInputs.map((file, i) => path.join(root, `replay-${i}.mp4`))
  replayInputs.forEach((file, i) => execFileSync(binary, ['-hide_banner','-loglevel','error','-y','-i',silentInputs[i],'-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','1','-c:v','copy','-c:a','aac',file]))
  const replayArgs = [...transitionArgs.at(-1)]
  const filterIndex = replayArgs.indexOf('-filter_complex') + 1
  let inputIndex = 0
  for (let i=0;i<replayArgs.length;i++) if(replayArgs[i]==='-i') replayArgs[i+1]=replayInputs[inputIndex++]
  replayArgs[replayArgs.length-1] = path.join(root,'without-loudnorm.mp4')
  let replayWithLoudnorm
  try { execFileSync(binary, ['-hide_banner','-loglevel','error',...replayArgs], {stdio:'pipe'}); replayWithLoudnorm = {exitCode:0} }
  catch(error) { replayWithLoudnorm = {exitCode:error.status, stderr:String(error.stderr).replaceAll(root,'<TEMP>')} }
  replayArgs[filterIndex] = replayArgs[filterIndex].replace('loudnorm=I=-16.5:TP=-3.0:LRA=11','anull')
  execFileSync(binary, ['-hide_banner','-loglevel','error',...replayArgs])
  const withoutLoudnorm = await new Promise((resolve,reject)=>ffmpeg.ffprobe(replayArgs.at(-1),(err,data)=>err?reject(err):resolve(data)))
  console.log('RECHECK_RESULT=' + JSON.stringify({ replayWithLoudnorm, withoutLoudnormDuration: Number(withoutLoudnorm.format.duration), audioSuccess, noAudioSource: { duration: Number(silentMetadata.format.duration) }, version: execFileSync(binary, ['-version'], { encoding: 'utf8' }).split('\n')[0], duration, requestedDuration: 3.24, hardCutDuration: 3.4, existingTolerance: 0.3, errors: errors.map(e => ({ ...e, stderr: e.stderr?.replaceAll(root, '<TEMP>') })), commands }, null, 2))
} finally {
  ffmpeg.prototype.emit = emit
  db.$client.close()
  fs.rmSync(root, { recursive: true, force: true })
}
