
    const capabilities = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/model-capabilities.ts");
    const profileModule = await import("file:///F:/work/huobao/huobao-drama/backend/src/services/generation-profile.ts");
    const H3 = { provider: 'minimax', model: 'MiniMax-H3', resolution: '720p' };
    
    const local = profileModule.resolveGenerationProfile({ ...H3, capabilityOptions: { localShim: true } });
    const cloud = profileModule.resolveGenerationProfile(H3);
    console.log(JSON.stringify({
      localProfile: local.maxSeconds,
      localRequest: capabilities.videoMaxDuration(H3.provider, H3.model, H3.resolution, { localShim: true }),
      cloudProfile: cloud.maxSeconds,
      cloudRequest: capabilities.videoMaxDuration(H3.provider, H3.model, H3.resolution, {}),
    }));
  
  