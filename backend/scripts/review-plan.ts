import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  buildPlanDocumentForEpisode,
  renderPlanDocumentMarkdown,
} from '../src/services/storyboard-plan-document.js'

function arg(name: string): string {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? String(process.argv[index + 1] || '') : ''
}

async function main() {
  const episodeId = Number(arg('episode'))
  if (!Number.isSafeInteger(episodeId) || episodeId <= 0) {
    throw new Error('用法：npm run review:plan -- --episode <id> [--out <file>] [--provider <p> --model <m> --resolution <r>]')
  }
  const provider = arg('provider')
  const model = arg('model')
  const resolution = arg('resolution')
  const { episode, document } = await buildPlanDocumentForEpisode({
    episodeId,
    options: provider || model || resolution
      ? { profile: { provider, model, resolution } }
      : undefined,
  })
  const title = `第 ${episode.episodeNumber} 集 ${episode.title || ''} · 五层计划审核`
  const markdown = renderPlanDocumentMarkdown(document, title)
  const out = arg('out')
  if (out) {
    const target = resolve(out)
    writeFileSync(target, markdown, 'utf8')
    console.log(target)
  } else {
    console.log(markdown)
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})