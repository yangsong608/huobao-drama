
    import { collapseExclusiveCueOverlaps } from "file:///F:/work/huobao/huobao-drama/backend/src/services/sound-plan-contract.ts";
    const cues = [
      { kind: 'ambience', unit_key: 'SU03', delivery: 'post', from_shot_number: 4, to_shot_number: 7, description: '桥下', from_plan_shot_id: 'S02-01', to_plan_shot_id: 'S02-04' },
      { kind: 'ambience', unit_key: 'SU03', delivery: 'post', from_shot_number: 6, to_shot_number: 9, description: '船行', from_plan_shot_id: 'S02-03', to_plan_shot_id: 'S02-06' },
    ];
    collapseExclusiveCueOverlaps(cues);
    console.log(JSON.stringify(cues));
  