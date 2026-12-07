# P07f：正常双集工具写入与页面隔离补证

需求：在 P07e 错配拒绝之后验证合法双集写入，防止只验证拒绝分支。没有业务代码修改。backend/tests/storyboard-tool-scope.test.ts 新增同项目双集测试：目标第二集整集替换、逐镜修改正常执行，第一集及其余非目标镜头全行不变。

验证：该测试文件 2/2 通过，相关 diff-check 通过；本批只新增测试和运行夹具，未重复后端全量。最近业务代码全量为 P07e 的 2176/2176，不能写成含新增测试的 2177 全量通过。

实际运行：two-episode-runtime.mts 通过隔离完整 index，在项目 1 新增第二集，先创建旧镜头，再调用真实 saveStoryboards 替换并 updateStoryboard 改标题。返回 Saved 1 storyboards / Storyboard 5 updated，最终第二集 1 镜、6 秒；第一集行及原 3 镜全行保持不变。关联、台词、声音计划、声音线索表同样比较全行，但均为零行，因此不构成非空台词/声音保全证据。

第一次夹具未写剧本，UI 正常被“请先完成剧本编写”门禁阻断；补 content/scriptContent 最小空房剧本后重新创建隔离库并运行。runtime-initial.log 保存初次结果；runtime.log 为最终结果。最终 TEMP/huobao-p05am-pH2RNX、端口 5694、PID 24172；第一次 PID 11416 及最终进程均已停止。前端沿用 yWjWxp 构建，无外部模型或付费请求。

截图：01-first-episode-preserved.png 来自第一次运行，显示第一集 3 镜；02-second-episode.png 和 ui-ax.txt 来自补齐剧本后的最终运行，显示第二集 1 镜与空房描述。两个运行都执行第一集全行不变断言；两张图不是同一进程连续点击的证明。UI 列表展示描述而非数据库 title，最终 title 的证据为脚本断言。

偏离检查：本批为受控正常双集工具写入及页面可见性补证，不等于两个真实剧集从改编到交付的端到端验收。分段重拆/非空人工资产保护、异步 CAS、全岗快照、真实媒体、声音导出及安装候选仍待完成。
