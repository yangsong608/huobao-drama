# P05ad：完整应用启动、周期worker及进程中断恢复

## 需求与方法

依据详细修复计划 P05/P06 重启恢复与正常运行环境验收，补齐 P05ac 只有手动tick的偏离。本批使用 full-runtime.mts 建立 SQLite backup 独立副本，复制 workspace/static，明确全部目录及5694回环端口，随后动态导入实际 backend/src/index.ts。运行实际启动恢复、全部业务路由和周期worker，不使用局部Hono替身。前端使用 P05ac 当前源码独立构建。

global fetch 只允许 example.invalid 的受控模型返回，其他外部网络拒绝。模型请求次数写入独立目录JSONL，跨进程保留。没有真实供应商请求。

## 完整启动与终态保留

- 副本 TEMP/huobao-p05ad-syzMFh：首次PID26664，启动前工单 reviewing_visual、任务queued。
- 完整index启动后，周期worker实际完成审核。health返回版本 audit-P05ad-current-source；工单signed/revision4，调用文件一条PID26664记录。
- 使用 Stop-Process 终止已确认本批PID26664，复用同一副本启动PID13916。启动前signed/completed；启动后API仍signed/revision4，页面清晰可见已签审v4、中文回执、画面通过与显式采用入口。
- 多个周期后调用文件仍仅一条，无重启重复派发。

## 执行中断与未知结果

- 第二独立副本 TEMP/huobao-p05ad-lbRWUo：PID22368。AUDIT_HOLD_MODEL=true使模型替身登记调用后一直等待。
- 完整index周期worker领取任务，API显示reviewing_visual/revision3，调用文件登记一次。此时终止PID22368。
- 同一副本重新启动PID25720，启动前任务processing；实际启动恢复后工单submission_unknown/revision4。页面可见“提交状态未知，请核对后再处理”。
- 重启后调用文件仍仅一条PID22368记录，无自动重发。本场景没有报告回执，不应本地伪造完成。
- 四个独立PID均在各场景完成后停止。原5679/5689/3014服务未操作。

## 证据

- evidence/01-full-index-restarted-signed.jpg SHA256 D10F3F7B7AE495B6503638D94F2C7FB90453DA3AB63C07990B2D0890B9434120。
- evidence/02-interrupted-review-submission-unknown.jpg SHA256 F113BC4C5DCCB1D1535360715C9633DAA4598DBFAA555A480C7A94AE7CCA1812。
- 两份受控调用原始文件已归档至本目录；可复验脚本full-runtime.mts。目录/进程/状态记录见上文和runtime-results.json。

## 偏离检查

本批未修改业务代码，验证的是当前P05ac实现。使用当前完整index替代此前局部路由和手动tick，证明这两个具体副本的启动恢复及周期执行。测试图片仍是纯色夹具，全pass报告仍为协议响应，不证明真实视觉内容合格。启动前queued由服务函数预置，正常UI入队证据另见P05ac。

没有真实供应商不可用结论。供应商已经接受请求后的查询/取消、迟到报告、本地回执写入瞬间崩溃仍需分项验证。队列公平性、坏任务隔离、过期派发、岗位全岗迁移、双集真实媒体声音及安装候选均未关闭；下一批继续队列负例与调度检查。
