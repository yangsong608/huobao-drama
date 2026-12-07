# P05ai：完整应用正常页面摄影到显式采用验证

## 范围与方法

依据P05/P06正常入口可操作、数据来源一致与审核后显式采用要求。本批未修改业务代码，验证P05ah最终源码。full-ui-runtime.mts使用SQLite backup API复制既有隔离库和workspace/static，新增镜头2，不修改原服务或生产目录。完整导入backend/src/index.ts，运行真实周期worker、Hono路由、摄影Agent、OpenAI图片适配器、图片完成回调和视觉审核服务。

所有模型请求仅允许https://example.invalid，响应由本地替身提供。摄影返回结构化构图，图片返回实际可解码640x360纯绿色PNG，视觉返回全通过检查。该纯色图仅用于协议与文件流转，不具备内容验收意义。全程页面按钮操作，没有通过测试路由手动调用worker或直接写终态。

## 实际结果

- 隔离目录：C:/Users/Administrator/AppData/Local/Temp/huobao-p05ai-Bs4Zw2；PID10452，5694。本批进程已停止。
- 页面选择镜头2→创建工单2 ready v0→运行摄影 queued v1→周期worker完成构图awaiting_media v3→生成开场图片running v4→适配器base64完成回调awaiting_visual_review v5→运行画面审核v6→周期worker签审signed v7→点击采用adopted v8。
- verify-runtime.mts对停止后的SQLite和PNG只读断言通过；runtime-results.json包含完整事件和调用记录。
- 图片任务crewCompositionEventId与候选compositionEventId均指向构图事件3。视觉报告指向图片事件4、compositionProven=true；采用事件7指向图片4和审核6。镜头首帧URL与候选一致，首帧revision=1，文件SHA256与登记一致。原镜头1首帧仍null。
- 调用顺序严格photography→image→vision，各1次，无真实网络供应商调用。
- 前端使用tmp/p05ab-build-gUy8g4/output/public，业务前端本批无变更；后端最终全量2158/2158与typecheck证据见P05ah。

## 截图与偏离

- evidence/02-image-callback-work-status.jpg：待画面审核v5、构图与图片交付记录。SHA256 07FE30B229383D0B0B20A9EB8F0C21DCA73C9F7A3D7C6E17CCB9CC580D75DBF7。
- evidence/05-adopted-v8-current-frame.jpg：已采用v8、当前首帧实际显示绿色PNG。SHA256 408FDCFED6485B9296064C0EE06AF058DA785C8DA11428C0AAB3A7F789FF412E。
- 01截图滚动过远仅显示其他区域，不作图片回调状态证据；03未框入signed状态行，不作签审状态截图；04可见采用事件但头部被裁，不作v8截图。保留这些中间截图并明确限制，以02/05和数据库结果为有效证据。
- 首帧采用后预览显示接近方形，原始文件实际16:9，需后续检查预览容器样式；不宣称UI比例已完善。

本批完成受控条件下正常UI完整首帧链。没有真实构图/画面质量、真实供应商时延与故障、视频、双集、声音导出或安装候选验收。退回后的修订入口和未知提交人工核对仍缺闭环；P05/P06整卡未关闭。
