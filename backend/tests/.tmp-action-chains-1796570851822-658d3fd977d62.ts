
    import { normalizeShotNeedsPayload } from "file:///F:/work/huobao/huobao-drama/backend/src/services/crew-specialist-automation.ts"
    const raw = { requirements: [
      { planShotId: 'S01-08', action: { applicable: true, requirement: '硬架与火星特写分两拍，刀剑交点保持在画面中部' }, effects: { applicable: true, requirement: '火星自接触点向两侧迸散，持续不超过 0.4 秒' } },
      { planShotId: 'S01-01', action: { applicable: false, requirement: '' }, effects: { applicable: true, requirement: '雨丝与桥面反光连续，不因人物停步中断' } },
    ] }
    console.log(JSON.stringify(normalizeShotNeedsPayload(raw)))
  