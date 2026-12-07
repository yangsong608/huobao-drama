
    import { healPlanDataWithDirectorMappings } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/storyboard-plan-document.ts';
    
    const document = {
      layers: {
        beatSheet: {
          scenes: [{ sceneId: 1, label: 'S01', location: '坡脚', cast: ['陆昭', '郑铎'], beats: [1, 2, 3] }],
          beats: [1, 2, 3].map(n => ({
            beatId: 'beat-' + n, sceneId: 1, kind: 'action', speaker: '', text: '原文' + n,
            dialogueText: '', os: false, osCue: '', subjects: [], participants: [],
            target: null, prop: null, emotion: null, cameraHint: null, vocalAction: null,
            events: 1, estimatedSeconds: 5, changes: [], sourceStart: n * 10, sourceEnd: n * 10 + 5,
          })),
          sourceChars: [],
        },
        shotPlan: {
          shots: ['S01-01', 'S01-02', 'S01-03'].map((id, i) => ({
            shotId: id, sceneId: 1, sceneLabel: 'S01', beatIds: ['beat-' + (i + 1)],
            function: 'master', subject: '陆昭', castOnScreen: ['陆昭'], castOffScreen: [],
            screenLeft: '陆昭', screenRight: '郑铎', axisSide: 'A', foregroundShoulder: null,
            camera: { shotSize: 'medium', angle: 'eye_level', movement: 'static' },
            blockingStart: '', blockingEnd: '', gazeTarget: null, props: [],
            durationIntent: 5, durationBasis: 'content_estimate', reason: '',
            sourceExcerpt: '原文' + (i + 1), flags: [],
          })),
          scenes: [{ sceneId: 1, label: 'S01', cast: ['陆昭', '郑铎'], spaceSource: 'explicit', beats: [] }],
          totalDurationIntent: 15, averageDuration: 5, unclaimedBeatIds: [], flags: [],
        },
        directorMappings: [],
      },
      gates: {
        director: { passed: false, errorCount: 1, warningCount: 0 },
        combined: { passed: false, errorCount: 1, warningCount: 0 },
        directorIssues: [{ ruleId: 'D1-MAP-17', severity: 'error', shotIds: ['D1-BAD'], message: '旧 Beat', evidence: '', action: '' }],
      },
    };
    const directorPlan = {
      document: { plan: {
        scenes: [{ sceneKey: 'S1', location: '坡脚', cast: ['陆昭', '郑铎'], space: null }],
        keyShots: [
          { directorShotId: 'D1-01', sceneKey: 'S1', purpose: '建立', coverage: 'wide / eye_level / static', beatIds: ['beat-1'], blocking: '', performance: '', sourceRefs: [] },
          { directorShotId: 'D1-03', sceneKey: 'S1', purpose: '收尾', coverage: 'wide / low_angle / follow', beatIds: ['beat-3'], blocking: '', performance: '', sourceRefs: [] },
        ],
        keyBeats: [],
      } },
      episode_id: 1, episode_number: 1,
    };
    const result = healPlanDataWithDirectorMappings(document, directorPlan);
    console.log(JSON.stringify({
      repaired: result.repairedShotIds,
      demoted: result.demotedRuleIds,
      applied: document.layers.shotPlan.shots.map(s => ({ id: s.shotId, ids: s.directorShotIds || [], size: s.camera.shotSize })),
      mappings: document.layers.directorMappings.length,
    }));
  
  