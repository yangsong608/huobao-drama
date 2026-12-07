# T03.2 live DOM 验收（2026-11-23）

- 环境：隔离 seed `/tmp/t032-ui.2n2gWn`（实际仓库 tmp 下），后端 `127.0.0.1:5791`，现有 `frontend/.output/public` 构建。
- 操作：D1 镜头预演弹窗；chrome-devtools 页宽 1440×900；浏览器 accessibility snapshot 与 DOM 文本。
- 结果：
  - 动作事件链 1 条；setup/contact/result 三事件均显示描述、参与者、走位/方向、道具、前→后状态、可剪点。
  - 覆盖 5 条：main/geography/reaction×2/insert 均显示 shotRef、参与者、目的。
  - 连续性状态 2 条；展开 D1-SH01 后显示 **17 项**入/出字段（姿态、画面位置、视线、朝向、服装、持有道具、持物手别、道具状态、光线、天气、时段、门窗、地标、群演、特效、速度、伤痕）。
  - 推断/示意标记可见：“白模示意，不是成片首帧”“人物出入未记录”“旧分镜/D1 未写人物出入”。
  - `document.documentElement.scrollWidth = 1440`，与 1440 视口一致，无页面级横向溢出。
  - 门禁显示“通过 · 错误 0 · 警告 2”，未把警告误报为零。
- 证据：[截图](t03-2-director-preview.png)（browser-use 窄视口）、[chrome-devtools 页面快照](t03-2-live-dom.md)（本文件记录 1440 DOM 结果）。
- 边界：本 seed 的 continuity changes 为空，因此 live DOM 未展示“变化依据”行；该行由 `frontend/tests/director-continuity.test.mjs` 的 changeSourceText 测试覆盖。未验证真实表演、口型、音色；归 T11。