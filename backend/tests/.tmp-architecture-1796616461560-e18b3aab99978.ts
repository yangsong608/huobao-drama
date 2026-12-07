
    import { withoutDeferredSoundPlanWarnings } from "file:///F:/work/huobao/huobao-drama/backend/src/services/crew-plan-automation.ts";
    const doc = {
      gates: { continuity: { issues: [
        { ruleId: 'P4-C3', message: '声音计划尚未提供' },
        { ruleId: 'P4-C3', message: '场景没有环境声覆盖' },
        { ruleId: 'P1', message: '真实错误' },
      ] } },
    };
    console.log(JSON.stringify(withoutDeferredSoundPlanWarnings(doc)));
  