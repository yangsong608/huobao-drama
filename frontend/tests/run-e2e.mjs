// 跨平台 E2E 启动器（Windows 不支持 scripts 中的 VAR=1 前缀）。
// 设置环境变量后用子进程运行 node --test。
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const testDir = dirname(fileURLToPath(import.meta.url))
const target = join(testDir, 'episode-full-flow.e2e.test.mjs')
const env = { ...process.env, HUOBAO_E2E: '1' }
const result = spawnSync(process.execPath, ['--test', target], { stdio: 'inherit', env })
process.exit(result.status ?? 1)
