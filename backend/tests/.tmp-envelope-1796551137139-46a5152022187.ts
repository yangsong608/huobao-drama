
    const capabilities = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/model-capabilities.ts");
    const profileModule = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/generation-profile.ts");
    const H3 = { provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' };
    
    const profile = profileModule.resolveGenerationProfile({ ...H3, capabilityOptions: { localShim: true } });
    const plan = { shots: [{ shotId: 'S01-03', order: 1, startSeconds: 0, endSeconds: 8.3, durationSeconds: 8.3, function: 'action', transitionIn: 'cut', beatCount: 2, dialogueLineCount: 0 }], totalDuration: 8.3 };
    const slices = profileModule.sliceEditorialShots(plan, profile);
    console.log(JSON.stringify({ maxSeconds: profile.maxSeconds, minSeconds: profile.minSeconds, slices }));
  
  