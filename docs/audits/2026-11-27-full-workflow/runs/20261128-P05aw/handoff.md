# P05aw：场记定向重试与同镜输入审核预算

## 需求与实现

场记明确失败后应沿用当前图片重新审核，不重跑摄影。新增crew-review-budget共享服务，readiness与创建审核事务共同读取同镜头、同inputHash的持久审核任务计数，限制3次；失败、取消和历史同输入任务均占用次数，跨工单共享。未知不进入失败重试资格。

retryableCrewReviewTask要求工单failed、当前任务failed、非未知错误、审核stage及项目/集/镜头/工单/输入/岗位和候选事件引用匹配。reserveVisualReview允许这种失败状态，仍重新核验输入和候选字节，保存failedReviewTaskId。reserveCrewAttempt阻断将此类审核失败转成摄影重跑。

UI显示审核尝试额度，失败时提供“保留图片，重试场记审核”，隐藏摄影重跑；额度耗尽禁用审核。签审仍需显式采用。无数据库迁移，历史任务按持久params计数。

## 验证与证据

- 后端全量2162/2162、岗位专项33/33、前端928/928、typecheck通过；独立当前Nuxt构建tmp/p05ab-build-iooc1p成功；修改文件diff-check通过。全量包含最终跨工单共享额度断言。日志归档本目录。
- 专项覆盖明确失败沿用候选、旧失败任务引用、摄影重跑拒绝、第四次审核零任务拒绝、跨工单同输入计数，以及未知不开放重跑。复用原测试扩展断言，测试总数未增加。
- 完整index隔离TEMP/huobao-p05am-sf3nkH，5694/PID29240，当前构建iooc1p。首次受控非法JSON后failed v15，UI显示审核2/3及定向重试；正常按钮创建任务9，周期worker成功后signed v17、审核3/3。两次受控请求，无真实供应商调用。进程停止，会话回收。
- verify-runtime.mts只读确认任务9 completed，failedReviewTaskId=8、eventId=7、摄影次数2不变、审核3次、首帧null，未自动采用。runtime-results.json已留存。
- 实际截图01-review-retry-signed-v17.jpg显示signed v17、摄影2/3、图片1/3、审核3/3，SHA256 CCAEB8EA38E0C1B2758523CC9D19DC4FFD366A0FB723ACD5CDCC5173DEAE1B5C。按钮和历史末尾在内部滚动区，操作结果另由页面AX与数据库佐证。

## 偏离与未完成

审核上限目前固定3次，与摄影/图片现有限额一致；货币预算、按候选或审核量表版本配置额度未实现。损坏params任务不能可靠归入inputHash，尚无修复迁移。实机未独立演练第四次拒绝或窄屏/四语言；超限拒绝由自动化验证。签审后耗尽提示仍可见，UI文案可进一步区分已完成与阻断。

摄影文字请求SDK重试/未知分类、全部岗位迁移、自动两轮返修、真实双集、声音导出和安装验收继续待办，P05/P06及全目标未关闭。
