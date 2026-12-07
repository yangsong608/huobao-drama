# P05r 测试摘要

| 范围 | 命令 | 结果 | 说明 |
|---|---|---|---|
| 前端轮询专项 | `node --test tests/opening-crew-status.test.mjs` | 7/7 通过 | 延迟 API 合并/等待/错误传播与现有 UI 合同 |
| 后端工单专项 | `pnpm exec tsx --test tests/crew-profiles.test.ts` | 20/20 通过 | 隔离 SQLite、Hono list/detail/events 状态投影及迟到归档 |
| 后端类型 | `pnpm exec tsc --noEmit` | 通过 | 无诊断 |
| Nuxt 静态生成 | `NUXT_IGNORE_LOCK=1 pnpm exec nuxi generate` | 通过 | 既有重复导入、chunk size、Nitro 外部依赖 warning |
| 前端全量（构建后重跑） | `node --test tests/*.test.mjs` | 922/924 | 完整输出见 `frontend-full-postbuild.txt`；失败为 episode.vue 行数预算、旧 P0 预取审计与当前构建产物不匹配 |
| 目标 diff 检查 | `git diff --check -- backend/tests/crew-profiles.test.ts frontend/app/components/episode/OpeningCrewWork.vue frontend/tests/opening-crew-status.test.mjs` | 通过 | 本批代码改动 |
| 真实供应商 | 不适用 | 未调用 | 遵从非计费约束 |
| UI 状态跃迁截图 | Playwright stub；拦截全部非 GET | 受控 UI 通过 | 证据在 `../evidence/`；不代表后端或供应商状态跃迁 |
