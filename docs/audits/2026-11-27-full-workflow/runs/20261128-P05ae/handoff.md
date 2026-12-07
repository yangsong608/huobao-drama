# P05ae：跨岗位队列顺序与坏任务隔离

## 需求和实施

依据详细计划R09/P05任务恢复要求，修复摄影优先领取可能使较早审核长期等待的问题。worker从sys_task中按id选取最早queued的摄影或审核任务，再调用对应的既有事务领取器。单进程active保护保持不变，不新建队列或复制任务状态。构图回执恢复失败也记录警告，与图片/审核恢复保持一致。

## 验证

- 后端crew-profiles、episode-task-center、episode-generation-tasks-clear：38/38，backend-tests.log。
- 新用例实际记录review→photo执行次序，较早审核先于较晚摄影；挂起审核执行时第二次tick返回false；坏JSON审核及所属工单失败，下一次tick继续后续摄影。
- 后端任务中心新增queued审核样本，活动数包含摄影和审核两类，普通queued任务不计入。
- 后端npm run typecheck通过，业务与测试文件diff-check通过，仅CRLF提示。本批未修改前端，未重复前端全量或构建。
- 复用P05ad完整index验证脚本，新独立TEMP/huobao-p05ad-Y5QSyX，PID17024/5694。实际周期worker将queued审核推进signed；模型替身仅调用1次，原始记录model-calls.jsonl。服务已停止，原5679/5689/3014实例未操作。
- evidence/01-fifo-worker-signed-regression.jpg：清晰显示已签审v4及审核回执/显式采用入口。SHA256 F56DB8503F525201C313F4271A4755762592E2A2CB4F591811764CD3B00DB86A。

## 偏离检查

FIFO顺序由两类持久任务及执行次序测试证明；截图只有单审核任务，不能单独证明多任务调度公平性。坏记录在一个tick被隔离，后续tick继续，不保证同tick清空全部坏记录。仍为单进程worker，未宣称多进程抢占或跨实例租约支持。

模型响应和纯色图为受控夹具，没有真实供应商请求或内容验收结论。前端使用P05ac当前源码构建（本批前端无改动）。过期输入/图片派发负例、未知提交的人工核对操作、实际模型内容、双集声音与安装候选仍需继续；P05/P06保持未关闭。
