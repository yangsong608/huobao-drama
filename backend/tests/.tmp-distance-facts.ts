
    import { deriveDistanceFacts, stripDistanceWords } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/scene-geography-derivation.ts';
    import { stripDistanceWordsInPromptBody } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-prompts.ts';
    import { buildCameraContractLine } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/v3-video-prompt.ts';
    
    const prompt = [
      '【信息头】S01-02｜全景 平视 后拉成全景｜时长 8 秒',
      '【画面调度·合同】景别=全景；距离=郑铎：远景（人物高度约画高 1/6 至 1/8）',
      '【画面调度】机位在坡脚，郑铎站在坡后三十步的标记桩边，两人同框。',
      '【时间帧】0–3 秒：陆昭朝坡后喊。',
      '【口播】陆昭：你退三十步，别过来。',
    ].join('\n');
    console.log(JSON.stringify({ after: stripDistanceWordsInPromptBody(prompt) }));
  
  