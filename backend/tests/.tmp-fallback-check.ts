
    import { plansFromAgentText, normalizeSalvagedPlan } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan-fallback.ts';
    
    const d0 = { scenes: [{ sceneKey: 'S1', beatIds: ['B1'] }], keyShots: [{ directorShotId: 'D0-01-SH1', sceneKey: 'S1' }, { directorShotId: 'D0-01-SH2', sceneKey: 'S1' }] };
    const plan = { scenes: [{ sceneKey: 'S1' }], keyShots: [{ directorShotId: 'D0-01-SH1', sceneKey: 'S1' }, { sceneKey: 'S1' }] };
    const normalized = normalizeSalvagedPlan(plan, 'production', d0);
    console.log(JSON.stringify({
      ids: normalized.keyShots.map(shot => shot.directorShotId),
      sources: normalized.keyShots.map(shot => shot.sourceD0ShotId),
      beats: normalized.keyShots.map(shot => shot.beatIds?.[0] || null),
      sceneBeats: normalized.scenes[0].beatIds,
    }));
  
  