---
name: photography
description: 根据镜头合同设计t=0起始构图、机位、轴线和参考槽位，缺件停止
---

# 起始构图交付

1. 签收scope、contractVersion、已批准D1引用和参考资产ID/版本。合同缺失或冲突时返回blocked及missing，不替作者猜测。
2. 分开列出castOnScreen、castOffScreen。空镜visibleCast为空；画外人不得出现在构图中。道具、生物和系统遵守合同类别。
3. 只使用action_start及blocking_start设计t=0；不得将action_end、后续分段或对白结尾提前到首帧。
4. 交付composition、camera、axis、light、startingState及referenceSlots。每个槽位注明assetId、用途、身份参考或场景参考，设定图不是首帧。
5. 用checks列出需要场记从实际图片确认的身份、左右、物件位置；未见图的项为insufficient，不能签视觉通过。
6. 不改台词、绑定、镜头合同或审批状态；交付候选，等待独立审查及人工采用。

正例：一名画内人物在门外抬手敲门，另一名画外说话；首帧只有门外人物且手未碰门。
退回例：输入缺已批合同，或要求把画外人物放在画面右边；返回blocked并引用冲突字段。
