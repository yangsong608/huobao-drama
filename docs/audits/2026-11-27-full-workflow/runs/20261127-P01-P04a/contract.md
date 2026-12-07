# P01 / P04a 合同与范围

本批实现首帧准备合同；P01 全域身份迁移、P04b 候选来源与采用并发未完成。本文件区分当前已实现与后续约束。

## 当前身份映射

镜头使用 storyboards.id + episode_id；项目由 episodes.drama_id 推导，不信任页面缓存的项目/集。合同从 getStoryboardContract 读取 snake_case 字段。contract_version 为解析格式版本，不是内容 revision。

GET /api/v1/storyboards/:id/opening-frame 只读返回 storyboard_id、episode_id、drama_id、prompt、references、reference_images、input_fingerprint。无模型调用、无任务、无合同自动修补。

input_fingerprint = SHA256(JSON.stringify(合同完整内容、场景名称、有效风格、景别、机位、实际参考槽位))。它表示当前编译输入，不能当作媒体字节指纹或已批准版本。画外人物不进入人物图像槽位。首帧不使用 description、action_end 或 segment_plan 编写画面；完整合同仍参与失效计算。

POST /tasks 的 opening_frame_fingerprint 为本入口校验字段：重新读取和编译，变化返回 HTTP409 / OPENING_INPUT_CHANGED，任务数不增加。服务端重设 prompt 和 references，项目/集/frame_type 必须匹配。缺项返回可定位的错误；不凭缺失字段补人物或动作。

同步检查结束到供应商派发仍有异步配置读取窗口，尚未冻结持久化输入，也未提供外部提交幂等保证。现有无指纹图像入口保持兼容，此入口尚未成为所有生成入口的强制网关。P05 负责事务工单/输入快照及统一采用；不得宣称本批已实现。

## 后续候选与采用约束（未实现）

复用 assets(category=storyboard_frame)，在 P04b 确定最小字段迁移。sourceKind 必须区分 generated_first/extracted_tail/legacy_unknown；只有可证 task_id 与文件 SHA256 才补齐来源。不得从 composed_image 单独猜任务。相同来源任务和媒体指纹幂等，不同来源不复用资产行。

采用必须携带期望选择版本，事务中检查镜头/候选/审核输入与当前选择。旧报告保留，用输入指纹判断 stale；不能删除历史冒充重新审核。旧数据歧义保持未知，不补造 AI 岗位签名。

## 失效与非目标范围

改变起始动作、画内外、左右、有效参考或风格，旧准备指纹失效。只读取准备接口不改变当前首帧、视频、L2/L3、另一镜或另一集。参考 URL 原址换字节尚不能检测，P04b 媒体指纹补齐后验收。

未修改数据库 schema，未迁移历史数据，未发付费图片/视频。岗位发布、独立审查、全域 expectedRevision、UI 候选预览和采用留待后续批次。
