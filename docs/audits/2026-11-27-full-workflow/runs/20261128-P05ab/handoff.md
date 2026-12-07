# P05ab：当前源码独立构建与显式采用 UI 验证

## 需求与方法

承接详细修复计划 P05/P06，解决 P05w–P05aa 当前源码与截图静态构建不一致的证据缺口。保持 PID22612 开发实例、其构建锁和原有输出不变；用 Nuxt 官方 loadNuxt/buildNuxt 配置独立 buildDir 与 nitro.output，使用当前前端源码构建。

build-current.mjs 最初把构建目录放在 C 盘临时目录，先遇到生成 Tailwind 文件无法解析依赖；增加现有 node_modules 的 junction 后，又遇到跨盘相对路径生成 ./F:/...。同盘独立目录构建成功。脚本最终默认使用仓库已忽略的 tmp/p05ab-build-*，避免构建产物混入 Git。

本次成功产物从 frontend/.nuxt-p05ab-CAmC1q 移至 tmp/p05ab-build-CAmC1q，移动前已检查源/目标均在指定工作区。缓存绝对路径仍指向移动前目录，后续重新构建应重跑脚本；静态产物可直接使用。

## 验证与证据

- 当前源码 Nuxt 静态构建成功：build-same-drive.log。原始失败保存在 build.log、build-retry.log。
- 前端全量：928/928，0失败、0跳过，frontend-full.log。
- 当前产物 index.html SHA256：54E211DD3B8D8301FC18A90A50CF3390E1E246A784C410F11BF53F2935776CB4。
- 复用 P05aa 的独立夹具服务，以 FRONTEND_DIST 指向新产物。新独立数据库 TEMP/huobao-p05aa-Wg3rvg；PID24016，端口5693；本地恢复1次，网络0次。
- 正常页面进入工单，明确可见“已签审 v5”和中文“画面审核结果已保存，待状态核对”。点击“采用通过的首帧”后变为“已采用 v6”，新增“已采用候选 #1”，采用按钮消失。API GET /crew-works/1 读回 adopted/revision6。
- evidence/01-current-build-signed.jpg SHA256：D89E7014848ABF607E5A841B03EC39BAFE93F7B942C5C90583F0F77281504185。
- evidence/02-current-build-adopted.jpg SHA256：FA6FDFD27ECC5AE2CC5F30AD172322645A09D50E8404ED64B572643269ABDCE7。
- P05aa/P05ab 两个本批隔离服务均已停止，既有5679/5689/3014服务未操作。

## 偏离与下一批

本批关闭“当前源码新增回执文案没有运行截图”和“signed显式采用入口未实机验证”两个局部缺口。没有关闭真实内容合格、真实供应商、实际进程崩溃、完整 index 启动等验收。

报告是受控全pass协议夹具，图片是纯色PNG；已采用状态不代表图片符合冻结钟表铺合同。Hono服务只挂载必要路由，其他只读接口返回空列表。没有真实供应商可用性结论。

下一批优先：视觉审核任务持久排队与 worker 执行、当前构建下正常按钮→队列→审核→采用；完整应用独立环境实际重启及终态读回。岗位全岗迁移、真实视频/声音、双集和安装候选依旧按计划分项继续。
