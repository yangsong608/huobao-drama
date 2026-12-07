# P05bo: 提交未知后的独立重启与金额预占

关联P05/P08；本批为验证补证，无业务源码修改。隔离数据库由SQLite backup生成，完整index与当前前端49fxdf运行，所有外网请求受控，仅允许example.invalid图片请求并返回503。摄影构图通过正式recordCrewComposition登记受控交付，不代表摄影模型或内容验收。

摄影/场记发布预算500分CNY、每任务100分。新镜头3工单3：摄影任务8完成预占100，自动流程经实际图片适配器创建任务9并收到503；work3 v6与task9均submission_unknown，自动停止，金额预占200/500、实际0。尝试登记未知图片任务零费用被拒绝，预占不变。

停止本批PID15232后，以同一数据目录C:/Users/Administrator/AppData/Local/Temp/huobao-p05am-LSixJ0启动独立PID29104。恢复后两次只读SQLite断言通过（间隔覆盖多个worker tick）：两任务不增、task9和工单仍未知、两笔预占共200、无结算事件、calls.jsonl仅一条503请求。页面展示同样的v6/200分预占/自动停止，01-restarted-unknown-budget.png与ui-ax.txt留证；截图有限宽度下币种行末略裁，以AX补证，不宣称移动端布局通过。

证据：unknown-budget-runtime.mts、verify-restart.mts、runtime.log、restart.log、restart-verification.jsonl。5694本批两个自有进程均已停止。无真实供应商请求或费用。本批没有重新执行全量测试，因为未修改业务代码。

偏离检查：符合单一事实来源，金额来自任务不可变预占与费用事件，UI未另算额度。受控503不能证明供应商是否实际接单/收费，人工最终账单仍待真实核对。成功图片及视觉三笔预占、结算后余额使用、费用更正、全岗位/双集/声音导出/安装仍待后续。
