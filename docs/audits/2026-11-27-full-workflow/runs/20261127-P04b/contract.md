# P04b 候选合同

复用 assets，新增四个可空字段：source_kind、source_task_id、source_fingerprint、media_sha256。旧行保持NULL，展示语义为legacy_unknown，不按名称猜来源。存活帧候选以镜头、来源类别、来源指纹、媒体SHA256建立唯一索引。迁移是幂等补列/索引，不删除或重写原行。

generated_first 必须提供 task_id；服务端检查已完成image任务、本镜/集/项目、params.frameType=composed、本地文件和真实格式。按task身份与文件内容幂等；不同任务即使字节相同也独立。PNG/JPEG/WebP探测实际宽高/MIME，复制至带完整内容哈希的候选路径。登记不改变当前选择。

extracted_tail 的source_fingerprint为源视频SHA256，抽取前后核对；文件名附源字节指纹，避免仅mtime/size缓存命中。能唯一证明任务local_path时记录任务ID，否则保留NULL，不捏造任务。新源产生新行，旧引用不自动替换。

POST /storyboards/:id/first-frame 必须提供 asset_id、expected_first_frame、expected_revision。storyboards.first_frame_revision从0起步，通过SQLite触发器跟踪所有首帧地址变化，包含旧入口及删除清理，防止A→B→A使旧选择再次有效。事务内验证当前值与版本、候选同集、来源镜头存活和候选媒体哈希。冲突HTTP409/FIRST_FRAME_CHANGED。返回first_frame_image与first_frame_revision。

设置与清除后前端重新读取L2/L3，复用现有stale规则。未新增独立审核、批准历史或岗位签名，P05才负责工单和审核。旧客户端缺少并发字段会被明确拒绝，需与后端配套升级。回滚使用本批before.sqlite3及对应静态目录/workspace，不允许旧客户端继续写新库。
