# P07w / 第113批：漂移计划持久失效与通用入口门禁

需求R07/P07：P07v仅抛异常，生成期间镜头变更不属于原有script/D1 stale检查，留下的draft仍可由通用确认入口确认。本批给计划source增加可选invalidatedReason，V3检测漂移时持久写入原因；planDocumentView投影stale，confirmPlanDocument和applyPlanDocument读取同一原因并拒绝。无DDL变更，旧计划兼容。

验证：V3用例新增stale=true、通用确认/落镜拒绝、计划及镜头表不变断言。typecheck与相关diff-check通过。全量首次2188/2189，唯一失败media-settings自定义目录探测false而预期true，日志backend-tests-first-failed.log保留；未修改相关媒体设置代码。媒体设置+V3专项7/7通过。全量重跑2189/2189通过，backend-tests.log已归档。

完整index：invalidated-plan-runtime.mts复用P07v真实规则计划/漂移注入，持久draft#4 stale=true，原因可读，通用confirm/apply拒绝后三表（计划/镜头/任务）逐行不变。TEMP/huobao-p05am-RE13h1、5694/PID29756，沿用LzLTGS，已停止。retained-content.png/AX来自实际页面，显示用户镜头标题/描述仍在；页面没有显示本次失效原因，截图不作为错误UI或按钮拒绝的证明。三表断言和runtime.log才是本批门禁证据。无前端修改，未重跑前端构建/测试，无真实供应商/付费调用。

偏离与剩余：invalidatedReason是计划JSON中的持久标识，普通确认不能清除；必须重新生成。未扫描历史漂移草稿补标，P07v旧运行产物不自动具备该标识。没有把每次镜头变更都判为历史已确认计划过期，避免落镜自身触发循环失效。前端预览确认/落镜禁用及失效原因尚需对齐view.stale，当前依赖后端拒绝。通用确认的并发事务、其它草稿生成入口来源快照、跨进程确认/落镜竞态继续待办。总体P07/全岗/真实媒体/声音导出/安装未完成。
