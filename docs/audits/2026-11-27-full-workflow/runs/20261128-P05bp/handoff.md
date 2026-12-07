# P05bp: 成功路径三项预占与最终费用对账

关联P05/P08；证据补充，无业务源码修改。完整index与当前前端49fxdf在独立目录C:/Users/Administrator/AppData/Local/Temp/huobao-p05am-Pzd4t4运行，5694/PID27936。外网仅受控example.invalid，摄影构图通过正式recordCrewComposition交付；图片PNG和视觉全通过报告均为协议fixture。

摄影/场记发布300分CNY限额、100分单任务预占。镜头3新工单3自动串联实际图片适配器与视觉审核，摄影任务8、图片9、视觉10均completed；三个任务各保留100分，汇总held=300、actual=0、remaining=0。任务完成不会自行释放金额预占。

随后通过settleCrewTaskCost为三任务逐项登记25分受控最终费用。三个cost_settlement事件19/20/21不可变；held=0、actual=75、committed=75、remaining=225。work3 signed v11，自动停止，storyboard.firstFrameImage仍null，无自动采用。运行脚本全部断言通过，runtime.log保存前后投影；01-signed-reconciled-budget.png及ui-ax.txt确认当前UI显示75/300、待核对0、已核对75、签审v11。

偏离检查：按任务预占和事件计算，未引入UI独立额度。摄影未执行真实模型，受控图片与视觉不代表媒体质量通过，25分也不是真实账单。未在结算后再派新任务，所以仅证明余额投影恢复，不能声称恢复后派发实机通过；未知提交重启由P05bo独立补证。费用更正、项目/集级预算与其他岗位预占、全岗位/双集/声音导出/安装仍待完善。

本批未重跑全量测试（业务代码未改）；自有服务已停止。原有其他服务未触碰。
