
    import { normalizeSceneSoundUnits } from "file:///F:/work/huobao/huobao-drama/backend/src/services/storyboard-sound-design.ts";
    const shots = [
      { storyboardNumber: 1, sceneId: 81, location: 'S01', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 2, sceneId: 81, location: 'S01', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 3, sceneId: 81, location: 'S01', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 4, sceneId: 82, location: 'S02', time: null, atmosphere: null, description: '' },
      { storyboardNumber: 5, sceneId: 82, location: 'S02', time: null, atmosphere: null, description: '' },
    ];
    const cues = [
      { kind: 'ambience', unit_key: 'SU01', delivery: 'post', from_shot_number: 1, to_shot_number: 3, description: '桥上' },
      { kind: 'bgm', unit_key: 'SU02', delivery: 'post', from_shot_number: 3, to_shot_number: 4, description: '桥接' },
      { kind: 'ambience', unit_key: 'SU03', delivery: 'post', from_shot_number: 4, to_shot_number: 5, description: '船下' },
    ];
    normalizeSceneSoundUnits(shots, cues);
    console.log(JSON.stringify(cues));
  