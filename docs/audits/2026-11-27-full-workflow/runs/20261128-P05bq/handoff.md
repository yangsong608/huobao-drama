# P05bq: 金额汇总布局与结算后再次预约

关联P05/P08。OpeningCrewWork将金额汇总改为四行：占用/预占/实际/可用；全部直接读取服务端monetaryBudget，不在UI计算。限制flex子项、费用输入/文本域与按钮宽度，避免窄栏横向裁切。

验证：前端931/931，当前源码独立构建yWjWxp及相关diff-check通过。完整index隔离C:/Users/Administrator/AppData/Local/Temp/huobao-p05am-cHSfvI，5694/PID984。复用P05bp受控三任务完成/300预占/三笔25分最终费用路径，再为镜头3同输入创建work4，reserveCrewAttempt成功新增task11：actual75、held100、committed175、remaining125，历史三笔结算与工单3 signed v11保留。

当前构建页面截图01-budget-reused-layout.png显示work4 v1四项金额完整，新旧工单共享175/300。只读DOM测量两个work-budget均clientWidth=scrollWidth=291，四子行同样291无横向溢出。ui-ax.txt、runtime.log、frontend-tests.log、build.log及reuse-budget-runtime.mts留证。自有服务已停止。

偏离检查：未新增金额事实来源。此处再次预约成功证明事务可复用已结算余额；task11仍reserved，未证明后续摄影模型请求执行。摄影构图/图片/视觉/费用均受控fixture，非真实账单与内容验收。此次截图为1280x720内291px侧栏，不代表移动端全工作台验收；费用表单样式已约束但未完整打开逐项截图。全岗位、项目/集预算、费用更正、双集、声音导出与安装等仍待后续。
