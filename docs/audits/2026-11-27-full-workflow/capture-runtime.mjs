import { writeFile } from 'node:fs/promises'

const endpoints = {
  segments: '/episodes/3/script-segments',
  plan: '/storyboard-v2/plans/latest/3?kind=v3',
  pipeline: '/pipelines/runs/latest/3',
  storyboards: '/episodes/3/storyboards',
  preflight95: '/storyboards/95/preflight',
  acceptance95: '/storyboards/95/acceptance',
  voiceAuditions1: '/voices/1/auditions',
  lines: '/episodes/3/lines',
  assets: '/episodes/3/props',
}
for (const [name, endpoint] of Object.entries(endpoints)) {
  const response = await fetch(`http://127.0.0.1:5688/api/v1${endpoint}`)
  const body = await response.json()
  await writeFile(new URL(`./evidence/runtime-${name}.json`, import.meta.url), JSON.stringify({
    capturedAt: new Date().toISOString(), endpoint, status: response.status, body,
  }, null, 2))
}
