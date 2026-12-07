/**
 * 架构级回归：计划切片上限必须与视频请求上限同源。
 *
 * 事故形态：计划按 MiniMax 云端 H3（15 秒）切出 8.3 秒单切片，
 * 实际生成本地/自建网关 H3 在 720p 只有 8 秒，任务到厂商层才被拒绝，
 * 整条视频链卡在单镜上，而 P3 门禁还显示通过。
 *
 * 约束：同一份能力表 + 同一组 (provider, model, resolution, capabilityOptions)
 * 必须同时对「切片」和「请求」给出同一个上限。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')

function moduleUrl(relative) {
  return pathToFileURL(path.join(root, relative)).href
}

function runTs(script) {
  const tmp = path.join(here, `.tmp-envelope-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`)
  fs.writeFileSync(tmp, script, 'utf-8')
  try {
    return execFileSync(process.execPath, [tsxCli, tmp], { cwd: root, encoding: 'utf-8', timeout: 60000 })
  } finally {
    fs.unlinkSync(tmp)
  }
}

function runProbe(body) {
  return runTs(`
    const capabilities = await import(${JSON.stringify(moduleUrl('src/services/model-capabilities.ts'))});
    const profileModule = await import(${JSON.stringify(moduleUrl('src/services/generation-profile.ts'))});
    const H3 = { provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' };
    ${body}
  `).trim()
}

test('本地 H3 与云端 H3 的 720p 时长上限不同，必须按真实环境取', () => {
  const out = JSON.parse(runProbe(`
    console.log(JSON.stringify({
      local: capabilities.videoMaxDuration(H3.provider, H3.model, H3.resolution, { localShim: true }),
      cloud: capabilities.videoMaxDuration(H3.provider, H3.model, H3.resolution, {}),
    }));
  `))
  assert.equal(out.local, 8)
  assert.equal(out.cloud, 15)
  assert.notEqual(out.local, out.cloud, '本地与云端上限若相同，本用例已失去意义')
})

test('计划档位上限与请求校验上限一致', () => {
  const out = JSON.parse(runProbe(`
    const local = profileModule.resolveGenerationProfile({ ...H3, capabilityOptions: { localShim: true } });
    const cloud = profileModule.resolveGenerationProfile(H3);
    console.log(JSON.stringify({
      localProfile: local.maxSeconds,
      localRequest: capabilities.videoMaxDuration(H3.provider, H3.model, H3.resolution, { localShim: true }),
      cloudProfile: cloud.maxSeconds,
      cloudRequest: capabilities.videoMaxDuration(H3.provider, H3.model, H3.resolution, {}),
    }));
  `))
  assert.equal(out.localProfile, out.localRequest)
  assert.equal(out.cloudProfile, out.cloudRequest)
  assert.equal(out.localProfile, 8)
})

test('超过上限的镜头切成多片，每片都在信封内且覆盖完整时间线', () => {
  const out = JSON.parse(runProbe(`
    const profile = profileModule.resolveGenerationProfile({ ...H3, capabilityOptions: { localShim: true } });
    const plan = { shots: [{ shotId: 'S01-03', order: 1, startSeconds: 0, endSeconds: 8.3, durationSeconds: 8.3, function: 'action', transitionIn: 'cut', beatCount: 2, dialogueLineCount: 0 }], totalDuration: 8.3 };
    const slices = profileModule.sliceEditorialShots(plan, profile);
    console.log(JSON.stringify({ maxSeconds: profile.maxSeconds, minSeconds: profile.minSeconds, slices }));
  `))
  assert.ok(out.slices.length > 1, '8.3 秒超过 8 秒上限必须切片')
  for (const slice of out.slices) {
    assert.ok(slice.generationSeconds <= out.maxSeconds, `${slice.sliceId} 生成时长 ${slice.generationSeconds} 超过上限`)
    assert.ok(slice.generationSeconds >= out.minSeconds, `${slice.sliceId} 生成时长低于下限`)
  }
  const covered = out.slices.reduce((sum, slice) => sum + slice.timelineSeconds, 0)
  assert.ok(Math.abs(covered - 8.3) < 0.15, `切片必须覆盖整段时间线，实际 ${covered}`)
})

test('上限内的镜头仍然只切一片', () => {
  const out = JSON.parse(runProbe(`
    const profile = profileModule.resolveGenerationProfile({ ...H3, capabilityOptions: { localShim: true } });
    const plan = { shots: [{ shotId: 'S01-01', order: 1, startSeconds: 0, endSeconds: 4, durationSeconds: 4, function: 'establishing', transitionIn: 'cut', beatCount: 1, dialogueLineCount: 0 }], totalDuration: 4 };
    console.log(JSON.stringify({ count: profileModule.sliceEditorialShots(plan, profile).length }));
  `))
  assert.equal(out.count, 1)
})
