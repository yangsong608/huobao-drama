
    import { enforcePromptDuration } from "file:///F:/work/huobao/huobao-drama/backend/src/services/video-prompts.ts"
    console.log(JSON.stringify({
      action: enforcePromptDuration('【信息头】S01-05｜master 中景｜时长 6 秒｜无对白', 4),
      half: enforcePromptDuration('【信息头】｜时长：6秒｜轴线A', 4.5),
      equals: enforcePromptDuration('【信息头】｜时长=6秒｜轴线A', 5),
      untouched: enforcePromptDuration('【信息头】｜时长 4.5 秒｜轴线A', 4.5),
    }))
  