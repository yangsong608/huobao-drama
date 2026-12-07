# P05ay：摄影任务模型身份及配置漂移阻断

## 需求与修复

摄影任务入队时解析冻结岗位指定的文本配置，保存sys_task.configId/provider/model与不含apiKey的modelFingerprint。指纹覆盖配置ID、provider、baseUrl、选择模型、temperature及settings。派发前使用任务选定模型重新解析并验证指纹与provider，漂移或历史缺快照时在Agent调用前失败。

通过验证的配置以内部crewModelConfig请求上下文直接交给模型解析，避免再次读取可变数据库配置。凭据仅存在本次调用内存，不写入任务params；原有普通Agent模型解析不变。配置停用仍由getConfigById拒绝。凭据轮换不进入指纹，允许使用当前有效凭据。

## 验证与证据

- 最终后端全量2164/2164、岗位专项35/35、typecheck及修改文件diff-check通过，日志本目录。新专项排队后修改baseUrl，断言供应商零调用、工单failed、无交付；正常摄影专项核实任务模型字段与指纹。
- 初次插入上下文读取误放在buildInstructions，类型检查及专项明确失败；已移到buildModel后重新执行全部验证，最终通过。初次失败不作为完成证据。
- 完整index复用P05ax/photo-unknown-runtime.mts启动隔离TEMP/huobao-p05am-EbJe2Q，5694/PID27908；当前前端iooc1p。一次受控摄影503后未知v16。页面核对证据现在显示provider=openai、model=gpt-4o。无真实供应商调用；进程停止，会话回收。
- verify-runtime.mts只读确认任务8模型列openai/gpt-4o/config1、64位指纹、params无apiKey、工单未知。runtime-results.json已归档。
- 实际截图01-photo-model-evidence.jpg SHA256 A6E9C07233BA15F65302671E44B28D3B57C4237FC2CF7204F6C33AA6005D4DD7；完整字段由页面AX与数据库补证。无前端修改，复用P05aw构建。

## 偏离与后续

本批不把配置整体持久化，配置漂移要求重新派发；旧排队任务缺指纹将明确失败，不补造历史模型记录。指纹settings采用现有JSON对象顺序序列化，等价键重排可能保守阻断，后续可采用统一规范序列化。凭据变化允许，指纹不证明远端账户完全相同。

场记视觉和图片/视频任务的同类配置漂移需继续审计；已有全量测试不能代替这些路径的实机验收。摄影Agent内部异常的明确4xx分类仍未细化。自动返修、全部岗位工作包、真实双集、声音导出及安装候选继续待办，整体目标未完成。
