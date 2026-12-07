# P07o / 第105批：用户确认停用跨段声音线索并恢复同任务

实现：sound-plan-revision.ts提供事务化停用命令；episodes路由、useApi/useSoundPlan、SoundPlanDrawer和四语言接入。合同见contract.md。停用生成新计划版本，保留历史及素材，记录原因和来源；拒绝旧版本、在途任务、混音引用和受影响镜头人工覆盖。同步受影响镜头声音字段；旧计划线索attach返回409。无删除历史、自动续跑或模型派发。

代码验证：最终主体后端2184/2184、前端931/931、专项10/10、typecheck、隔离构建cBbCiK及相关diff-check通过。全量后另补plan.status pending/running拒绝条件，最后专项2/2及typecheck通过，未重跑该条件后的全量。首次专项缺episodes.title失败后补夹具；首次CLI构建遇现用22612锁，改用已有P05ab隔离build-current.mjs，未停止现用服务。

完整index：retire-runtime.mts复用P07j暂停夹具，TEMP/huobao-p05am-PzmKs3、5694/PID8060，跨段cue4阻断原任务1。使用当前构建正常声音计划入口展开cue4，填写停用原因并点击确认。实际API保存v2→v3，页面只剩两条环境声；01-retire-confirm.png、02-retired-version.png及AX归档。没有在数据库直接删除cue替代操作。

同任务恢复：停止8060后resume-retired.mts独立进程读取同库，断言v3 revision保存来源plan2/cue4/原因、旧计划cue2/3/4仍在；调用真实runStoryboardPipelineJob(1)，受控repair/sound执行器记录repair0、sound1，任务done且segmentCommitted=true，历史cue全行保留、另一集镜头全行不变。resume.log记录。该恢复由服务调用完成，非页面点击“继续”端到端证明；声音执行器无模型产物，不能冒充真实声音交付。

偏离与缺口：提供停用处置，尚无重绑、自动分割、历史浏览UI或混音迁移；已有混音需先处理。缺失端点无法确定派生文本范围，未猜编号迁移。消费者全链CAS/失效标记仍未完成；异步任务窗口和新版本复制关系需继续审计。部分保留cue指向被替换旧镜头时由P07m阻断，仍需真实重设计。无真实供应商调用、听审或双集正式成片/安装验收。所有本批进程已结束，现用服务未动。

下一项：用非空对白、资产及人工修改的双集两段fixture核验局部替换，补源身份与晚提交版本冲突；继续P02/P03全岗发布、P08/P09/P10，不把本批算P07全部完成。
