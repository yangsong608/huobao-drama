
    import { autofixDirectorPlan } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan-autofix.ts";
    const d0 = {
      scenes: [{ sceneKey: 'S1-bridge', beatIds: ['B1'], sourceRefs: [{ text: '灯灭了。' }] }],
      keyShots: [{ directorShotId: 'D0S1-01', sceneKey: 'S1-bridge', beatIds: ['B1'], sourceRefs: [{ text: '灯灭了。' }] }],
    };
    const plan = {
      scenes: [{ sceneKey: 'S1-bridge', beatIds: ['B1'], sourceRefs: [{ text: '灯灭了。' }] }],
      keyShots: [
        { directorShotId: 'D1S1-01', sceneKey: 'S1-bridge', beatIds: ['B1'], sourceD0ShotId: 'D0S1-01', sourceRefs: [{ text: '灯灭了。' }] },
        { directorShotId: 'D1S1-02', sceneKey: 'S1-bridge', beatIds: ['B1'], sourceD0ShotId: 'D0S1-01', sourceRefs: [{ text: '灯灭了。' }] },
      ],
      continuityStates: [
        { directorShotId: 'D1S1-01', entry: { pose: '站' }, exit: { pose: '站', screenPosition: '左' }, changes: [] },
        { directorShotId: 'D1S1-02', entry: { pose: '坐', screenPosition: '右' }, exit: { pose: '坐' }, changes: [] },
      ],
    };
    const fixed = autofixDirectorPlan('production', plan, { d0Plan: d0 });
    console.log(JSON.stringify(fixed.continuityStates[1].changes));
  