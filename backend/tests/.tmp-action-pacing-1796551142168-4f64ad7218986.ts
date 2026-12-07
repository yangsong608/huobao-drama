
    import { trimPromptTimeline } from "file:///F:/work/huobao/huobao-drama/backend/src/services/video-prompts.ts"
    const prompt = [
      '【时间帧】',
      '0.0–1.0 秒：起势',
      '1.0–2.0 秒：接触',
      '2.0–4.4 秒：横扫',
      '4.4–5.2 秒：回稳',
      '5.2–6.0 秒：收势',
      '【负面约束】不得出现计划外人物',
    ].join('\n')
    console.log(JSON.stringify({ trimmed: trimPromptTimeline(prompt, 4), short: trimPromptTimeline(prompt, 6) }))
  