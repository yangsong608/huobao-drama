# P07e：分镜工具权威项目/集归属校验

关联 P07/R02/T03。七个分镜工具共用 resolveAgentEpisodeScope，在读取、整集替换、逐镜修改、预拆骨架、修补及声音计划操作前，核对项目/集身份及软删除状态。updateStoryboard 原有目标镜头属于当前集的检查继续保留。本运行编号不代表计划 P07e 或整个 P07 已验收。

验证：专项最终 30/30，后端全量最终 2176/2176，typecheck、相关 diff-check 通过。新增矩阵覆盖七工具错配拒绝、四表全行保留、同项目另一集目标拒绝及本集正常更新。第一次全量 25 项失败：旧分块、管线、提示词测试只创建 dramaId=1 的剧集，没有项目行。补齐三个测试文件的真实项目夹具后重跑专项与全量通过，未放宽业务校验。初次失败日志保留为 backend-tests-initial-failed.log。

隔离完整 index：TEMP/huobao-p05am-yhmpy9，端口 5694，PID 28752；shot-scope-runtime.mts 实际调用七工具，均返回“剧集不属于指定项目”，storyboards/storyboardCharacters/storyboardProps/soundPlans 四表保持不变，行数为 3/0/0/0。runtime.log、ui-ax.txt、01-shots-preserved.png 留证。截图展示三个旧镜头保留与页面正常，不是 UI 拒绝提示证据。前端未改动，沿用 yWjWxp 构建。隔离进程已停止，无外部模型或付费调用。

偏离检查：本批为工具入口归属校验；异步读取后的目标变化、最终写入事务/CAS 和草稿冲突保护尚未实现。未证明正常双集端到端流程、所有岗位发布快照或真实媒体质量。后续优先补正常双集写入与另一集内容保全验证，再继续上游身份/版本和岗位接入。
