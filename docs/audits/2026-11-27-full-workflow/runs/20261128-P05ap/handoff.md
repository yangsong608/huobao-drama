# P05ap：旧首帧图片完成不再自动采用

## 修复及方法

共享图片回写writeBackImageAssets不再因frameType=first_frame写firstFrameImage。旧类型与composed均仅更新候选预览composedImage，保留任务产物；last_frame保留原处理。URL和base64完成处理共用该函数，覆盖旧类型任务完成回调。登记接口接受composed和first_frame，仍拒绝带crewWorkId的任务经旧接口登记。

## 验证

- 当前后端全量2160/2160，零失败、零跳过，backend-full.log保存本批结果。
- opening-image-selection新增实际generateImage→受控图片适配器→base64完成回调测试，保留原首帧及revision，登记后仍不采用，显式选择才改变首帧。与帧资产专项合计17/17，typecheck通过。初次测试漏填episodes.title失败，补齐夹具后通过。
- 完整index隔离TEMP/huobao-p05am-yJmIAk、5694/PID23744，前端沿用当前P05ao构建oGJAi4。legacy-image-runtime.mts复用明确受控副本，显式设置绿色原首帧，再通过真实generateImage/适配器/回调执行旧first_frame任务#8，蓝色PNG响应一次。
- legacy-results.json记录前后URL一致且revision均3，新图片仅进入composedImage。正常页面仍显示绿色当前首帧；点击登记首帧候选成功，蓝色普通候选与绿色工单候选共存，没有点击采用。
- p05ap-original-preserved.jpg展示保留原帧；p05ap-candidate-registered.jpg展示候选共存，后者SHA256 811F2F87FBBE56B62D07136E1613D0C8A6EE78C3A0940185AD6719897234FBC6。本批服务已停止，原服务未动。

## 偏离及未完成

第一次运行脚本使用静态业务导入，早于隔离环境设置，报缺失夹具事件；未启动服务/派发模型，改为先动态初始化隔离再导入业务后通过。测试和脚本响应均是受控PNG，不是实际供应商或画面质量验收。

仅base64完成路径做本批实机验证，URL路径共用回写函数但未单独端到端验证。现有重启图片恢复策略未在本批演练，不能据此宣称完整恢复。普通候选仍可人工显式采用，旧普通生成尚未统一摄影/审核和范围预算；候选预览指针可更新但任务与登记文件保留。双集真实内容、声音导出及安装未验收，P05/P06保持未关闭。
