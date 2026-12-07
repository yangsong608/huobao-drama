
    import { autofixDirectorPlan } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan-autofix.ts';
    import { deriveSceneCoverageRules } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/scene-coverage-rules.ts';
    
    const plan = { coverageMode: '', coverageLadder: { ots: 0 } };
    const r = deriveSceneCoverageRules({ document: { plan } });
    console.log(JSON.stringify({ forbidden: r.globalForbidden }));
  
  