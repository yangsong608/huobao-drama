
    import { compileOpeningFrame, cameraFromDescription, shotSizeLabel } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/storyboard-opening-frame.ts';
    const contract = {
      contract_version: 1,
      action_start: '林砚撑伞立在桥心',
      negative_constraints: '无文字水印',
      cast_on_screen: [{ id: 1, name: '林砚' }],
      cast_off_screen: [],
      screen_left: [],
      screen_right: [],
      axis_side: 'A',
      foreground_shoulder: null,
      blocking_start: '林砚持伞',
      gaze_target: null,
    };
    const compiled = compileOpeningFrame({
      contract,
      scene: '青石桥桥头',
      style: '国风',
      shotType: shotSizeLabel('master'),
      angle: 'eye_level',
      sceneTime: '深夜',
      sceneLighting: '冷调月光，水面细碎反光',
      sceneSetting: '青石拱桥，桥面积水，黛瓦白墙',
      references: [],
    });
    console.log(JSON.stringify({
      prompt: compiled.prompt,
      legacySize: shotSizeLabel('中景'),
      functionSize: shotSizeLabel('ots'),
      camera: cameraFromDescription('【D1-CAMERA-V1】景别=close_up；角度=high_angle；运镜=push_in；覆盖依据=x'),
    }));
  