# P05bc：独立进程恢复验证

## 目的与方法

关联P05/P06/P08，补P05bb进程恢复证据。本批未改业务代码。prepare-restart.mts使用既有受控退回fixture，在完整index初始化后立即停止crew worker，登记自动控制事件，关闭数据库并退出进程；resume-runtime.mts在独立Node进程读取同一隔离目录，安装只接受example.invalid的受控fetch并启动完整index。独立进程PID和根目录见对应root.json及日志。

## 结果

1. 正向：准备进程11272退出后，恢复进程27168读取TEMP/huobao-p05am-trFuzY，从持久启用状态自动返修图片和审核，工单signed v19、控制停止reason=status:signed。复用P05bb只读核验器通过：image/vision各一次，摄影reservedAttempts仍2，首帧null，启动后无采用事件。resumed-results.json保存结果。
2. 负向：准备进程将隔离工单状态预置submission_unknown并退出；恢复进程27412读取TEMP/huobao-p05am-eBfoS1，控制自动停止reason=status:submission_unknown，供应商请求零次。verify-unknown.mts断言通过，unknown-results.json保存结果。
3. 当前前端j5dhBU正常入口选择镜头2观察两种状态。01-restarted-signed.jpg SHA256 9F1A5540869250AE70077F4BBE94F11FD8A22A7D99D532C77AD65FFDED7EE9C4；02-restarted-unknown-stopped.jpg SHA256 EA5AA8D7393285E07FB3BB4F6C830AC09F11CAF46D30739C1858F75078018346。AX额外核实中文自动控制事件，补上批标签实机缺口。
4. 仅停止确认归属的恢复PID27168/27412；准备进程自行退出，两个运行会话回收。既有服务未动，无真实供应商请求。

## 证据限制与偏离

正向证明“尚未派发时退出→新进程继续”以及签审停止，不证明发送中断恢复。负向只预置工单状态，activeTask仍是fixture历史completed任务7，页面如实显示该矛盾；不把它称为真实未知供应商任务，不证明任务/工单未知状态联合修复。接单后断连、响应落库失败和未知提交人工核对已有其他专项，本批未联合实机复演。

业务代码未修改，未重新运行全仓测试；承接P05bb最终专项37、前端930及构建证据。本批新增脚本实际执行和只读断言均通过。连续两轮实际返修、人工停止并发、货币预算、全岗/双集真实媒体和安装出口仍待完成，整体目标未完成。
