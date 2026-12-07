# P07b: 剧本与导演工具归属校验

关联P07/R02/T03。剧本四工具原先仅使用episodeId；导演保存工具按上下文dramaId捕获资料、按episodeId落计划，缺少一致性校验。新增agents/episode-scope.ts，以episodes.dramaId核对上下文，同时检查正安全整数身份、项目/集存在及软删除状态。四个剧本读写工具和两个导演读写工具在读取内容/捕获上下文/保存前统一调用。

专项8/8、后端全量2173/2173、typecheck及相关diff-check通过（已有LF/CRLF提示）。新增测试覆盖六工具错配归属、删除集、删除项目拒绝，读取返回不含内容、写入不产生计划、不改变剧本及改编版本；现有正常保存和并发冲突仍通过。首轮测试引用不存在directorPlans导致测试计数失败，改用实际storyboardV2Plans后通过。

完整index隔离TEMP/huobao-p05am-RhZ0Tm、5694/PID28912、前端yWjWxp。六工具直接调用错配上下文均返回剧集不属于指定项目，episodes全行和storyboardV2Plans全行不变；无供应商调用。runtime.log与tool-scope-runtime.mts为拒绝证据，01-unchanged-episode.png及ui-ax.txt仅证明正常页面仍可打开，非UI错误显示或内容质量证明。自有服务已停止。

偏离检查：本批范围为剧本与导演工具，尚未逐项覆盖提取/分镜/美术/声音工具。新增共享检查只查询权威库，不复制归属状态，不改变正常保存版本规则。工具检查后异步工作期间归属变化的事务门禁仍需进一步核对。其余岗位仍legacy_live；双集完整流程、真实媒体、声音导出与安装仍待后续。
