# P05t 批次交接：静态首页路由样式预取

## 需求与范围

承接 P05s。静态生成首页包含 Nuxt manifest 递归生成的路由 CSS `rel=prefetch`，即使 episode/edit 页面 JavaScript 不在首屏脚本预取清单中，重型路由样式仍可能被浏览器首屏请求。另发现 NuxtLink 可见性预取与 entry manifest 静态动态依赖预取是两条独立链路。本批关闭 CSS 静态 hint，并关闭 NuxtLink 的 visibility 预取、改为 interaction 预取；但静态 script 清单仍递归包含多条 chunk，浏览器冷启动日志仍看到 route/CSS GET，故首屏 Network 验收未完成。

## 事实来源、约束与方法

- 构建 manifest 是资源类型和产物归属的事实来源；CSS 资源统一由 `resourceType === 'style'` 识别，不按哈希文件名猜测。
- `vue-bundle-renderer` 的 `normalizeViteManifest()` 默认把非字体资源标为 prefetch；`precomputeDependencies()` 将 manifest 的 CSS/asset 依赖递归收集，渲染器只有在资源 `prefetch` 为真时才输出 `rel=prefetch`。
- Nuxt `build:manifest` hook 在 normalize 后、precompute 前执行；本批将 style 的 `prefetch` 设为 false，保留 JS 与其他资源标记，并保留各模块的 CSS 依赖供动态路由加载。NuxtLink 默认改为仅在 interaction 时预取。
- 不修改 node_modules、锁文件或依赖版本；不放宽测试门槛；不触碰旧服务 `5689/PID 20448`；不调用 API 写请求或真实/付费供应商。

## 实施

- `frontend/nuxt.config.ts`：新增 `build:manifest` hook，仅将 `resourceType === 'style'` 的资源标记为 `prefetch = false`；NuxtLink 改为交互预取。
- `frontend/tests/tablet-acceptance.test.mjs`：保留从入口路由表解析 episode/edit 哈希 JS chunk 的断言，新增构建 index 不得含 `rel=prefetch as=style` 的产物断言、manifest 策略及 NuxtLink 交互预取策略断言。

## 验证

- 首次预取专项在旧 `.output` 上执行时失败：发现 11 条 style prefetch。该结果来自策略生效前的旧构建，保留为基线证据；没有为通过而跳过或改写产物断言。
- `NUXT_IGNORE_LOCK=1 pnpm exec nuxi generate`：通过。既有重复导入、超大 chunk 与 Nitro cache-driver 外部依赖警告仍存在。
- 新 `.output/public/index.html`：`rel=prefetch as=style` 为 0；入口 `modulepreload` 为 1；script prefetch 为 26。
- `node --test tests/tablet-acceptance.test.mjs tests/refactor-budget-guard.test.mjs`：16/16 通过。
- 前端 `node --test tests/*.test.mjs`：926/926 通过。
- 后端 `pnpm run typecheck`：通过；初次在仓库根目录执行 `pnpm exec tsc --noEmit` 找不到根目录 tsc，随后改用 backend 定义的脚本。
- 目标文件 `git diff --check`：通过。
- 新构建产物已确认 `prefetchOn:{visibility:!1,interaction:!0}`。本地静态生产预览冷启动日志仍在同一时间窗观察到入口 CSS、多条 CSS 与 script 请求；服务端日志没有浏览器 initiator、缓存或发现时序，无法定位 CSS 请求源。

## 截图与边界

- `evidence/01-preview-home.jpg`：生产静态构建的本地首页浏览器截图，33,595 字节，SHA-256 `CA73B26FF4374304395C7B832EF4196E75E1D3958CE03E52B6AFF47F8D6BF6F2`。截图证明本批构建在隔离预览中的首页可渲染，不证明 API 工单、AI 生成、动态页面导航或真实 Network 行为。
- 生成 HTML 资源提示断言证明静态文档没有 `as=style` 的 `rel=prefetch`，但静态 script prefetch 仍为 26 条。HTML 的 entry modulepreload/manifest 动态依赖可能继续把 route JS/CSS 带入下载；冷启动服务日志见多个 CSS GET，与“首屏完全不取重型路由 CSS”的结论不符。浏览器适配层没有 CDP Network initiator 或性能资源 API，尚不能准确归因，动态导航后的 CSS 也未验。
- 本地预览没有后端 API；首页呈现 0 项目空状态。本批没有创建或修改任何项目数据。关闭首次使用引导时 UI 尝试 `PUT /api/v1/settings/tours-seen`，静态服务器返回 404；该请求没有后端处理器和数据副作用，是隔离环境缺 API 的证据。
- 未触碰旧服务，未调用真实供应商；不涉及真实内容/费用或 AI 交付验收。

## 偏离与结论

- NuxtLink 可见性预取策略已关闭并可从构建 bundle 核验，但不能消除由 entry manifest 动态依赖生成的静态脚本清单。CSS GET 仍可见，无法证明性能目标已达到。
- P05t 有效完成 CSS 类型标记治理和 NuxtLink 预取策略调整；首屏下载行为与动态导航正确性尚未验。该限制是浏览器 Network 观测能力，不是真实供应商阻断。
- P05/P06、整体计划均未关闭。

## 后续

在支持 CDP Network 的 Playwright 环境中冷缓存打开首页并导航至 episode/edit，记录 HTML hints、静态 entry 依赖和每个请求的 initiator；定位 entry manifest 为什么递归带出 route chunks，并验证动态导航后 CSS 成功加载。只有证据证明首屏不下载重型 route CSS 后才关闭性能项。真实供应商/付费调用仍保持单独授权门禁。
