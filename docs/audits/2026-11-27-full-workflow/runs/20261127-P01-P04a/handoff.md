# 批次02：P01 首帧子合同 / P04a 编译修复

日期：2026-11-27。状态：局部交付；P01/P04 整卡不关闭。前置基线见 ../20261127-2309-P00/handoff.md，基线 HEAD 与原未提交修改保留。

## 需求、实现与证据

对应 R03/R04/R12、F01/F12、T04 部分。新增 storyboard-opening-frame 服务、只读准备路由、任务提交指纹校验；页面删除陆昭/步枪/山坡样例回退，useFrameAssets 从后端准备接口取输入。首帧辅助逻辑下沉 useOpeningFrame，原页面行数门禁未放宽。

当前字段、指纹含义、错误及后续迁移边界见 contract.md。无 schema 改动，不回填旧任务/报告来源，不更改历史批准。

| 验证栏 | 实际结果 | 证据 |
|---|---|---|
| 代码与自动化 | 后端合同/首帧10项通过；前端帧资产/预算/编译17项通过；tsc --noEmit通过；Nuxt generate通过 | tests/backend-tests.txt、tests/frontend-tests.txt、verify.mjs；补充17项命令见下 |
| 隔离 UI | 工作台加载、正常进入视频制作、首帧面板可读；仅603px窄视口，未测宽屏和真实生成按钮提交 | evidence/01-workbench.png、02-frame-section.png |
| 真实供应商 | 未调用；准备200，伪旧指纹409 | tests/runtime.json |
| 内容审查 | 未生成新媒体，不签画面合格；历史失败视频/L3仍保留 | P00媒体哈希与本批截图 |
| 安装版 | 未测 | 待P10 |

命令：backend npm run typecheck；frontend npm run generate；frontend node --test tests/storyboard-frame-assets-ui.test.mjs tests/refactor-budget-guard.test.mjs；仓库根 node docs/audits/2026-11-27-full-workflow/runs/20261127-P01-P04a/verify.mjs。

## 反例与复验

新增空镜、仅画外音、单人、异风格、缺合同、画内外冲突、准备只读、旧指纹零任务、已删镜拒绝。禁止description或完整后续时间帧进入静帧编译。测试为新增后的验证，未保留在旧实现运行的业务红灯记录，不宣称完成计划要求的全部修前复现。

首轮fixture缺episodes.title，补齐后10项通过。抽函数过程中静态编译守卫未发现初始化前引用：页面出现500。实测定位视频composable提前取ensureAutoFrameAssets；改为延迟转发，并保留finalPromptOverrideValue函数声明的提升行为。最后构建后重新加载页面及进入视频制作均正常，已留图。

## 数据与范围检查

在隔离库验证8张核心表所有行与backup相等，sys_task仍62行；媒体57/61/62 HTTP字节哈希一致，源workspace不变。检查复用了P00 verify-runtime.mjs，因脚本固定写入路径，其runtime-verification.json更新为本批复验时刻，原baseline.json与备份未改。未知进程未终止。

## 偏离、未完成和风险

1. P01仅落首帧子合同，尚无全域旧数据分类/迁移与expectedRevision。P04b来源任务、PNG探测、候选不可覆盖、显式采用仍未实现；旧入口仍会登记后立即设首帧。
2. 准备指纹基于合同/URL，不检测参考文件原址换字节；任务尚未持久化编译输入和工单。重新校验至实际派发之间存在异步窗口。现有无指纹图片API保持兼容，尚未强制所有入口统一。
3. 本批忽略整段剧情背景注入以避免将未来剧情重新混入静帧。项目视觉风格有读取；更完整视觉背景、场地细节、起始生物位置与岗位建议待P02/P05对齐，不能据此保证镜头95图像质量。
4. P00/C0真实模型调用、设置单独恢复仍未完成；未以静态调用图关闭C0。
5. 保留既有重复自动导入、大chunk及Nitro cache-driver构建警告；未做全仓回归和安装测试。没有提交/推送或生产数据修改，图片/视频收费调用为0。

下一项唯一动作：P04b先检查现有assets/task字段并建立来源最小迁移预览，写尾帧后登记PNG不覆盖的反例，再实现候选登记和采用冲突。
