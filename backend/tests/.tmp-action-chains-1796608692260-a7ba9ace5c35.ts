
    import { normalizeShotNeedsPayload } from "file:///F:/work/huobao/huobao-drama/backend/src/services/crew-specialist-automation.ts"
    const raw = { requirements: {
      'S01-09': { action: { applicable: true, requirement: '气劲沿剑身爆开，震退三步' }, effects: { applicable: true, requirement: '半环水幕随震退成形并落下' } },
    } }
    console.log(JSON.stringify(normalizeShotNeedsPayload(raw)))
  