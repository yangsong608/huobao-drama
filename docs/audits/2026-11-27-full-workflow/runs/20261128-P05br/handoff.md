# P05br: 内部构图文字审核预算补齐

关联P05/P08。源码检查发现reserveCompositionReview创建crew_script_supervisor任务时没有金额预占，配置预算后导致后续投影提示历史任务缺少金额预占。现改为同事务调用reserveCrewMonetaryBudget(work, script_supervisor, tx)，将场记冻结发布版、币种、限额和预占金额写入任务params，与其他工单任务共用事实来源。

新增回归覆盖：摄影100+构图文字审核100=held200，审核完成后仍held200；250限额下第二工单摄影拒绝；模拟再次到达审核预约边界时仅剩50，拒绝且任务数量/工单行不变。边界模拟在测试中显式清除reviewJson以越过已审核去重门禁，只证明预算事务，不代表正常用户重复审核流程。首轮夹具缺episodes.title失败，补齐后41/41通过；后端全量2171/2171、typecheck及相关diff-check通过。前端未改，使用上一批yWjWxp构建。

完整index隔离C:/Users/Administrator/AppData/Local/Temp/huobao-p05am-xYtPF6，5694/PID23904。新work3 v3、摄影8 completed、文字审核9 reserved；两任务各100分，held200/limit250/remaining50，reason空。01-text-review-reserved-budget.png和ui-ax.txt与runtime.log留证，服务已停止，无外部供应商请求。

偏离检查：此入口仍是内部预约/完成hook，没有模型执行器/正常UI派工入口，本批不声称自动构图文字审核实现。旧未预占任务未伪造金额迁移，配置预算后仍需人工核对。次数预算、配置身份及重启执行如接入该内部阶段应一并补齐。全岗位、费用更正、项目/集预算、真实媒体验收、双集、声音导出和安装仍待继续。
