# P07g：单段声音模式一致性及非空线索保全

需求与参考：计划第 5 节数据失效与保全、第 9 节声音流程，延续 P07f 非空保全缺口。saveSoundPlan 已带入其它段线索，但未检查这些线索的 native/post 与本次模式一致。新增写入前门禁：有保留线索模式冲突则拒绝，提示沿用原模式或整集重新设计。未修改其它段既有素材或强制转换模式。

专项 storyboard-sound-scope.test.ts 通过：冲突时 storyboards/soundPlans/soundCues 三表全行不变；同模式成功时其它段与另一集镜头全行不变，旧 cue 全行保留，新计划带入旧 cue 的 assetId、generationStatus、generatedAt、description。assetId=777 为引用保全哨兵，不是真实音频资产。夹具初次缺 episodes.title、随后缺 skeleton actionSummary/sourceExcerpt；补齐必填字段。又修正测试误读不存在的返回字段 carried，改核对 cues=2 及数据库行，最终通过。后端全量 2178/2178、typecheck、相关 diff-check 通过。

完整 index 隔离复验：sound-scope-runtime.mts 在 P07f 双集夹具基础上建立第一段非空 cue、第二段任务骨架，native 冲突拒绝且三表不变，post 保存 2 单元/2 cue、仅 patch 1 镜；其它 3 镜（含第二集）全行保留，旧 cue 全行保留。最终 TEMP/huobao-p05am-dBWQWZ、5694/PID9960；runtime.log 留证。第一次仅运行基础 UI 夹具的 PID15692 和最终进程均已停止。没有外部模型或付费请求。

01-sound-plan-preserved.png / ui-ax.txt 实际显示第 2 版后期模式、第一段保留底噪及第二段底噪。音频服务未配置，生成按钮禁用。截图不是模式冲突 UI 提示或真实音频听审证据。夹具 job 默认 pending，背景出现拆分等待投影；它不是实际执行中的模型任务，本批没有据此证明整条管线完成。

偏离检查：只修复单段合并时保留线索与新模式冲突。未覆盖跨目标边界旧 cue 的分割/人工处理、单元 key 冲突、异步最终事务/CAS、非空台词/资产绑定重拆保全或真实听审。全岗快照、真实双集交付和安装版仍待完成。
