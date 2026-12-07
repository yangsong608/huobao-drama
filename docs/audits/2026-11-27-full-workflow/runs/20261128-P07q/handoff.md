# P07q / 第107批：替换入口共享人工保护

最终复核：全量2186/2186、含行数守卫专项17/17、typecheck通过。最终全量之前曾因pipeline-stages.ts达到1102行超过1100预算失败，日志backend-tests-budget-failed.log保留；将两个整集清空归入共享clearReplaceableEpisodeStoryboards后重跑通过，未提高预算。最后只删除两文件未使用import，未再全量。重跑完整index使用TEMP/huobao-p05am-wlqsjJ/PID10552，五表不变再次通过，runtime-repaired.log保存，已停止。截图来自提取前运行，业务可见文案相同，提取后未再截图。

需求R02/R07/P07，继续P07p。新增storyboard-manual-protection.ts，以当前存活镜头ID读取人工覆盖、locked/voiceLocked或source=manual的台词；命中即抛StoryboardManualContentConflict并列镜号。局部合并、V3整集落镜、Agent整集清空、流水线repair清空均调用该函数。两个整集清空函数改为同步SQLite事务，检查与关联删除/软删/资产清理同事务。局部外层对共享异常暂停保留草稿。

验证：专项7/7，包括未锁人工台词整集工具拒绝且五表不变、V3整集人工覆盖拒绝且原镜头不变、局部覆盖/锁定拒绝以及原声音依赖恢复回归。typecheck和相关diff-check通过。完整index replacement-runtime.mts实际调用整集saveStoryboards，拒绝后镜头/台词/角色绑定/道具绑定/资产五表逐行不变（7/4/3/3/3）；先运行的局部任务保持interrupted/repair和草稿，repair/sound0调用。manual-protection.png及AX实际显示更新后的原因。截图证明局部状态可读，整集拒绝本身由工具和DB断言证明，不冒充整集按钮操作。

环境：TEMP/huobao-p05am-aWqBv6、5694/PID24360，已停止。前端沿用cBbCiK，无前端修改或真实供应商调用。完整服务启动早于最后pipeline-stages清空保护补丁，因此此入口靠最终测试/源码验证，未独立做完整index故障注入。

夹具兼容：P07p的nonempty-scope-runtime将可替换目标行source从manual调整auto（保留行仍manual且锁定），manual-pause断言匹配新增文案；旧运行截图/日志不改写。P07p旧正例不作为本批manual保护证明。

偏离与剩余：人工保护用拒绝避免覆盖，尚无保留副本后显式替换授权/迁移UI；未锁manual行仅解锁不会解除保护，需要明确产品处置合同。普通自动台词仍可按原替换逻辑归档。saveStoryboards的同编号upsert、逐镜Agent更新/修补及显式用户删除不在本批完整覆盖内；整集清空与后续写新镜头仍非一个事务。V3旧格式数据、回调CAS、反复跨段重拆和全岗/真实媒体/安装继续待办，不宣称P07完成。
