# P07a: 通用Agent项目与剧集归属门禁

关联P07/R02/T03。检查岗位执行链时发现通用chat入口直接接受drama_id与episode_id，未验证所属关系，可组合一集内容与其他项目上下文。现要求两ID为正安全整数，读取episodes.dramaId作为唯一归属依据，不匹配400、不存在404；合法JSON对象检查失败400。门禁在日志记录输入、选择Agent、读取D0及模型/工具调用之前。

新增专项验证四种Agent(script_rewriter/director_planner/extractor/prompt_generator)跨项目拒绝，零次getAgent；非法0/负数/小数/字符串/超安全整数ID拒绝，缺集404及null/数组/坏JSON400，目标剧本不变。现有正常单段保存及并发409回归仍通过。专项4/4、后端2172/2172、typecheck及相关diff-check通过（仅已有LF/CRLF提示）。

完整index隔离TEMP/huobao-p05am-60T8ud、5694/PID29140，当前前端yWjWxp。脚本对实际挂载的同一路由执行四种错误归属请求，均400，episodes全部行与任务数7不变。01-unchanged-episode.png及ui-ax.txt记录拒绝后正常剧集页；截图不是UI错误提示证据，API原因以runtime.log为证。基础夹具剧本无可识别场次头，不能用该截图声称剧本内容/双集全流程验收。自有服务已停止，无供应商调用。

偏离检查：此次为发现的数据隔离缺陷修复，未将通用chat变成完整工单，也没有实现其他岗位发布快照。selectedCrewProfile/context仍只支持摄影与场记，其余runtimeMode=legacy_live与设置提示一致。其他工具直接调用的归属、项目删除状态、双集正常派工、岗位冻结/交付/独立审核仍待逐项核对；本门禁不代表全系统权限控制完成。
