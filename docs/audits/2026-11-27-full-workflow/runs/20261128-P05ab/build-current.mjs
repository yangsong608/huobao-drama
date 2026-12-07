import path from 'node:path'
import fs from 'node:fs/promises'
import { loadNuxt, buildNuxt, writeTypes } from '../../../../../frontend/node_modules/@nuxt/kit/dist/index.mjs'

await fs.mkdir(path.resolve('tmp'), { recursive: true })
const root = await fs.mkdtemp(path.resolve('tmp/p05ab-build-'))
await fs.symlink(path.resolve('frontend/node_modules'), path.join(root, 'node_modules'), 'junction')
const nuxt = await loadNuxt({ cwd: path.resolve('frontend'), ready: false, overrides: {
  dev: false, _generate: true, buildDir: path.join(root, '.nuxt'),
  nitro: { static: true, preset: 'static', output: { dir: path.join(root, 'output'),
    publicDir: path.join(root, 'output/public'), serverDir: path.join(root, 'output/server') } },
} })
try {
  await nuxt.ready()
  await writeTypes(nuxt)
  await buildNuxt(nuxt)
  console.log(JSON.stringify({ root, frontendRoot: path.join(root, 'output/public'), mode: 'isolated-current-source-build' }))
} finally { await nuxt.close() }
