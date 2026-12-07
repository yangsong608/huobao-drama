# P05m 批次交接：视觉审核入口验证与失败收敛

## 需求与依据

承接 P05l，核实场记视觉审核是否真正消费摄影工单冻结的视觉模型配置，并从用户入口执行独立审核。审核只针对已登记且字节指纹一致的图片候选；失败不能生成签审事件、不能自动采用图片，成功后才按独立场记岗位的量表记录结果。

## 实施与单一事实来源

- `executeVisualReview` 从当前工单读取冻结的 `reviewerProfileVersionId` 与其 `visionConfigId`，候选图片从来源事件/资产校验 URL、项目范围和 SHA-256 后读取字节；发送给视觉模型前做 JPEG resize/encode。
- OpenAI 兼容视觉调用使用标准 `data:image/jpeg;base64,...`；受控 fetch 测试通过解析请求 MIME 和 Sharp 解码尺寸核验，不把工具输出里的 base64 脱敏占位当作真实请求值。
- UI 的“运行画面审核”按钮提交候选 event ID 和乐观 revision 到 `/crew-works/:id/visual-review`。供应商异常时将预占任务及工单置为 failed；不会登记视觉通过事件、改变采用帧或自动签审。
- 图片生成任务执行器、正式审签后的显式采用入口仍未完成，本批不宣称 P05/P06 完成。

## 验证

- `backend`: `pnpm exec tsx --test tests/crew-profiles.test.ts`，17/17 通过；包括冻结配置读取、请求图片解码、候选审核/采用隔离，以及受控 HTTP 503 后的失败收敛。
- `backend`: `pnpm exec tsc --noEmit`，通过，无诊断输出。
- `frontend`: `node --test tests/opening-crew-status.test.mjs`，2/2 通过，覆盖缺件/退回状态和运行视觉审核入口的事件 ID/revision 负载。
- `git diff --check` 针对本批源和测试文件通过。
- 使用临时隔离 SQLite `C:\Users\Administrator\AppData\Local\Temp\huobao-p05m-isolated/db.sqlite3`、独立 Storage `.../static` 在 5679 启动当前后端；前端 Nuxt dev 在 3014。运行态打开 `/settings?tab=agents`，Agent 列表和摄影配置均可见，摄影工作包显示“生效未发布”；当前隔离环境无 AI 服务模型配置。截图由浏览器工具在本对话直接回传，已实际检查；该工具未提供把图像字节落盘到仓库的 API，因此 `evidence/` 暂无 PNG，不能称为已归档截图。
- 视觉请求和失败路径均通过 `globalThis.fetch` 替换成受控本地响应；没有真实供应商请求或费用。旧服务 5689/PID 20448 未触碰。

## 偏离与未完成

- 原批次要求的可落盘截图留证未满足：运行态图像已回传可视，但无法由当前截图工具写入本批 `evidence/`；与源码截图不同，此处确为浏览器运行画面，但归档文件缺失。
- 没有发布摄影/场记工作包、写入模型绑定或调用外部供应商。当前隔离 UI 如实显示未发布/未配置。
- 摄影图片生成执行器仍待实现；必须把图片生成 task 的创建、冻结 `imageConfigId`、错误/取消/重启收敛、工单版本状态和候选回调组成持久化链路，不能仅启用通用 `generateImage` 后以参数约定声称已完成。
- 审核 route 当前同步等待视觉模型响应；长时供应商请求可能占用 HTTP/UI 等待。应先核对现有 task worker 能否承载该工作包 task 类型，再决定后台执行/轮询；不得改变现有状态语义。

## 本批代码变更

- 测试修正受控图像检查：Base64 只在测试进程内解码并由 Sharp 读取元数据，日志不输出图像字节。
- 失败夹具将图片任务绑定在工单 running 状态后才调用候选完成回调，符合生产转换 `awaiting_media -> running(image task) -> awaiting_visual_review`。
- 新增受控 503 测试，验证审核 task/work failed、没有 `visual_review` 事件且首帧未采用。

## 下一批建议

实现摄影候选图片的任务执行器与持久化状态转换：输入只能来自当前 frozen crew work 的构图事件、prompt、参考媒体和 `imageConfigId`；图片 task 必须原子绑定 work/input/profile/config，重试/取消/重启不可重复计费或静默切换配置；完成时只登记候选，不自动审核/采用。配套受控 provider、失败/并发/重启测试、UI 状态按钮和隔离截图留证。
