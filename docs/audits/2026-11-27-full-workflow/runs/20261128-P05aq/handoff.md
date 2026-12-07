# P05aq：用户任务API与页面统一首帧生成入口

## 修复

普通POST /tasks对关联storyboard的图片任务，只保留last_frame类型；未指定、composed、first_frame及任意未知类型返回409 OPENING_CREW_REQUIRED，提示使用剧组工单。既有opening_frame_fingerprint请求先执行原输入校验，陈旧输入仍明确返回OPENING_INPUT_CHANGED。当前输入也不能经旧API直接派发。页面OpeningFrameActions移除旧生成按钮，保留历史候选登记。

## 验证与截图

- 当前后端全量2160/2160，零失败、零跳过，backend-full.log保存本批结果。
- 后端首帧/工单专项36/36、前端全量928/928、typecheck通过，独立Nuxt构建oFwJgq成功。日志在本目录。首轮新增测试缺少prompt导致400，补齐后正确验证409。
- 专项覆盖缺省、composed、first_frame、未知frame_type和当前指纹请求，均拒绝且sys_task无新增；旧指纹仍409输入已变化；既有正常工单摄影/生图/审核链测试通过。
- 完整index隔离TEMP/huobao-p05am-BrVY98、5694/PID25352、当前构建oFwJgq。正常页面显示工单审核与来源候选，无旧生成本镜首帧按钮。evidence/01-unified-entry.jpg SHA256 25E968ED99500A70C67DAB4E992D19124EADB4314484DA79EB42B5628C70C2C0。
- 本批UI只读，零模型调用，独立进程已停止，原服务未动。

## 偏离及后续

本批是用户任务API及页面入口统一；内部generateImage仍兼容旧类型任务和其他内部调用，尚未逐一迁移所有Agent工具调用。不能宣称所有内部路径的首帧生成都具备工单预算。last_frame允许生成但不能经首帧候选登记接口冒充composed/first_frame。历史普通候选仍可人工采用，保留产物不自动补造岗位签审。

本批没有真实供应商/内容验收，也未验证窄屏。失败图片定向恢复、自动两轮返修、货币预算、全岗迁移、双集真实内容、声音导出和安装仍待完成。P05/P06保持未关闭。
