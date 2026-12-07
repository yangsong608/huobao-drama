# P05bd：自动流程503未知提交联合验证

关联P05/P06/P08。本批未改业务代码，补P05bc只预置工单未知状态的证据缺口。unknown-runtime.mts沿用受控画面退回fixture，完整index启动后启用自动制作，将实际图片HTTP响应设为503。所有外部请求限定example.invalid，非真实供应商。

结果：工单2进入submission_unknown v17，activeTask8是image，任务同样submission_unknown/error_code=submission_unknown；自动控制事件enabled=false/reason=status:submission_unknown。摄影尝试维持2，图片范围次数2/3，审核1/3；没有新图片候选或签审。初次与页面验证后的两次只读断言均通过，calls.jsonl始终仅一条请求，证明后续worker轮询没有重复派发。

完整UI正常入口选择镜头2，实际观察未知状态、自动停止及当前任务8/image/openai/gpt-image-2。01-auto-http503-stopped.jpg留证；错误全文在AX与runtime.log，截图只框入任务身份和状态上半段。runtime-results.json/runtime-results-final.json保存两次一致结果。隔离TEMP/huobao-p05am-ic0A6J，5694/PID23116已核对后停止，会话回收。

此为实际执行媒体适配器后的受控HTTP503联合验证，弥补上批工单未知而任务completed的fixture限制；不宣称真实供应商已经接单、不证明真实计费或取消结果。未改业务源码，不重复全仓测试。接单后连接中断、写库失败、连续两轮实际返修、人工停止并发和货币预算继续待验。真实媒体/全岗/双集/导出/安装目标仍未完成。
