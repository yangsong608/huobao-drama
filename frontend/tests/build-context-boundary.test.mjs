import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const testsDir = path.dirname(fileURLToPath(import.meta.url))
const frontendRoot = path.resolve(testsDir, '..')
const repoRoot = path.resolve(frontendRoot, '..')
const dockerfile = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf8')
const stageStart = dockerfile.indexOf('AS frontend-build')
const stageEnd = dockerfile.indexOf('AS backend-build')
const frontendStage = dockerfile.slice(stageStart, stageEnd)

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(js|ts|vue|mjs)$/.test(entry.name) ? [full] : []
  })
}

function backendImports(file) {
  const source = fs.readFileSync(file, 'utf8')
  const specifiers = []
  const patterns = [
    /(?:from|import)\s*['"]([^'"]*\/backend\/[^'"]*)['"]/g,
    /import\(\s*['"]([^'"]*\/backend\/[^'"]*)['"]\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1])
  }
  return specifiers
}

test('前端跨包导入的 backend 文件都被 Docker 前端构建阶段显式复制', () => {
  const violations = []
  for (const file of sourceFiles(path.join(frontendRoot, 'app'))) {
    for (const specifier of backendImports(file)) {
      const resolved = path.resolve(path.dirname(file), specifier)
      const relative = path.relative(repoRoot, resolved).split(path.sep).join('/')
      if (!fs.existsSync(resolved)) {
        violations.push(`${path.relative(repoRoot, file)}: 导入不存在 ${relative}`)
        continue
      }
      const copyLine = `COPY ${relative} /build/${relative}`
      if (!frontendStage.includes(copyLine)) {
        violations.push(`${path.relative(repoRoot, file)}: Dockerfile 前端阶段缺少 "${copyLine}"`)
      }
    }
  }
  assert.deepEqual(violations, [])
})