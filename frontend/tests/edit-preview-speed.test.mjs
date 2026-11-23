import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createI18n } from 'vue-i18n'

const require = createRequire(import.meta.url)
// Compile the real preview and subtitle components; only Nuxt auto-imports/aliases
// are resolved here. No replacement controls or media logic are supplied by tests.
async function loadComponent(relativePath) {
  const url = new URL(relativePath, import.meta.url)
  const { descriptor } = parse(readFileSync(url, 'utf8'))
  const compiled = compileScript(descriptor, { id: relativePath, inlineTemplate: true })
  const autoImports = ['ref', 'computed', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick']
    .filter(name => !compiled.bindings[name])
  let code = `import { ${autoImports.join(', ')} } from 'vue';\n` + compiled.content
  const dependencies = [...code.matchAll(/from ['"]([^'"]+)['"]/g)].map(match => match[1])
  for (const dep of new Set(dependencies)) {
    const resolved = dep.startsWith('~/')
      ? dep.endsWith('.vue')
        ? await loadComponent(`../app/${dep.slice(2)}`)
        : new URL(`../app/${dep.slice(2)}.ts`, import.meta.url).href
      : pathToFileURL(require.resolve(dep)).href
    code = code.replaceAll(`from '${dep}'`, `from '${resolved}'`).replaceAll(`from "${dep}"`, `from '${resolved}'`)
  }
  return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
}
const { default: EditPreview } = await import(await loadComponent('../app/components/edit/EditPreview.vue'))
const messages = JSON.parse(readFileSync(new URL('../app/locales/zh.json', import.meta.url), 'utf8'))

for (const speed of [0.5, 1, 1.5, 2]) {
  test(`预览${speed}倍速只暴露一个原生选中单选项，组有可访问名称`, async () => {
    const app = createSSRApp(EditPreview, { previewSpeed: speed })
      .use(createI18n({ legacy: false, locale: 'zh', messages: { zh: messages } }))
    const html = await renderToString(app)
    const group = html.match(/<div[^>]*class="ed-transport-speed"[^>]*>([\s\S]*?)<\/div>/)
    assert.ok(group, '预览必须渲染倍速组')
    assert.match(group[0], /role="radiogroup"[^>]*aria-label="[^"]+"/)
    const inputs = [...group[1].matchAll(/<input\b[^>]*>/g)].map(match => match[0])
    assert.equal(inputs.length, 4, '四项必须暴露原生radio语义')
    assert.ok(inputs.every(input => /type="radio"/.test(input)))
    assert.equal(inputs.filter(input => /\schecked(?:\s|>)/.test(input)).length, 1)
    assert.match(inputs.find(input => /\schecked(?:\s|>)/.test(input)), new RegExp(`value="${speed}"`))
    assert.equal(new Set(inputs.map(input => input.match(/name="([^"]+)"/)?.[1])).size, 1)
  })
}
