# 批次14 / P05h 图片绑定基础

需求：将摄影图片候选与工单来源、构图和字节版本绑定；参考详细计划7.3/P05。内部bindCrewMedia仅接受awaiting_media及期望版本，重验当前输入，候选必须同项目/集/镜、generated_first来源、已完成图片任务，任务params必须证明frameType=composed、crewWorkId、crewInputHash。解码PNG/JPEG/WebP并核对SHA256后追加不可变image_candidate事件，进入awaiting_visual_review，不自动改首帧。

验证：正常8×8红色PNG可绑定；无工单来源、缺资产、改成有效蓝色PNG但hash不符均拒绝；绑定后firstFrameImage仍null。verify.mjs保存后端35项与类型检查。实际UI截图仍为0条真实交付和模型阻断，未把临时库测试PNG登记到真实项目。前端本批无变更，沿用P05f最终构建。

偏离：尚未接真实图片执行器、视觉审核和采用；绑定函数为内部协议，没有HTTP写入口。测试PNG只验证媒体协议，不能证明构图质量。图片任务元数据由未来现有执行器在提交前写入，不能把历史task62等补写成新剧组来源。真实供应商及视觉岗位模型阻断仍明确保留。P05/G1未关闭。
