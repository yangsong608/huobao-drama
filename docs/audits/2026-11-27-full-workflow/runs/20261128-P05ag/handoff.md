# P05ag：冻结场记工作包进入视觉请求与全量回归

## 发现与实施

依据详细计划R05/R06、P02/P05：视觉审核已有冻结岗位版本与模型绑定，但执行器仍仅发送固定system文字，未实际消费该版本的提示、知识、Skill、量表和样例。本批复用composeCrewInstructions，将工单reviewerProfileVersionId对应的不可变发布包注入实际视觉调用，并保留阶段独立审核/可观察证据约束。

全量回归同时发现agent-knowledge旧测试硬编码9项，当前源码知识索引包含新增摄影/场记共11项。改为明确核对11个知识ID，继续逐项检查文件存在与内容哈希，未放宽知识门禁。

## 验证

- 修前后端全量2156/2157，唯一失败11 != 9；原日志backend-full.log。
- 修后后端全量2157/2157，0失败、0跳过；backend-full-after.log。
- 岗位/知识专项39/39；后端typecheck通过。
- 实际请求捕获断言：视觉模型请求包含冻结base、knowledge、skills、outputContract、rubric、pass/reject样例；工单创建后修改场记草稿，实际请求不包含后来草稿标记。仍使用既有模型与冻结图片字节。
- 完整index周期worker独立回归：TEMP/huobao-p05ad-FcZDhw，PID30484/5694；受控模型调用1次并signed。复用P05ad full-runtime.mts，可复验；model-calls.jsonl已归档，进程已停止。
- evidence/01-frozen-reviewer-runtime.jpg SHA256 A840EA94539F119E96730777C0633AB4F5F5EC92A860E33A23BD1614A5C4DD6C。

## 偏离检查

截图证明修改后完整运行达到signed，不证明具体提示内容；内容注入和草稿隔离由实际请求捕获测试证明。前端无改动，使用P05ac静态产物，未重新构建。

当前视觉执行语言使用composeCrewInstructions默认zh，工单尚未冻结独立语言字段；不能宣称四语言视觉执行验收。旧八岗仍legacy_live，不能将本修复当作全岗迁移。图片/审核响应为受控夹具，没有真实供应商或画面内容合格结论。

本批完成的是发现的真实岗位请求缺口和当前后端全量复验。未知提交人工核对、旧八岗发布快照、全流程真实视频声音、双集与安装候选仍未完成，P02/P05/P06保持未关闭。
