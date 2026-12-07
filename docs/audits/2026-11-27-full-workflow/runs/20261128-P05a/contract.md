# P05a 工单登记合同

依据详细计划 7.3、P05；本子批仅提供可靠登记与尝试预占基础，不关闭 P05。

- POST /storyboards/:id/crew-works：idempotency_key 为 8–128 位字母数字、下划线、连字符；同键同镜返回原工单，跨镜冲突 409。
- GET 同路径及 /crew-works/:id：返回保存的工单状态，不根据前端状态推导。
- POST /crew-works/:id/cancel：expected_revision 必须为非负安全整数；前态/版本冲突 409 CREW_WORK_CHANGED。事务取消关联本地任务，不代表外部供应商已取消。
- 工单冻结摄影/场记发布版 ID、编译后输入和指纹。输入尚未包含完整原始合同及引用媒体字节指纹。
- 内部 reserveCrewAttempt 在一次事务内插入 sys_task 的 reserved 派发意图并增加工单尝试次数；输入变化、旧版本、终态和次数用尽拒绝。不提供供应商派发入口。
- 本批 maxAttempts 仅为工单尝试次数上限，不能代表范围级限额或货币费用预算。
- 状态 ready → running（内部预占）；ready/running/failed/rejected → cancelled。候选、独立审核、采用和恢复将在后续子批实现。

权限边界：本地应用现有信任模型；本批没有新增用户身份或跨用户鉴权，不宣称具备多租户权限隔离。
