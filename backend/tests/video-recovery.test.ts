import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { eq } from 'drizzle-orm'

// Isolated DB/storage; never read or modify user tasks/configurations.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'huobao-recovery-'))
process.env.SQLITE_PATH = path.join(root, 'tasks.sqlite3')
process.env.HUOBAO_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'
process.env.FFMPEG_BIN = '/usr/bin/false'
process.env.FFPROBE_BIN = '/usr/bin/false'
const { db, schema } = await import('../src/db/index.ts')
const { generateVideo, handleVideoComplete, recoverVideoTask, resumeInterruptedTasks } = await import('../src/services/generation.ts')
const { withProviderSlot } = await import('../src/services/provider-concurrency.ts')
const beatPlan = await import('../src/services/beat-shot-plan.ts')
const planDocument = await import('../src/services/storyboard-plan-document.ts')
const tasksRoute = (await import('../src/routes/tasks.ts')).default
let submissionCount = 0, downloads = 0, recoveryCalls = 0, available = false, brokenResponse = false
const video = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypisom'), Buffer.alloc(32)])
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url?.endsWith('/recover')) { recoveryCalls++; res.end('{}'); return }
  if (req.url?.startsWith('/v2/query/')) { res.end(JSON.stringify({ task: { id:'upstream-1', status:'succeeded', duration:12, content:{url:base+'/content'} } })); return }
  if (req.url === '/expired') { res.writeHead(403).end(); return }
  if (req.method === 'POST' && brokenResponse) { submissionCount++; res.setHeader('X-Firemux-Task-Id','gateway-known'); res.end('{invalid'); return }
  if (req.method === 'POST') { submissionCount++; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ task: { id:'upstream-1', status:'succeeded', duration:12, content:{url:base+'/content'} } })); return }
  downloads++
  if (!available) { res.writeHead(404).end(); return }
  res.end(video)
})
await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
const base = `http://127.0.0.1:${(server.address() as any).port}`
const ts = new Date().toISOString()
const config = db.insert(schema.aiServiceConfigs).values({ serviceType:'video', provider:'minimax', name:'test', baseUrl:base, apiKey:'test-secret', model:'["MiniMax-H3"]', createdAt:ts, updatedAt:ts }).returning().get()
const sb = db.insert(schema.storyboards).values({ episodeId:1,storyboardNumber:1,createdAt:ts,updatedAt:ts }).returning().get()
const row = (id:number) => db.select().from(schema.sysTask).where(eq(schema.sysTask.id,id)).get()!
async function waitFor(id:number, status:string) {
  const deadline=Date.now()+15000
  while(Date.now()<deadline) { if(row(id).status===status) return row(id); await new Promise(r=>setTimeout(r,10)) }
  assert.fail(`Task ${id} did not reach ${status}: ${JSON.stringify(row(id))}`)
}

test('failed download preserves completed upstream result; concurrent recovery does not generate again', async () => {
  const attempts=await Promise.allSettled([0,1].map(()=>generateVideo({storyboardId:sb.id,prompt:'test',configId:config.id,duration:6})))
  assert.equal(attempts.filter(r=>r.status==='rejected').length,1)
  const id=(attempts.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<number>).value
  const failed=await waitFor(id,'failed')
  assert.equal(failed.taskId,'upstream-1'); assert.equal(failed.resultUrl,base+'/content')
  assert.equal(failed.stage,'downloading'); assert.equal(failed.errorCode,'delivery_failed')
  assert.equal(failed.configId,config.id)
  assert.equal(submissionCount,1)
  const blocked=await tasksRoute.request('/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'video',storyboard_id:sb.id,prompt:'again'})})
  assert.equal(blocked.status,400)
  available=true
  await Promise.all([recoverVideoTask(id),recoverVideoTask(id),recoverVideoTask(id)])
  const completed=await waitFor(id,'completed')
  assert.equal(completed.localPath,`static/videos/task-${id}.mp4`)
  assert.equal(submissionCount,1); assert.equal(downloads,2)
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id,sb.id)).get()!.duration,12)
  const diagnostics=await tasksRoute.request(`/${id}/diagnostics`)
  const data=await diagnostics.text()
  assert.doesNotMatch(data,/test-secret|127\.0\.0\.1|\/content/)
})

