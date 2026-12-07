
    import {
      deriveCrowdEvidence,
      crowdCueSupported,
      filterUnsupportedCrowd,
      sanitizeSoundPlanSummary,
      summaryDeclaresNoCrowd,
    } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/sound-plan-crowd.ts';
    import { ensureSceneSoundLayers } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/storyboard-sound-design.ts';
    
    const shots = [
      { storyboardNumber: 1, sceneId: 1, location: 'S01', time: null, atmosphere: null, description: '郑铎把两只手摊开在身侧。' },
      { storyboardNumber: 2, sceneId: 1, location: 'S01', time: null, atmosphere: null, description: '陆昭半跪着。' },
    ];
    const added = ensureSceneSoundLayers(shots, [], 'post');
    console.log(JSON.stringify({ kinds: added.map(c => c.kind), ambience: added.find(c => c.kind === 'ambience')?.description || '' }));
  
  