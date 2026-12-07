
    import { reconcileSoundPlanSummaryCues } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/sound-plan-contract.ts';
    
    const neutral = { summary: '本场有群众在场', cues: [{ kind: 'crowd', unitKey: 'c1' }] };
    const onlyCrowd = { summary: '不设 crowd', cues: [{ kind: 'crowd', unitKey: 'c1' }] };
    console.log(JSON.stringify({
      neutral: reconcileSoundPlanSummaryCues(neutral).cues.length,
      onlyCrowd: reconcileSoundPlanSummaryCues(onlyCrowd).cues.length,
    }));
  
  