test('video completion keeps the planned storyboard duration instead of overwriting it with the media duration',async()=>{
  const planned=db.insert(schema.storyboards).values({ episodeId:1,storyboardNumber:2,duration:6,createdAt:ts,updatedAt:ts }).returning().get()
  const id=await generateVideo({storyboardId:planned.id,prompt:'test',configId:config.id,duration:6})
  const completed=await waitFor(id,'completed')
  assert.equal(completed.status,'completed')
  const written=db.select().from(schema.storyboards).where(eq(schema.storyboards.id,planned.id)).get()!
  assert.equal(written.duration,6)
  assert.equal(written.videoUrl,`static/videos/task-${id}.mp4`)
})

test('submitted video result is not attached to a storyboard whose V3 lineage became stale', async () => {
  available = true
  const staleShot = db.insert(schema.storyboards).values({
    episodeId: 1, storyboardNumber: 3, planKind: 'v3', planId: null,
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  const task = db.insert(schema.sysTask).values({
    type: 'video', storyboardId: staleShot.id, provider: 'minimax',
    resultUrl: base + '/content', status: 'processing', params: '{}',
    createdAt: ts, updatedAt: ts,
  }).returning().get()

  await handleVideoComplete(task, base + '/content', 12)

  const failed = row(task.id)
  const storyboard = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, staleShot.id)).get()!
  assert.equal(failed.status, 'failed')
  assert.equal(failed.errorCode, 'plan_stale')
  assert.equal(storyboard.videoUrl, null)
})

test('queued whole-episode Comfy task rechecks every V3 shot before provider submission', async () => {
  const script = '## S01 | 内景 · 饭馆 | 日\n\n甲：不要再等了。\n\n乙：我知道。'
  const drama = db.insert(schema.dramas).values({ title: '整集 lineage', createdAt: ts, updatedAt: ts }).returning().get()
  const episode = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: '第1集', content: script, scriptContent: script,
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  const document = planDocument.buildPlanDocument(beatPlan.buildBeatSheet({ script, characters: [{ name: '甲' }, { name: '乙' }] }))
  Object.assign(document.source, {
    episodeId: episode.id,
    dramaId: drama.id,
    scriptHash: planDocument.scriptFingerprint(script),
  })
  const plan = db.insert(schema.storyboardV2Plans).values({
    episodeId: episode.id, dramaId: drama.id, planKind: 'v3', version: 1, status: 'confirmed',
    planJson: JSON.stringify(document), issuesJson: '[]', confirmedAt: ts, createdAt: ts, updatedAt: ts,
  }).returning().get()
  const shot = db.insert(schema.storyboards).values({
    episodeId: episode.id, storyboardNumber: 1, planId: plan.id, planKind: 'v3', planVersion: 1,
    contractVersion: 1, createdAt: ts, updatedAt: ts,
  }).returning().get()

  const comfyConfig = db.insert(schema.aiServiceConfigs).values({
    serviceType: 'video', provider: 'comfyui', name: 'queued-comfy', baseUrl: base,
    apiKey: 'test-secret', model: JSON.stringify(['h3-test']), createdAt: ts, updatedAt: ts,
  }).returning().get()
  let releaseSlot!: () => void
  const heldSlot = withProviderSlot('video', { id: comfyConfig.id }, () => new Promise<void>(resolve => { releaseSlot = resolve }))
  try {
    await new Promise(resolve => setImmediate(resolve))
    const beforeSubmissions = submissionCount
    const taskId = await generateVideo({
      episodeId: episode.id,
      dramaId: drama.id,
      prompt: 'whole episode',
      configId: comfyConfig.id,
      duration: 6,
      comfyTimeline: {
        timelineData: {}, node: '1', input: 'timeline_data', segmentStoryboardIds: [shot.id],
        workflow: { '1': { class_type: 'TestTimeline', inputs: { timeline_data: null } } },
      },
    })
    db.update(schema.episodes).set({ scriptContent: `${script}\n\n甲转身离开。` }).where(eq(schema.episodes.id, episode.id)).run()
    releaseSlot()
    const failed = await waitFor(taskId, 'failed')
    assert.equal(failed.errorCode, 'plan_stale')
    assert.equal(submissionCount, beforeSubmissions)
  } finally {
    releaseSlot?.()
    await heldSlot
  }
})

