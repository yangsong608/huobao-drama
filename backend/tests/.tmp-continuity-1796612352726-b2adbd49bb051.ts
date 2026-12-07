
    import { explainShotFirstFrameDecision } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/shot-continuity.ts';
    const same = {"sceneId":1,"sceneLabel":"S01","function":"ots","flags":[],"camera":{"shotSize":"medium_close","angle":"over_shoulder","movement":"static"},"axisSide":"A","subject":"陆昭","speaker":"陆昭","blockingStart":"陆昭把枪口抬高半寸。","blockingEnd":"陆昭说完这一句。"};
    const scene = explainShotFirstFrameDecision([
      { ...same, shotId: 'S02-01', sceneLabel: 'S02', sceneId: 2 },
      { ...same, shotId: 'S03-01', sceneLabel: 'S03', sceneId: 3 },
    ], 'S03-01');
    const cut = explainShotFirstFrameDecision([
      { ...same, shotId: 'S02-07' },
      { ...same, shotId: 'S02-08', requiredCutStart: true },
    ], 'S02-08');
    const fast = explainShotFirstFrameDecision([
      { ...same, shotId: 'S02-09' },
      { ...same, shotId: 'S02-10', flags: ['fast_action_cut'] },
    ], 'S02-10');
    console.log(JSON.stringify({ scene, cut, fast }));
  