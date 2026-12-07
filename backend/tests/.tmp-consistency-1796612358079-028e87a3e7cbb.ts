
    import { directorCutPlan } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/director-shot-map.ts';
    const beat = (id, text, seconds) => ({
      beatId: id, kind: 'action', speaker: '', text, dialogueText: '', os: false, osCue: '',
      subjects: ['林砚'], participants: ['林砚'], target: null, prop: null, emotion: null,
      cameraHint: null, vocalAction: null, events: 1, estimatedSeconds: seconds,
      changes: ['action'], sourceStart: 0, sourceEnd: 5,
    });
    const sheet: any = { scenes: [{
      sceneId: 1, label: 'S01', location: '桥头', time: '深夜', cast: ['林砚', '青衣女子'],
      screenLeft: '林砚', screenRight: '青衣女子', axisSide: 'A', landmarkSide: null, spaceSource: 'contract',
      beats: [beat('b1', '林砚走上桥', 2), beat('b2', '林砚收伞', 2), beat('b3', '船滑出桥洞', 2)],
    }] };
    const view = (extra: any) => ({
      episode_number: 1,
      document: { plan: {
        scenes: [{ sceneKey: 'S01', cast: ['林砚', '青衣女子'], beatIds: ['b1', 'b2', 'b3'] }],
        keyShots: [
          { directorShotId: 'D1S1-01', sceneKey: 'S01', purpose: '建立', beatIds: ['b1'], ...extra },
          { directorShotId: 'D1S1-02', sceneKey: 'S01', purpose: '收伞', beatIds: ['b2'], ...extra },
        ],
      } },
    });
    const withLength = directorCutPlan(sheet, view({ durationSec: 4 }));
    const withoutLength = directorCutPlan(sheet, view({}));
    console.log(JSON.stringify({
      withLength: withLength.breakBeforeBeatIds,
      withoutLength: withoutLength.breakBeforeBeatIds,
    }));
  