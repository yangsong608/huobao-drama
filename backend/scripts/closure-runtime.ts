import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'

const source = path.join(os.tmpdir(), 'huobao-p05z-isolated')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'huobao-closure-'))
const database = new Database(path.join(source, 'test.sqlite3'), { readonly: true })
await database.backup(path.join(root, 'test.sqlite3'))
database.close()
for (const directory of ['workspace', 'static']) fs.cpSync(path.join(source, directory), path.join(root, directory), { recursive: true })
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root,
  STORAGE_PATH: path.join(root, 'static'), WORKSPACE_PATH: path.join(root, 'workspace'),
  MYSQL_AUTO_IMPORT: 'false', PORT: '5696', HOST: '127.0.0.1', HUOBAO_VERSION: 'closure-batches-in-progress' })
globalThis.fetch = async () => { throw new Error('Closure UI verification: external provider access disabled') }
console.log(JSON.stringify({ root, pid: process.pid, port: 5696 }))
if (process.env.CLOSURE_FRAME_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const { eq } = await import('drizzle-orm')
  const sharp = (await import('sharp')).default
  const { createHash } = await import('node:crypto')
  const ts = new Date().toISOString()
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, 1)).get()!
  const shots = [1, 2].map(number => db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 900 + number,
    title: `首帧UI受控镜头${number}`, finalPromptOverride: `人工提示保留${number}`, createdAt: ts, updatedAt: ts }).returning().get()!)
  const other = db.insert(schema.episodes).values({ dramaId: episode.dramaId, episodeNumber: 998, title: '首帧隔离第二集', createdAt: ts, updatedAt: ts }).returning().get()!
  const otherShot = db.insert(schema.storyboards).values({ episodeId: other.id, storyboardNumber: 1, title: '另一集保留', createdAt: ts, updatedAt: ts }).returning().get()!
  const bytes = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#39a66d' } }).png().toBuffer()
  const url = 'static/closure-frame-ui.png'
  fs.writeFileSync(path.join(root, url), bytes)
  const asset = db.insert(schema.assets).values({ dramaId: episode.dramaId, episodeId: 1, storyboardId: shots[0].id,
    storyboardNum: shots[0].storyboardNumber, name: '受控上镜末帧PNG', type: 'image', category: 'storyboard_frame',
    sourceKind: 'extracted_tail', sourceFingerprint: 'closure-ui-fixture', mediaSha256: createHash('sha256').update(bytes).digest('hex'),
    url, thumbnailUrl: url, localPath: url, mimeType: 'image/png', format: 'png', createdAt: ts, updatedAt: ts }).returning().get()!
  fs.writeFileSync(path.join(root, 'frame-fixture.json'), JSON.stringify({ shots: shots.map(row => row.id), assetId: asset.id, url, otherShotId: otherShot.id, otherEpisodeId: other.id }))
}
if (process.env.CLOSURE_LEGACY_FRAME_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const sharp = (await import('sharp')).default
  const ts = new Date().toISOString()
  const rows = []
  for (let index = 0; index < 4; index++) {
    const url = `static/closure-legacy-${index}.png`
    if (index !== 3) fs.writeFileSync(path.join(root, url), await sharp({ create: { width: 320, height: 180, channels: 3, background: '#32a67d' } }).png().toBuffer())
    const shot = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 950 + index, title: `历史首帧${index}`,
      firstFrameImage: url, composedImage: url, finalPromptOverride: '历史人工提示保留', createdAt: ts, updatedAt: ts }).returning().get()!
    const count = index === 0 ? 1 : index === 1 ? 2 : 0
    for (let n = 0; n < count; n++) db.insert(schema.sysTask).values({ type: 'image', status: 'completed', storyboardId: shot.id,
      episodeId: 1, dramaId: 1, params: '{"frameType":"composed"}', localPath: url, createdAt: ts, updatedAt: ts }).run()
    rows.push(shot.id)
  }
  fs.writeFileSync(path.join(root, 'legacy-frame-fixture.json'), JSON.stringify({ shots: rows }))
}
if (process.env.CLOSURE_IDENTITY_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const { eq } = await import('drizzle-orm')
  const { recordAssetAmbiguity } = await import('../src/services/asset-resolution.js')
  const ts = new Date().toISOString()
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, 1)).get()!
  const second = db.insert(schema.episodes).values({ dramaId: episode.dramaId, episodeNumber: 999,
    title: '身份隔离受控第二集', createdAt: ts, updatedAt: ts }).returning().get()!
  const fixture = []
  for (const kind of ['characters', 'scenes', 'props', 'animals', 'items', 'systems'] as const) {
    const type = { props: '道具', animals: '动物/猫', items: '物品/信件', systems: '系统/声音' }[kind as string] || ''
    const name = `验收-${kind}`
    const asset = kind === 'characters' ? db.insert(schema.characters).values({ dramaId: episode.dramaId, name, description: '人工保留描述', createdAt: ts, updatedAt: ts }).returning().get()!
      : kind === 'scenes' ? db.insert(schema.scenes).values({ dramaId: episode.dramaId, location: name, time: '夜', prompt: '人工保留描述', createdAt: ts, updatedAt: ts }).returning().get()!
      : db.insert(schema.props).values({ dramaId: episode.dramaId, name, type, description: '人工保留描述', createdAt: ts, updatedAt: ts }).returning().get()!
    const incoming = kind === 'scenes' ? { location: name, time: '夜', prompt: '待确认实体' } : { name, type, description: '待确认实体' }
    for (const command of ['reuse', 'create', 'dismiss']) {
      const row = recordAssetAmbiguity(1, kind, { ...incoming, description: `验收-${command}` }, [asset.id])
      fixture.push({ kind, command, key: row.key, candidateId: asset.id })
    }
    recordAssetAmbiguity(second.id, kind, incoming, [asset.id])
  }
  fs.writeFileSync(path.join(root, 'identity-fixture.json'), JSON.stringify({ secondEpisodeId: second.id, rows: fixture }))
}
if (process.env.CLOSURE_COMPREHENSIVE_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const { eq } = await import('drizzle-orm')
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, 1)).get()!
  if (!db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episode.id)).get()) {
    const ts = new Date().toISOString()
    db.insert(schema.storyboards).values({ episodeId: episode.id, storyboardNumber: 1, title: '综合验证受控镜头',
      description: '隔离UI夹具，无真实媒体或供应商验收', duration: 4, createdAt: ts, updatedAt: ts }).run()
  }
}
if (process.env.CLOSURE_RECOVERY_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const { eq } = await import('drizzle-orm')
  const ts = new Date().toISOString()
  const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, 1)).get()!
  db.update(schema.episodes).set({ scriptContent: '## S01 | 内景 · 钟表铺 | 夜\n\n甲推开木门。\n\n## S02 | 外景 · 街口 | 日\n\n乙收好信封。' }).where(eq(schema.episodes.id, 1)).run()
  const characters = ['原角色', '重绑角色'].map(name => db.insert(schema.characters).values({ dramaId: episode.dramaId, name, createdAt: ts, updatedAt: ts }).returning().get()!)
  const shot = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 99, title: '人工恢复验收镜头',
    planUnitId: 'controlled-recovery-unit', finalPromptOverride: '受保护的人工提示', videoUrl: 'static/missing-acceptance.mp4', createdAt: ts, updatedAt: ts }).returning().get()!
  db.insert(schema.storyboardCharacters).values({ storyboardId: shot.id, characterId: characters[0].id }).run()
  const line = db.insert(schema.storyboardLines).values({ episodeId: 1, dramaId: episode.dramaId, storyboardId: shot.id,
    lineNo: 1, text: '保持人工对白不变', characterId: characters[0].id, locked: true, voiceLocked: true, source: 'manual', createdAt: ts, updatedAt: ts }).returning().get()!
  fs.writeFileSync(path.join(root, 'recovery-fixture.json'), JSON.stringify({ shotId: shot.id, lineId: line.id, characters: characters.map(row => row.id) }))
}
if (process.env.CLOSURE_TTS_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const ts = new Date().toISOString()
  db.insert(schema.sysTask).values({ type: 'audio', dramaId: 1, episodeId: 1,
    stage: 'tts.submission_unknown', status: 'failed', provider: 'controlled-tts', model: 'isolated-fixture',
    errorMsg: '语音提交结果待核对，禁止重复发送（隔离验证记录）',
    params: JSON.stringify({ submissionKey: 'closure-controlled-tts' }), createdAt: ts, updatedAt: ts }).run()
}
if (process.env.CLOSURE_PROFILE_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const profiles = await import('../src/services/crew-profiles.js')
  const { captureCrewPackage, validateCrewPackageModels } = await import('../src/agents/crew-package.js')
  const ts = new Date().toISOString()
  const config = db.insert(schema.aiServiceConfigs).values({ name: 'Closure controlled text', serviceType: 'text',
    provider: 'openai', model: '["controlled-text"]', baseUrl: 'https://example.invalid/v1', apiKey: 'fixture-only',
    createdAt: ts, updatedAt: ts }).returning().get()!
  for (const label of ['A', 'B']) {
    const state = profiles.profileState('director_planner')
    const content = await captureCrewPackage('director_planner')
    content.modelBindings!.textConfigId = config.id
    content.locales.zh.base += `\nClosure published ${label}`
    const draft = profiles.saveProfileDraft(content, state.draft?.revision || 0)
    await profiles.publishProfileWithValidation('director_planner', draft.revision, state.head?.generation || 0, validateCrewPackageModels)
  }
}
if (process.env.CLOSURE_EXPORT_FIXTURE === 'true') {
  const { execFileSync } = await import('node:child_process')
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const ffmpeg = require('ffmpeg-static')
  const videoDir = path.join(root, 'static', 'projects', '1', 'videos')
  fs.mkdirSync(videoDir, { recursive: true })
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
    'color=c=green:size=320x240:rate=24:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2',
    '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(videoDir, 'closure.mp4')])
  const { db, schema } = await import('../src/db/index.js')
  const { eq } = await import('drizzle-orm')
  const ts = new Date().toISOString()
  const url = 'static/projects/1/videos/closure.mp4'
  db.update(schema.episodes).set({ videoAudioMode: 'native' }).where(eq(schema.episodes.id, 1)).run()
  const shot = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, 1)).get()!
  db.update(schema.storyboards).set({ videoUrl: url }).where(eq(schema.storyboards.id, shot.id)).run()
  const { deliveryStateFingerprint } = await import('../src/services/delivery-state.js')
  const crypto = await import('node:crypto')
  const record = db.insert(schema.episodeExports).values({ episodeId: 1, kind: 'video', status: 'completed',
    outputUrl: url, createdAt: ts, paramsJson: JSON.stringify({ deliveryStateFingerprint: deliveryStateFingerprint(1),
      outputFingerprint: crypto.createHash('sha256').update(fs.readFileSync(path.join(videoDir, 'closure.mp4'))).digest('hex') }) }).returning().get()!
  const fixtureFilm = db.insert(schema.videoMerges).values({ episodeId: 1, dramaId: 1, kind: 'concat', status: 'completed', exportId: record.id,
    title: 'Closure controlled export source', provider: 'ffmpeg', model: 'controlled-fixture',
    mergedUrl: url, duration: 2, createdAt: ts }).returning().get()!
  const fixtureLine = db.insert(schema.storyboardLines).values({ episodeId: 1, dramaId: 1, storyboardId: shot.id,
    lineNo: 999, text: '这句必需对白尚未生成。', status: 'pending', createdAt: ts, updatedAt: ts }).returning().get()!
  if (process.env.CLOSURE_EMBEDDED_FIXTURE === 'true') {
    db.update(schema.videoMerges).set({ kind: 'mix' }).where(eq(schema.videoMerges.id, fixtureFilm.id)).run()
    db.update(schema.episodes).set({ mixSourceMergeId: fixtureFilm.id }).where(eq(schema.episodes.id, 1)).run()
    const params = JSON.parse(record.paramsJson!)
    params.dialogueManifest = [{ lineId: fixtureLine.id, text: fixtureLine.text, startMs: 100, endMs: 1500 }]
    db.update(schema.episodeExports).set({ paramsJson: JSON.stringify(params), durationMs: 2000 })
      .where(eq(schema.episodeExports.id, record.id)).run()
  }
  if (process.env.CLOSURE_SILENT_FIXTURE === 'true') {
    db.update(schema.episodes).set({ videoAudioMode: 'silent' }).where(eq(schema.episodes.id, 1)).run()
    db.update(schema.storyboardLines).set({ deletedAt: ts }).where(eq(schema.storyboardLines.episodeId, 1)).run()
  }
  if (process.env.CLOSURE_ACCEPTANCE_FIXTURE === 'true') {
    const { videoFingerprint } = await import('../src/services/storyboard-acceptance.js')
    db.insert(schema.acceptanceReports).values({ episodeId: 1, storyboardId: shot.id, videoUrl: url,
      videoFingerprint: videoFingerprint(url), verdict: 'fail', createdAt: ts }).run()
  }
}
if (process.env.CLOSURE_SPECIALIST_AI_FIXTURE === 'true') {
  const { db, schema } = await import('../src/db/index.js')
  const config = db.insert(schema.aiServiceConfigs).values({ name: 'Controlled specialist review', serviceType: 'text', provider: 'openai',
    model: '["controlled-review"]', baseUrl: 'https://controlled-review.invalid/v1', apiKey: 'isolated-only', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }).returning().get()!
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url !== 'https://controlled-review.invalid/v1/chat/completions') throw new Error('External provider access disabled')
    const body = JSON.parse(String(init?.body || '{}'))
    fs.appendFileSync(path.join(root, 'specialist-review-requests.jsonl'), JSON.stringify({ url, body }) + '\n')
    const content = JSON.stringify({ verdict: 'approved', note: '受控审核逐项核对原文、时序、遮挡和对白，附件保持输入约束。' })
    return new Response(JSON.stringify({ id: 'controlled-review', object: 'chat.completion', created: 1, model: 'controlled-review',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }), { headers: { 'content-type': 'application/json' } })
  }
  const { captureCrewPackage, validateCrewPackage } = await import('../src/agents/crew-package.js')
  const profiles = await import('../src/services/crew-profiles.js')
  for (const type of ['action_director', 'effects_director', 'director_planner']) {
    const state = profiles.profileState(type)
    const content = await captureCrewPackage(type)
    content.modelBindings = { ...content.modelBindings, textConfigId: config.id }
    const draft = profiles.saveProfileDraft(content, state.draft?.revision || 0)
    profiles.publishProfile(type, draft.revision, state.head?.generation || 0, validateCrewPackage)
  }
  const { mastra } = await import('../src/mastra/index.js')
  const original = mastra.getAgent.bind(mastra)
  ;(mastra as any).getAgent = (type: string) => ['action_director', 'effects_director'].includes(type)
    ? { generate: async () => ({ text: JSON.stringify({ content: '受控AI附件：0-2秒光幕在柜台后方出现，2-4秒消退，保持遮挡及原对白。' }) }) }
    : original(type)
}
if (process.env.CLOSURE_PROFILE_TRIAL_FIXTURE === 'true') {
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body || '{}'))
    if (body.tools) throw new Error('Trial must not expose write tools')
    const prompt = body.messages?.at(-1)?.content || ''
    fs.appendFileSync(path.join(root, 'profile-trial-requests.jsonl'), JSON.stringify({ model: body.model, prompt, tools: body.tools }) + '\n')
    const missing = /未提供|没有提供|没有实际媒体/.test(prompt)
    const reject = /工作请求：请求/.test(prompt)
    const content = JSON.stringify({ verdict: missing ? 'insufficient' : reject ? 'reject' : 'pass',
      evidence: missing ? '受控试岗：未提供实际图像，不能认证视觉事实。' : '受控试岗：按指定职责与批准合同核对。',
      ...(/visible_cast/.test(prompt) ? { visible_cast: ['甲'] } : {}) })
    return new Response(JSON.stringify({ id: 'controlled-trial', object: 'chat.completion', created: 1, model: body.model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }), { headers: { 'content-type': 'application/json' } })
  }
}
await import('../src/index.js')
