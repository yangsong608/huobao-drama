# P05an：工单候选禁止从旧入口采用或重新登记

## 问题及修复

通用首帧资产选择接口可直接选择工单候选，绕过当前独立签审；旧登记接口也可把工单任务重新登记为普通生成候选。两处均违反工单采用单一入口。

setStoryboardFirstFrame在事务中读取资产及其来源任务，若来源指纹为crew或任务带crewWorkId，拒绝并指向工单签审采用。registerGeneratedFirstFrameAsset拒绝工单任务重新登记。内部selectStoryboardFirstFrame保留给经过完整输入、图片、构图、当前审核及版本检查的adoptCrewMedia使用。普通历史资产与清除流程保持原行为。

## 验证

- 岗位与帧资产专项47/47，零失败、零跳过；typecheck通过，修改文件diff-check通过。backend-tests.log保存结果。测试在待审核状态直接请求两处旧接口，均409，随后正常独立审核和工单采用仍成功。
- 完整index隔离副本TEMP/huobao-p05am-y4O3bm，5694/PID30448，前端沿用P05am最终构建dDEvI3（本批无前端源码修改）。显式视觉退回夹具，正常页面点击镜头2资产的“设为首帧”，两次均409。
- 实际页面提示“剧组图片候选必须通过当前工单签审并采用”。evidence/01-legacy-adoption-blocked.jpg SHA256：1D64236D3C4B4A218BCCFCD8CD597D1A9B8865AC657F1DA6FAE6B5A0777BF122。
- verify-runtime.mts直接读回数据库，首帧仍null、首帧revision仍2、工单仍rejected v13、摄影次数仍2。runtime-results.json保存结果。本批未触发任何模型请求，测试进程已停止，原服务未动。

## 偏离与后续

本批仅封住有工单来源的候选绕过路径，不等于旧普通生成、人工素材、抽取尾帧均已具备工单治理。旧生成回调first_frame直写、旧UI入口统一、全项目预算仍待实施。页面仍展示旧按钮并在请求后提示错误，前端应进一步按权威来源改为正确入口。

未重跑后端全量，P05am的2159结果不作为本批全量证据。未验证真实供应商、双集内容、声音导出或安装。P05/P06保持未关闭。
