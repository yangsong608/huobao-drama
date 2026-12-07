
    import { buildPlanDocument } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/storyboard-plan-document.ts';
    
    const mkBeat = (id, text, sec, start, end) => ({
      beatId: id, sceneId: 1, kind: 'action', speaker: '', text, dialogueText: '', os: false, osCue: '',
      subjects: [], participants: [], target: null, prop: null, emotion: null, cameraHint: null, vocalAction: null,
      events: 1, estimatedSeconds: sec, changes: [], sourceStart: start, sourceEnd: end, sourceRefs: [], keyBeat: false,
    });
    const b1 = mkBeat('b1', '陆昭半跪据枪', 2, 0, 10);
    const b2 = mkBeat('b2', '陆昭装弹', 3, 11, 20);
    const sheet = {
      scenes: [{
        sceneId: 1, label: 'S01', location: '坡脚', time: '落日',
        cast: ['陆昭', '郑铎'], screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A',
        beats: [b1, b2],
      }],
      beats: [b1, b2],
      sourceChars: [],
    };
    const options = {
      profile: {},
      directorPlan: {
        id: 70, version: 1, plan_hash: 'h', episode_id: 1, episode_number: 1,
        document: { plan: {
          scenes: [{ sceneKey: 'S1', location: '坡脚', cast: ['陆昭', '郑铎'] }],
          keyShots: [{ directorShotId: 'D1-BAD', sceneKey: 'S1', purpose: '冲突', coverage: 'wide / eye_level / static', beatIds: ['B999'], blocking: '', performance: '', sourceRefs: [] }],
          keyBeats: [],
        } },
      },
    };
    const doc = buildPlanDocument(sheet, options);
    console.log(JSON.stringify({
      stoppedAt: doc.gates.combined.stoppedAt,
      passed: doc.gates.combined.passed,
      hasProfile: Boolean(doc.layers.generationProfile),
      hasEditorial: Boolean(doc.layers.editorialPlan),
      degraded: Boolean(doc.gates.degraded),
    }));
  
  