test('restart resumes persisted results, leaves unknown submissions for manual review, and does not overwrite newer videos',async()=>{
  const submissionsBefore=submissionCount
  const older=db.insert(schema.sysTask).values({type:'video',storyboardId:sb.id,provider:'minimax',resultUrl:base+'/content',status:'processing',params:'{"resultDuration":9}',createdAt:ts,updatedAt:ts}).returning().get()
  const latest=db.insert(schema.sysTask).values({type:'video',storyboardId:sb.id,status:'completed',createdAt:ts,updatedAt:ts}).returning().get()
  db.update(schema.storyboards).set({videoUrl:'static/videos/newer.mp4'}).where(eq(schema.storyboards.id,sb.id)).run()
  const unknown=db.insert(schema.sysTask).values({type:'video',status:'processing',createdAt:ts,updatedAt:ts}).returning().get()
  await resumeInterruptedTasks()
  await waitFor(older.id,'completed')
  assert.equal(row(unknown.id).errorCode,'submission_unknown')
  assert.equal(row(latest.id).status,'completed')
  assert.equal(db.select().from(schema.storyboards).where(eq(schema.storyboards.id,sb.id)).get()!.videoUrl,'static/videos/newer.mp4')
  assert.equal(submissionCount,submissionsBefore)
  await assert.rejects(recoverVideoTask(unknown.id),/未保存上游任务编号/)
})

test('expired signed result is refreshed through the original task query without generating',async()=>{
  const task=db.insert(schema.sysTask).values({type:'video',provider:'minimax',configId:config.id,configBaseUrl:base,
    taskId:'upstream-1',resultUrl:base+'/expired',status:'failed',errorCode:'delivery_failed',createdAt:ts,updatedAt:ts}).returning().get()
  const before=submissionCount
  await recoverVideoTask(task.id)
  const done=await waitFor(task.id,'completed')
  assert.equal(done.resultUrl,base+'/content');assert.equal(submissionCount,before)
})

test('Firemux delivery recovery calls only its recovery endpoint and task query',async()=>{
  const task=db.insert(schema.sysTask).values({type:'video',provider:'minimax',configId:config.id,configBaseUrl:base,
    taskId:'upstream-1',status:'failed',errorCode:'delivery_failed',createdAt:ts,updatedAt:ts}).returning().get()
  const before=submissionCount
  await recoverVideoTask(task.id);await waitFor(task.id,'completed')
  assert.equal(recoveryCalls,1);assert.equal(submissionCount,before)
})

test('stale-plan slice failures cannot be resumed into another provider submission', async () => {
  const task = db.insert(schema.sysTask).values({
    type: 'video', provider: 'minimax', configId: config.id, configBaseUrl: base,
    taskId: 'upstream-1', status: 'failed', errorCode: 'plan_stale',
    createdAt: ts, updatedAt: ts,
  }).returning().get()
  const before = submissionCount
  await assert.rejects(recoverVideoTask(task.id), /分镜计划已过期/)
  assert.equal(submissionCount, before)
})

test('response header preserves recovery ID when response JSON is interrupted; changed configuration is rejected',async()=>{
  brokenResponse=true
  const id=await generateVideo({prompt:'test',configId:config.id})
  await waitFor(id,'failed');assert.equal(row(id).taskId,'gateway-known')
  db.update(schema.aiServiceConfigs).set({baseUrl:'https://different.example'}).where(eq(schema.aiServiceConfigs.id,config.id)).run()
  await assert.rejects(recoverVideoTask(id),/原视频服务配置/)
  db.update(schema.aiServiceConfigs).set({baseUrl:base}).where(eq(schema.aiServiceConfigs.id,config.id)).run()
})

test.after(async()=>{ await new Promise<void>(resolve=>server.close(()=>resolve())); await fs.rm(root,{recursive:true,force:true}) })
