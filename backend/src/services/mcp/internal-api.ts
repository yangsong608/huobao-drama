/**
 * MCP 内部 REST 派发：经 mainApp.fetch 进程内调用后端接口，附上传/下载与 base64 辅助。
 */
import type { Hono } from 'hono'
import { and, eq, isNull } from 'drizzle-orm'
import { db, schema } from '../../db/index.js'
import { MAX_ASSET_REFERENCE_IMAGES, parseReferenceImages } from '../../utils/asset-references.js'

let mainApp: Hono | null = null

/** 由 index.ts 注入主 Hono 应用：工具通过 app.fetch 调内部 REST，避免走网络与鉴权 */
export function setMcpMainApp(app: Hono) {
  mainApp = app
}

/** 只读访问主应用（如 list_api_endpoints 反查路由）；主应用引用仅由本模块持有 */
export function getMcpMainApp(): Hono | null {
  return mainApp
}

// ---------------------------------------------------------------------------
// 内部 REST 调用
// ---------------------------------------------------------------------------

export interface ApiCallOptions {
  query?: Record<string, unknown>
  body?: unknown
}

/** 通过主 Hono app 直接派发内部请求（不经过 TCP，也不会被 CORS/静态托管影响） */
export async function callApi(method: string, path: string, options: ApiCallOptions = {}): Promise<any> {
  if (!mainApp) throw new Error('服务尚未就绪，请稍后重试')
  const url = new URL(path.startsWith('/') ? path : `/${path}`, 'http://internal')
  for (const [key, value] of Object.entries(options.query || {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  const init: RequestInit = { method: method.toUpperCase() }
  if (options.body !== undefined && init.method !== 'GET' && init.method !== 'DELETE') {
    init.body = JSON.stringify(options.body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  const res = await mainApp.fetch(new Request(url.toString(), init))
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON 响应 */ }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}${json?.message ? `：${json.message}` : `：${text.slice(0, 200)}`}`)
  }
  if (json && typeof json.code === 'number' && json.code >= 400) {
    throw new Error(json.message || `接口返回 ${json.code}`)
  }
  return json && Object.prototype.hasOwnProperty.call(json, 'data') ? json.data : json
}

export async function callApiRaw(method: string, path: string, body: FormData): Promise<any> {
  if (!mainApp) throw new Error('服务尚未就绪，请稍后重试')
  const url = new URL(path.startsWith('/') ? path : `/${path}`, 'http://internal')
  const res = await mainApp.fetch(new Request(url.toString(), { method: method.toUpperCase(), body }))
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON 响应 */ }
  if (!res.ok) throw new Error(`HTTP ${res.status}${json?.message ? `：${json.message}` : `：${text.slice(0, 200)}`}`)
  if (json && typeof json.code === 'number' && json.code >= 400) throw new Error(json.message || `接口返回 ${json.code}`)
  return json && Object.prototype.hasOwnProperty.call(json, 'data') ? json.data : json
}

const MCP_UPLOAD_MAX_BYTES = 25 * 1024 * 1024
const MCP_API_UPLOAD_MAX_BYTES = 64 * 1024 * 1024
const MCP_DOWNLOAD_MAX_BYTES = 32 * 1024 * 1024

export function normalizeApiPath(raw: unknown): string {
  const target = String(raw ?? '').trim()
  if (!target.startsWith('/api/v1/')) throw new Error('path 必须以 /api/v1/ 开头')
  const url = new URL(target, 'http://internal')
  if (url.search || url.hash) throw new Error('path 不要包含查询串或锚点，请通过 query 参数传递')
  const rawPath = url.pathname
  let decoded = rawPath
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    throw new Error('path 编码不合法')
  }
  const normalized = decoded.replace(/\/+/g, '/')
  if (!normalized.startsWith('/api/v1/')) throw new Error('path 必须以 /api/v1/ 开头')
  if (normalized.includes('..')) throw new Error('path 不合法')
  if (normalized === '/api/v1/mcp' || normalized.startsWith('/api/v1/mcp/')) {
    throw new Error('MCP 自身配置不通过 MCP 暴露，请到设置页操作')
  }
  return rawPath
}

function sanitizeFilename(raw: unknown, fallbackExt = 'bin'): string {
  const name = String(raw || '').split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!name) return `mcp-${Date.now()}.${fallbackExt}`
  const dot = name.lastIndexOf('.')
  if (dot > 0) return name.slice(0, 120)
  return `${name}.${fallbackExt}`.slice(0, 120)
}

export async function callApiUpload(path: string, args: any): Promise<any> {
  if (!mainApp) throw new Error('服务尚未就绪，请稍后重试')
  const target = normalizeApiPath(path)
  const field = String(args?.field || 'file').trim()
  if (!/^[A-Za-z0-9_.-]+$/.test(field)) throw new Error('field 只能包含字母、数字、下划线、点和短横线')
  const buffer = decodeBase64(args?.data_base64, MCP_API_UPLOAD_MAX_BYTES)
  const filename = sanitizeFilename(args?.filename)
  const ext = filename.slice(filename.lastIndexOf('.')).toLowerCase()
  const form = new FormData()
  form.append(field, new Blob([new Uint8Array(buffer)], { type: MIME_BY_EXT[ext] || 'application/octet-stream' }), filename)
  if (args?.fields && typeof args.fields === 'object' && !Array.isArray(args.fields)) {
    for (const [key, value] of Object.entries(args.fields)) {
      if (!/^[A-Za-z0-9_.-]+$/.test(key)) throw new Error(`fields 字段名不合法：${key}`)
      if (value !== undefined && value !== null) form.append(key, String(value))
    }
  }
  return callApiRaw('POST', target, form)
}

function normalizeFileTarget(raw: unknown): string {
  const target = String(raw ?? '').trim()
  if (!target.startsWith('/static/') && !target.startsWith('/api/v1/')) {
    throw new Error('path 必须以 /static/ 或 /api/v1/ 开头')
  }
  const url = new URL(target, 'http://internal')
  if (url.hash) throw new Error('path 不要包含锚点')
  const decoded = decodeURIComponent(url.pathname)
  const normalized = decoded.replace(/\/+/g, '/')
  if (!normalized.startsWith('/static/') && !normalized.startsWith('/api/v1/')) {
    throw new Error('path 必须以 /static/ 或 /api/v1/ 开头')
  }
  if (normalized.includes('..')) throw new Error('path 不合法')
  if (normalized === '/api/v1/mcp' || normalized.startsWith('/api/v1/mcp/')) {
    throw new Error('MCP 自身配置不通过 MCP 暴露，请到设置页操作')
  }
  return url.pathname + url.search
}

export async function callApiDownload(path: string, args: any): Promise<any> {
  if (!mainApp) throw new Error('服务尚未就绪，请稍后重试')
  const target = normalizeFileTarget(path)
  const maxBytes = Math.max(1024, Math.min(MCP_DOWNLOAD_MAX_BYTES, Number(args?.max_bytes) || 8 * 1024 * 1024))
  const res = await mainApp.fetch(new Request(`http://internal${target}`))
  if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）`)
  const length = Number(res.headers.get('content-length') || 0)
  if (length && length > maxBytes) throw new Error(`文件超过下载上限 ${Math.round(maxBytes / 1048576)}MB`)
  const buffer = Buffer.from(await res.arrayBuffer())
  if (buffer.length > maxBytes) throw new Error(`文件超过下载上限 ${Math.round(maxBytes / 1048576)}MB`)
  return {
    content_type: res.headers.get('content-type') || 'application/octet-stream',
    size: buffer.length,
    data_base64: buffer.toString('base64'),
  }
}

// --- 上传：base64 直传，复用 /upload/* 路由的格式与体积校验 ------------------

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
}
const DEFAULT_UPLOAD_EXT: Record<'image' | 'video' | 'audio', string> = { image: 'png', video: 'mp4', audio: 'mp3' }
/** 每种媒体允许的扩展名；文件名缺失/不匹配时补默认扩展名，避免存成 .bin 后浏览器与模型都识别不了 */
const UPLOAD_EXTS: Record<'image' | 'video' | 'audio', string[]> = {
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
  video: ['.mp4', '.mov', '.webm', '.m4v'],
  audio: ['.mp3', '.wav', '.m4a', '.aac'],
}

function decodeBase64(input: unknown, maxBytes = MCP_UPLOAD_MAX_BYTES): Buffer {
  const raw = String(input || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '')
  if (!raw) throw new Error('data_base64 必填（可带 data:image/png;base64, 前缀）')
  if (!/^[A-Za-z0-9+/=_-]+$/.test(raw)) throw new Error('data_base64 不是合法的 base64 内容')
  const buffer = Buffer.from(raw, 'base64')
  if (!buffer.length) throw new Error('base64 解码后为空，请检查内容')
  if (buffer.length > maxBytes) {
    throw new Error(`文件超过 ${Math.round(maxBytes / 1048576)}MB，请压缩后重试，或在界面里直接上传`)
  }
  return buffer
}

function uploadFilename(kind: 'image' | 'video' | 'audio', raw: unknown): string {
  const fallback = `mcp-${Date.now()}.${DEFAULT_UPLOAD_EXT[kind]}`
  const name = String(raw || '').split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!name) return fallback
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : ''
  // 扩展名与该媒体不匹配（含完全没写扩展名）时，按该媒体默认扩展名补齐
  if (UPLOAD_EXTS[kind].includes(ext)) return name.slice(0, 120)
  const base = dot > 0 ? name.slice(0, dot) : name
  return `${base}.${DEFAULT_UPLOAD_EXT[kind]}`.slice(0, 120)
}

export async function callUpload(kind: 'image' | 'video' | 'audio', args: any): Promise<any> {
  if (!mainApp) throw new Error('服务尚未就绪，请稍后重试')
  const buffer = decodeBase64(args?.data_base64)
  const filename = uploadFilename(kind, args?.filename)
  const ext = filename.slice(filename.lastIndexOf('.')).toLowerCase()
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(buffer)], { type: MIME_BY_EXT[ext] || 'application/octet-stream' }), filename)
  if (args?.drama_id !== undefined && args?.drama_id !== null && args?.drama_id !== '') {
    form.append('drama_id', String(Number(args.drama_id)))
  }
  const res = await mainApp.fetch(new Request(`http://internal/api/v1/upload/${kind}`, { method: 'POST', body: form }))
  const text = await res.text()
  let json: any = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON */ }
  if (!res.ok || (json && typeof json.code === 'number' && json.code >= 400)) {
    throw new Error(json?.message || `上传失败（HTTP ${res.status}）`)
  }
  return json && Object.prototype.hasOwnProperty.call(json, 'data') ? json.data : json
}

// --- 资产图：一步上传并回写（角色 / 场景 / 道具） ---------------------------

type AssetKind = 'character' | 'scene' | 'prop'

const ASSET_LABEL: Record<AssetKind, string> = { character: '角色', scene: '场景', prop: '道具' }
const ASSET_ROUTE: Record<AssetKind, string> = {
  character: '/api/v1/characters',
  scene: '/api/v1/scenes',
  prop: '/api/v1/props',
}

const ASSET_KIND_ALIAS: Record<string, AssetKind> = {
  character: 'character', characters: 'character', role: 'character', char: 'character', 角色: 'character', 人物: 'character',
  scene: 'scene', scenes: 'scene', 场景: 'scene',
  prop: 'prop', props: 'prop', item: 'prop', 道具: 'prop',
}

function normalizeAssetKind(raw: unknown): AssetKind {
  const key = String(raw ?? '').trim().toLowerCase()
  const kind = ASSET_KIND_ALIAS[key]
  if (!kind) throw new Error('asset_type 仅支持 character / scene / prop')
  return kind
}

interface AssetSnapshot {
  id: number
  dramaId: number
  name: string
  imageUrl: string | null
  referenceImages: string | null
}

/** 读资产自身（含 dramaId），用于定位项目目录与判断是否存在 */
function loadAsset(kind: AssetKind, id: number): AssetSnapshot | null {
  if (kind === 'character') {
    const row = db.select().from(schema.characters)
      .where(and(eq(schema.characters.id, id), isNull(schema.characters.deletedAt))).get()
    return row ? { id: row.id, dramaId: row.dramaId, name: row.name, imageUrl: row.imageUrl, referenceImages: row.referenceImages } : null
  }
  if (kind === 'scene') {
    const row = db.select().from(schema.scenes)
      .where(and(eq(schema.scenes.id, id), isNull(schema.scenes.deletedAt))).get()
    return row ? { id: row.id, dramaId: row.dramaId, name: row.location, imageUrl: row.imageUrl, referenceImages: row.referenceImages } : null
  }
  const row = db.select().from(schema.props)
    .where(and(eq(schema.props.id, id), isNull(schema.props.deletedAt))).get()
  return row ? { id: row.id, dramaId: row.dramaId, name: row.name, imageUrl: row.imageUrl, referenceImages: row.referenceImages } : null
}

/** 只接受 static/ 相对路径或 http(s) 地址，返回与生图回写一致的存库格式 */
function normalizeAssetPath(raw: unknown): string {
  const value = String(raw ?? '').trim()
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  if (value.includes('..')) throw new Error('path 不合法')
  const relative = value.replace(/^\/+/, '')
  if (!relative.startsWith('static/')) throw new Error('path 需为 static/… 相对路径或 http(s) 地址')
  return relative
}

export async function setAssetImage(args: any): Promise<any> {
  const kind = normalizeAssetKind(args?.asset_type)
  const id = Number(args?.asset_id)
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('asset_id 必填且为正整数')
  const asset = loadAsset(kind, id)
  if (!asset) throw new Error(`${ASSET_LABEL[kind]} ${id} 不存在`)

  let path = normalizeAssetPath(args?.path ?? args?.url)
  let uploaded = false
  if (args?.data_base64) {
    const result = await callUpload('image', { data_base64: args.data_base64, filename: args.filename, drama_id: asset.dramaId })
    path = result?.path || normalizeAssetPath(result?.url)
    uploaded = true
  }
  if (!path) throw new Error('data_base64 与 path 至少传一个')

  const body: Record<string, unknown> = { image_url: path, local_path: path }
  let referenceImages: string[] | null = null
  if (args?.also_reference) {
    const existing = parseReferenceImages(asset.referenceImages).filter(item => item !== path)
    referenceImages = [...existing, path].slice(-MAX_ASSET_REFERENCE_IMAGES)
    body.reference_images = referenceImages
  }

  await callApi('PUT', `${ASSET_ROUTE[kind]}/${id}`, { body })
  return {
    asset_type: kind,
    asset_id: id,
    name: asset.name,
    drama_id: asset.dramaId,
    image_url: path,
    url: /^https?:\/\//i.test(path) ? path : `/${path}`,
    uploaded,
    previous_image_url: asset.imageUrl,
    ...(referenceImages ? { reference_images: referenceImages } : {}),
  }
}
