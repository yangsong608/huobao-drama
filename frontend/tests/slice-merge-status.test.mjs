import { test } from 'node:test'
import assert from 'node:assert/strict'
const module = await import('../app/utils/slice-merge-status.js').catch(() => ({}))
test('刷新后的任务params显示实际硬切和降级原因，不误报无缝完成', () => {
  assert.equal(typeof module.sliceMergePresentation, 'function')
  const task = JSON.parse(JSON.stringify({ params: JSON.stringify({ v3SliceMerge: { requested: 'seamless', actual: 'cut', fallback: true, reason: 'transition_failed' } }) }))
  assert.deepEqual(module.sliceMergePresentation(task), { requested: 'seamless', actual: 'cut', fallback: true, reason: 'transition_failed' })
})
test('历史任务缺少结果或坏格式时不推断成功；正常无缝如实展示', () => {
  assert.equal(typeof module.sliceMergePresentation, 'function')
  for (const task of [{}, {params:'bad'}, {params:'{"v3SliceMerge":{"actual":"seamless"}}'}]) assert.equal(module.sliceMergePresentation(task), null)
  assert.deepEqual(module.sliceMergePresentation({params:JSON.stringify({v3SliceMerge:{requested:'seamless',actual:'seamless',fallback:false,reason:null}})}), {requested:'seamless',actual:'seamless',fallback:false,reason:null})
})

test('真实预览组件按正在观看的历史版本显示降级，切换正常版本更新文案', async () => {
  const { readFileSync } = await import('node:fs')
  const { createRequire } = await import('node:module')
  const { pathToFileURL } = await import('node:url')
  const { parse, compileScript } = await import('@vue/compiler-sfc')
  const { createSSRApp } = await import('vue')
  const { renderToString } = await import('vue/server-renderer')
  const { createI18n } = await import('vue-i18n')
  const require = createRequire(import.meta.url)
  const source = readFileSync(new URL('../app/components/episode/SliceMergeStatus.vue', import.meta.url),'utf8')
  const { descriptor } = parse(source)
  let code = compileScript(descriptor,{id:'seam-status',inlineTemplate:true}).content
  for (const dep of ['vue','vue-i18n']) code = code.replaceAll(`from '${dep}'`, `from '${pathToFileURL(require.resolve(dep)).href}'`).replaceAll(`from "${dep}"`, `from '${pathToFileURL(require.resolve(dep)).href}'`)
  code = code.replace('../../utils/slice-merge-status.js',new URL('../app/utils/slice-merge-status.js',import.meta.url).href)
  const { default: component } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
  const messages = JSON.parse(readFileSync(new URL('../app/locales/zh.json',import.meta.url),'utf8'))
  const tasks = [
    {local_path:'new.mp4',params:JSON.stringify({v3SliceMerge:{requested:'seamless',actual:'seamless',fallback:false,reason:null}})},
    {localPath:'old.mp4',params:JSON.stringify({v3SliceMerge:{requested:'seamless',actual:'cut',fallback:true,reason:'transition_failed'}})},
  ]
  async function render(mediaPath) {
    return renderToString(createSSRApp(component,{tasks,mediaPath}).use(createI18n({legacy:false,locale:'zh',messages:{zh:messages}})))
  }
  const degraded = await render('old.mp4')
  assert.match(degraded,/实际接缝：硬切/)
  assert.match(degraded,/转场处理失败/)
  const normal = await render('new.mp4')
  assert.match(normal,/实际接缝：无缝淡化/)
  assert.doesNotMatch(normal,/转场处理失败|已降级/)
  assert.doesNotMatch(await render('untracked.mp4'),/实际接缝/)
})
