import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fail, json } from './store.js'
const execute = promisify(execFile)

export function localOrigin(value) {
  let url
  try { url = new URL(value) } catch { fail(422, '火宝地址无效') }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || url.pathname !== '/') fail(422, '仅支持本机 HTTP 火宝服务地址')
  return url.origin
}
export function createHuobaoDiscovery({ fetchImpl = fetch, origin = process.env.NOVEL_STUDIO_HUOBAO_ORIGIN } = {}) {
  let cached, expires = 0
  return async () => {
    if (cached && Date.now() < expires) return cached
    const ports = new Set([5780, 5679])
    if (!origin) {
      try {
        const {stdout} = await execute('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fn'], {timeout:2000,maxBuffer:1024*1024})
        for (const line of stdout.split('\n')) {
          const match = /^n(?:127\.0\.0\.1|\[::1\]):(\d+)$/.exec(line)
          if (match) ports.add(Number(match[1]))
        }
      } catch { /* Fixed development ports remain available. */ }
    }
    const candidates = origin ? [localOrigin(origin)] : [...ports].slice(0,48).map(port => `http://127.0.0.1:${port}`)
    const found = await Promise.all(candidates.map(async candidate => {
      try {
        const response = await fetchImpl(candidate + '/api/v1/novel-studio/health', {signal:AbortSignal.timeout(900),redirect:'error'})
        if (!response.ok) return null
        const body = await response.json(), data = body.data || body
        return data.module === 'novel-studio' ? candidate : null
      } catch { return null }
    }))
    cached = found.find(Boolean)
    if (!cached) fail(503, '请启动已同步新版小说模块的火宝短剧；可用 NOVEL_STUDIO_HUOBAO_ORIGIN 指定本机地址')
    expires = Date.now() + 10000
    return cached
  }
}
export function createDramaApi({store,fetchImpl=fetch,discover=createHuobaoDiscovery({fetchImpl})}) {
  async function remote(action, payload) {
    const origin = localOrigin(await discover())
    let response
    try {
      response = await fetchImpl(origin + '/api/v1/novel-studio/' + action, {
        method:payload ? 'POST':'GET',headers:payload?{'content-type':'application/json'}:{},
        ...(payload ? {body:JSON.stringify(payload)}:{}),signal:AbortSignal.timeout(60000),redirect:'error',
      })
    } catch { fail(503,'无法连接火宝短剧，请确认其正在运行') }
    let result
    try {result = await response.json()} catch {fail(502,'火宝返回了无法识别的结果，请检查模块版本')}
    if (!response.ok) fail(response.status,result.message || '火宝短剧操作失败')
    return {origin,data:result.data || result}
  }
  function source(novelId,userId) {
    if (!novelId || !userId) fail(422,'小说与用户不能为空')
    const novel = store.getNovel(novelId)
    if (novel.user_id !== userId) fail(403,'无权导出该小说')
    const chapters = store.readChapters(novelId).filter(chapter=>chapter.content.trim())
    if (!chapters.length) fail(422,'小说尚无已保存的正文')
    const snapshot = json(novel.world_snapshot,{}), meta = store.worldPlanning(novel.world_id).meta
    return {
      id:'novel-studio:'+store.instanceId+':'+novelId,title:novel.title,version:'0.3.0',
      chapters:chapters.map(ch=>({index:ch.index,title:ch.title,content:ch.content,status:'draft'})),
      story_bible:{coreSeed:meta.storyline || snapshot.description || '',characterDynamics:JSON.stringify(snapshot.characters || []),worldBuilding:snapshot.world_history || '',plotArchitecture:JSON.stringify(meta.chapter_outline || []),characterState:''},
    }
  }
  return async ({method,path,body={}}) => {
    if (!path.startsWith('/api/drama/')) return
    const action = path.slice('/api/drama/'.length)
    if (method === 'GET' && action === 'status') {
      try {const {origin,data}=await remote('health');return {status:200,body:{...data,origin,available:true}}}
      catch (error) {return {status:200,body:{available:false,message:error.message}}}
    }
    if (method !== 'POST' || !['imports/preview','imports/apply','sync/preview','sync/apply'].includes(action)) return
    const saved = source(body.novel_id,body.user_id)
    if (action.startsWith('sync/') && (!Number.isSafeInteger(body.import_id) || body.import_id < 1)) fail(422,'请先选择已导入的短剧记录')
    if (body.sync?.overwrite_conflicts || body.sync?.items?.some(item=>item.action==='overwrite')) fail(422,'人工修改的短剧集必须保留，请跳过冲突项')
    if (body.options?.background_mode === 'ai') fail(422,'短剧导入不执行额外模型生成，请选择设定摘要')
    const {data} = await remote(action,{source:saved,source_hash:body.source_hash,options:{...body.options,auto_extract:false,auto_pipeline:false},...(body.import_id?{import_id:body.import_id}:{}),...(body.sync?{sync:body.sync}:{})})
    return {status:200,body:data}
  }
}
