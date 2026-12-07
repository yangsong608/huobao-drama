import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {localOrigin} from './drama-api.js'
import {fail} from './store.js'
const execute=promisify(execFile)
const fields=['role','scope','prompt','system','sessionId','title','json','selection']
const pick=body=>Object.fromEntries(fields.filter(key=>Object.hasOwn(body,key)).map(key=>[key,body[key]]))

/** AI capability only: this adapter never receives a novel store or business API. */
export function createAgentService({agent}) {
 return async ({method,path,body={},req})=>{
  if(method==='GET'&&path==='/api/agent-bridge/health')return {body:{service:'novel-studio-dsh-agent',...agent.status()}}
  if(method==='GET'&&path==='/api/agent-bridge/models')return {body:await agent.models()}
  if(method!=='POST'||path!=='/api/agent-bridge/run')return
  if(!/^[a-zA-Z0-9_-]{12,80}$/.test(body.instance_id||''))fail(422,'Agent 调用必须提供独立实例标识')
  if(typeof body.prompt!=='string'||!body.prompt.trim()||body.prompt.length>800000)fail(422,'Agent 提示内容无效')
  const input=pick(body);input.role=String(input.role||'author');input.scope=`external:${body.instance_id}:${String(input.scope||'')}`
  const controller=new AbortController(),cancel=()=>controller.abort(new Error('调用端已断开'))
  req?.on('aborted',cancel)
  try{return {body:await agent.run({...input,signal:controller.signal})}}
  finally{req?.off('aborted',cancel)}
 }
}
export function createDshAgentDiscovery({fetchImpl=fetch,origin=process.env.NOVEL_STUDIO_DSH_AGENT_ORIGIN}={}) {
 let cached,expires=0
 return async()=>{
  if(cached&&Date.now()<expires)return cached
  const ports=new Set([55137])
  if(!origin)try{const {stdout}=await execute('/usr/sbin/lsof',['-nP','-iTCP','-sTCP:LISTEN','-Fn'],{timeout:2000,maxBuffer:1048576});for(const line of stdout.split('\n')){const m=/^n(?:127\.0\.0\.1|\[::1\]):(\d+)$/.exec(line);if(m)ports.add(Number(m[1]))}}catch{}
  const candidates=origin?[localOrigin(origin)]:[...ports].slice(0,48).map(port=>`http://127.0.0.1:${port}`)
  const results=await Promise.all(candidates.map(async candidate=>{try{const res=await fetchImpl(candidate+'/yinghui/api/agent-bridge/health',{signal:AbortSignal.timeout(900),redirect:'error'});if(res.ok&&(await res.json()).service==='novel-studio-dsh-agent')return candidate}catch{};return null}))
  cached=results.find(Boolean);if(!cached)fail(503,'请启动已更新小说工坊插件的 DSH，火宝只通过 DSH Agent 进行 AI 生成')
  expires=Date.now()+10000;return cached
 }
}
export function createRemoteAgentBridge({instanceId,fetchImpl=fetch,discover=createDshAgentDiscovery({fetchImpl})}) {
 let closed=false,connected=false
 const active=new Set()
 return {
  available:()=>!closed,
  status:()=>({available:!closed,runtime:'dsh-agent-remote',connected,active:active.size}),
  async models(){
   if(closed)fail(503,'DSH Agent 连接已关闭')
   const origin=localOrigin(await discover())
   const response=await fetchImpl(origin+'/yinghui/api/agent-bridge/models',{signal:AbortSignal.timeout(15000),redirect:'error'})
   const body=await response.json();if(!response.ok)fail(response.status,'DSH 模型目录加载失败')
   if(!Array.isArray(body.models))fail(502,'DSH 模型目录返回无效')
   return body
  },
  async validateSelection(selection){
   if(!selection||typeof selection!=='object'||Array.isArray(selection)||Object.keys(selection).some(key=>!['provider','model','reasoningEffort'].includes(key))||!['provider','model'].every(key=>typeof selection[key]==='string'&&selection[key].trim())||(selection.reasoningEffort!==undefined&&(typeof selection.reasoningEffort!=='string'||!selection.reasoningEffort.trim())))fail(422,'DSH 模型选型无效')
   const catalog=await this.models()
   if(closed)fail(503,'DSH Agent 连接已关闭')
   if(catalog.errors?.some(error=>error.provider===selection.provider))fail(503,'所选 DSH 模型目录暂时不可用，请稍后重试')
   if(!catalog.models.some(model=>model.provider===selection.provider&&model.id===selection.model))fail(422,'所选 DSH 模型不在当前可用目录中，请重新选择模型')
   return {provider:selection.provider,model:selection.model,...(selection.reasoningEffort===undefined?{}:{reasoningEffort:selection.reasoningEffort})}
  },
  async run(input){
   if(closed)fail(503,'DSH Agent 连接已关闭')
   const controller=new AbortController(),cancel=()=>controller.abort(input.signal?.reason)
   input.signal?.addEventListener('abort',cancel,{once:true});if(input.signal?.aborted)cancel();active.add(controller)
   try{
    const origin=localOrigin(await discover())
    const response=await fetchImpl(origin+'/yinghui/api/agent-bridge/run',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...pick(input),instance_id:instanceId}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(310000)]),redirect:'error'})
    const body=await response.json();if(!response.ok)fail(response.status,body.detail||'DSH Agent 调用失败')
    if(typeof body.text!=='string'||!body.sessionId)fail(502,'DSH Agent 返回无效')
    connected=true;return body
   }catch(error){connected=false;throw error}finally{active.delete(controller);input.signal?.removeEventListener('abort',cancel)}
  },
  async dispose(){closed=true;for(const controller of active)controller.abort(new Error('小说工坊正在关闭'))},
 }
}
