# P07p / 第106批：非空跨集保全及目标人工内容保护

关联R02/R07/P07。首先nonempty-scope-runtime.mts构造本集保留镜头、第二集两段、三条保留重复对白及角色/道具绑定、人工提示、声音cue及末帧来源指纹。对本集一个旧镜头以两个staging镜头替换，断言保留台词/锁定音色/绑定逐行相同、另一集镜头逐行相同、保留镜头仅允许编号和更新时间变化、末帧仅允许显示编号/名称和更新时间变化，声音cue全行不变。

发现与修复：目标段锁定台词仍会被原合并逻辑标删。新增SegmentDependencyConflict基类，声音冲突继承；目标镜头finalPromptOverride非空或台词locked/voiceLocked时合并前拒绝。外层按依赖冲突暂停、保留草稿，不执行异常回滚清理。保全正例将目标夹具锁定改为false，保留段及另一集仍locked/voiceLocked=true；不能把旧正例删除锁定行算成保护通过。

验证：后端全量2185/2185、专项4/4、typecheck及相关diff-check通过，日志同目录。manual-pause-runtime.mts完整管线断言人工冲突后interrupted/repair，五表逐行不变（7/4/3/3/3），repair/sound调用均0。实际03-manual-conflict.png及AX显示#4冲突原因、草稿#2000及继续入口。本批未更改前端，沿用cBbCiK构建。

UI夹具：首次第二集剧本仍为空房单段，读页面后发现并修正为钟表铺S01/S02；initial-runtime.log保留最初运行，nonempty-before-guard.log为对齐剧本后的中间运行。01-second-episode-S01.png、02-second-episode-S02.png/AX显示两段不同说话人及同句“我看着。”、信封和林岚绑定。第二段时长未设为0，截图不作为时长验收。第一个截图运行与人工冲突最终运行使用独立副本，证据不混作同一进程。

运行：初始aYTDNR/PID25468、对齐l8EFv3/PID25444、最终7gk2vG/PID26480均在TEMP/huobao-p05am-*下，5694端口，已停止。无真实供应商/付费请求、无实际图音视频质量验证；媒体URL和assetId777为保留哨兵，非有效媒体或Take证明。

偏离：从非空保全补证扩展到修复可证人工锁定丢失。仅覆盖局部合并入口，整集替换/其他重拆入口仍须统一人工保护；普通未锁定manual源台词尚未同等阻断。未覆盖同集S01→S02→S01反复提交、并发版本冲突、目标锁定内容显式迁移及正常UI解除后恢复。当前阻断避免丢失，但不是完整用户处理流程。下一项统一其它替换入口及明确人工保护合同，再补解除冲突与同任务恢复UI。
