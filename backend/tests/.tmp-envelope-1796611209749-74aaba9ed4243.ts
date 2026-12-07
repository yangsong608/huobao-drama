
    const capabilities = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/model-capabilities.ts");
    const profileModule = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/generation-profile.ts");
    const H3 = { provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' };
    
    const profile = profileModule.resolveGenerationProfile({ ...H3, capabilityOptions: { localShim: true } });
    const plan = { shots: [{ shotId: 'S01-01', order: 1, startSeconds: 0, endSeconds: 4, durationSeconds: 4, function: 'establishing', transitionIn: 'cut', beatCount: 1, dialogueLineCount: 0 }], totalDuration: 4 };
    console.log(JSON.stringify({ count: profileModule.sliceEditorialShots(plan, profile).length }));
  
  