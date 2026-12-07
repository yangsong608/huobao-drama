# P05s 批次交接：页面预算恢复与当前构建路由块审计

## 目标

承接 P05r 全量前端 922/924 的两项失败。按单一事实来源原则，episode 首帧工作区只读取当前分镜/工单状态；页面继续做编排和状态传递，不扩大冻结预算。首屏预取验收须从当前构建入口路由表解析哈希 chunk，不能依赖 chunk 文件名含 `episode`/`edit`。

## 实施

- 新增 `OpeningFrameActions.vue`，承接首帧生成/候选登记操作；新增 `OpeningFramePanel.vue`，承接上一镜参考、当前首帧、工单、候选媒体列表、显式采用/删除/预览操作。
- `episode.vue` 将该面板作为状态投影与动作回调适配层；没有更改后端数据来源、工单合同、执行/审核/采用业务规则。
- `episode.vue` 为 9417 行（冻结上限 9438）；未调整预算。
- 更新帧资产结构测试，跟随首帧操作移入 `OpeningFramePanel`；为两个新 SFC 显式导入 `useI18n`。
- 更新 `tablet-acceptance.test.mjs`：从 `index.html` 入口 module script 读取当前入口 JS，根据命名路由 `drama-episode`、`drama-episode-edit` 解析动态 import chunk，并断言这些页面 JS 不属于 HTML 的 script preload/prefetch 清单。哈希资源不可按文件名关键词审计。
- 没有改 Nuxt prefetch 实现；尝试中的 `vite.build.modulePreload.resolveDependencies` 被撤回，因为构建证据证明它不影响 Nitro 生成的 `rel=prefetch` 清单。

## 验证

- `node --test tests/tablet-acceptance.test.mjs tests/refactor-budget-guard.test.mjs`：14/14 通过。
- `node --test tests/refactor-budget-guard.test.mjs tests/opening-crew-status.test.mjs`：12/12 通过。
- 前端全量 `node --test tests/*.test.mjs`：924/924 通过。
- 后端 `pnpm exec tsc --noEmit`：通过。
- `NUXT_IGNORE_LOCK=1 pnpm exec nuxi generate`：通过。既有重复导入、超大 chunk 和 Nitro cache-driver 外部依赖警告仍在。
- 新构建的 `index.html` 有 1 条 modulepreload、25 条 script prefetch；入口路由表将 episode 页映射到 `BOy0eSfq.js`、edit 页映射到 `CF6kE567.js`，两者不在 HTML script preload/prefetch 清单中。
- `git diff --check`（本批目标代码和测试）通过。

## 截图及限制

- 本批用只读静态服务在 `http://127.0.0.1:4175` 打开首页，所有非 GET 及 `/api`、`/static` 请求均由服务端 403 拒绝。页面显示空项目状态及服务不可用通知，说明 API 未接入。
- 真实浏览器截图已归档为 `evidence/01-static-isolated-home.jpg`，文件 21,067 字节，SHA-256 `B1C153D365430BAA0F6F28BF7FB030AFAA2D341714BED9959531664AAC6062BF`；复核 JPEG 签名 `FF D8 FF E0`。截图包含首页首次使用引导遮罩，证明静态构建页面已加载，不证明工单或真实业务数据。
- 浏览器 `evaluate` 的资源性能读取因受控标签页未提供 `window.performance` 而失败；真实 Network 请求未验。
- 4175 静态只读预览由本批启动，已按核实的 PID 13248 停止并确认端口释放。
- 本批未调用 API 写请求、真实供应商或付费任务；不触碰 5689/PID 20448。

## 偏离及结论

- 原测试以 URL 文件名检查 `episode/edit/mix`，但生产 chunk 为哈希名；属于审计实现偏离而非生产回归。本批改为由入口命名路由追踪页面模块，验证目标不变。
- 当前构建 HTML 的大量资源链接是 Nuxt/Nitro 资源依赖预取。只验证已映射到页面的 JS chunk 不入列表，不足以证明所有 route CSS 未预取或真实网络首屏成本达标；需后续以浏览器 Network 和 P0 25 项清单复测。
- P05、P06 和整体计划均未关闭。双集内容、真实供应商、真实环境工单跃迁、安装候选/包体及截图文件留证仍待验。

## 后续动作

1. 用浏览器 DevTools/受支持 Playwright/CDP 采集初始加载资源，确认重路由 JS/CSS 与带宽行为；定位 Nitro 预取来源后单独实施生产修复并重新构建。
2. Network/预取复验后再按计划继续真实隔离 API/状态工作流批次；供应商调用需保留为独立授权与真实账户条件门禁。
