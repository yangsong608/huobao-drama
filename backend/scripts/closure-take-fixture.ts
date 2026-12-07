import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { eq } from 'drizzle-orm'
const root = process.env.CLOSURE_ROOT!
if (!path.basename(root).startsWith('huobao-closure-')) throw new Error('An isolated closure root is required')
Object.assign(process.env, { SQLITE_PATH: path.join(root, 'test.sqlite3'), HUOBAO_DATA_DIR: root, STORAGE_PATH: path.join(root, 'static'), MYSQL_AUTO_IMPORT: 'false' })
const { db, schema } = await import('../src/db/index.js')
const { voiceFingerprint } = await import('../src/services/line-takes.js')
const ts = new Date().toISOString()
const episode = db.select().from(schema.episodes).where(eq(schema.episodes.id, 1)).get()!
const shot = db.insert(schema.storyboards).values({ episodeId: 1, storyboardNumber: 888, title: 'Take受控验收', createdAt: ts, updatedAt: ts }).returning().get()!
const character = db.insert(schema.characters).values({ dramaId: episode.dramaId, name: 'Take验证角色', createdAt: ts, updatedAt: ts }).returning().get()!
const voice = db.insert(schema.characterVoices).values({ dramaId: episode.dramaId, characterId: character.id, name: '受控音调音色', status: 'ready', isActive: true, createdAt: ts, updatedAt: ts }).returning().get()!
const url = 'static/closure-take-tone.wav'
const require = createRequire(import.meta.url)
execFileSync(require('ffmpeg-static'), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', path.join(root, url)])
const text = '仅验证Take生命周期，不是真实配音。'
const line = db.insert(schema.storyboardLines).values({ dramaId: episode.dramaId, episodeId: 1, storyboardId: shot.id, lineNo: 1, text, speakText: text, textRevision: 2, speakerName: character.name, characterId: character.id, voiceId: voice.id, status: 'pending', createdAt: ts, updatedAt: ts }).returning().get()!
const takes = [1, 2, 3].map(number => db.insert(schema.lineTakes).values({ lineId: line.id, episodeId: 1, dramaId: episode.dramaId, takeNo: number, text, speakText: number === 3 ? '旧文本' : text, textRevision: number === 3 ? 1 : 2, voiceId: voice.id, voiceFingerprint: voiceFingerprint(voice), audioUrl: url, durationMs: 1000, status: 'ready', provider: 'controlled-offline', model: 'sine-tone', createdAt: ts }).returning().get()!)
fs.writeFileSync(path.join(root, 'take-fixture.json'), JSON.stringify({ lineId: line.id, takes: takes.map(take => take.id), url }))
console.log(JSON.stringify({ lineId: line.id, takes: takes.map(take => take.id) }))
