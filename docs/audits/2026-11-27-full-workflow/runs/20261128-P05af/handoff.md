# P05af：审核派发前失效状态对齐

依据详细计划R07/R09/P05：输入或候选在排队后变化，不能发往模型，也不能显示为普通供应商失败。本批在crew-visual-review.ts使用明确的VisualReviewInputExpired区分输入/图片指纹失效。任务失败保留原因，所属工单expired；供应商失败仍failed，读取竞争仍保持独立错误类型和已有回执恢复规则。

## 验证

- 后端crew-profiles、episode-task-center、episode-generation-tasks-clear：38/38。
- 新增两种真实排队后变更负例：修改镜头actionStart；替换同地址PNG字节。真实worker均不调用fetch，工单expired、任务failed且原因可读，不产生visual_review_received/visual_review事件。
- 后端typecheck通过；相关业务及测试文件diff-check通过。
- full-runtime.mts从P05ad验证脚本建立新副本，审核queued后改变输入，导入完整index运行周期worker。TEMP/huobao-p05af-c8TVi4，PID21148，5694。API读回expired/revision4，受控模型调用文件不存在，证明本脚本未触发模型替身。
- evidence/01-expired-before-review-dispatch.jpg显示“已过期v4”和原图片候选历史，没有审核/采用入口。SHA256 29A04C302CA1C4B95D69F77D697E4DD6225C56DDAA30B5C0815FC9DF025B6730。
- 本批独立进程已停止，未操作既有服务。

## 偏离及下一步

截图验证输入变更场景，图片字节变更由专项测试证明。前端本批无修改，使用P05ac同源码构建；没有重复前端全量。图片为纯色夹具，无真实供应商或内容验收。

未宣称跨数据库/文件系统原子快照，图片转换期间的输入变化仍依赖结果登记时的新鲜度检查；临时文件丢失与确定性图片变更不是相同错误。未知提交的人工核对流程、供应商查询/取消、全岗对位、双集媒体与安装候选仍待继续，P05/P06未关闭。
