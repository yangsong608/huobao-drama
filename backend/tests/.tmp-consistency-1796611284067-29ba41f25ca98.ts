
    import { autofixDirectorPlan } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan-autofix.ts';
    const d0 = {"scenes":[{"sceneKey":"S01","cast":["林砚"],"beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}]}],"keyShots":[{"directorShotId":"D0S1","sceneKey":"S01","purpose":"建立空间","beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}],"coverage":"全景，平视，固定","blocking":"林砚撑伞立在桥心"}]};
    const legacy = {"scenes":[{"sceneKey":"S01","cast":["林砚"],"beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}]}],"keyShots":[{"directorShotId":"D1S1","sceneKey":"S01","sourceDocShotId":"D0S1","purpose":"让林砚独自入画","beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}],"blocking":"林砚单人，桥栏在画面右侧","durationSec":9}]};
    legacy.keyShots[0].coverage = '中景/平视/固定';
    const fixed: any = autofixDirectorPlan('production', legacy, { d0Plan: d0 });
    const blank = autofixDirectorPlan('production', {"scenes":[{"sceneKey":"S01","cast":["林砚"],"beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}]}],"keyShots":[{"directorShotId":"D1S1","sceneKey":"S01","sourceDocShotId":"D0S1","purpose":"让林砚独自入画","beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}],"blocking":"林砚单人，桥栏在画面右侧","durationSec":9}]}, { d0Plan: d0 });
    console.log(JSON.stringify({
      cleared: fixed.keyShots[0]?.coverage ?? null,
      blank: blank.keyShots[0]?.coverage ?? null,
      placeholders: (fixed.keyShots || []).filter((shot: any) => /中景\/平视\/固定/.test(String(shot.coverage || ''))).length,
      explicit: (() => {
        const plan = {"scenes":[{"sceneKey":"S01","cast":["林砚"],"beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}]}],"keyShots":[{"directorShotId":"D1S1","sceneKey":"S01","sourceDocShotId":"D0S1","purpose":"让林砚独自入画","beatIds":["B1","B2"],"sourceRefs":[{"text":"夜雨初歇，青石桥面积水成片"}],"blocking":"林砚单人，桥栏在画面右侧","durationSec":9}]};
        plan.keyShots[0].coverage = '特写，俯拍，固定';
        return autofixDirectorPlan('production', plan, { d0Plan: d0 }).keyShots[0]?.coverage;
      })(),
    }));
  