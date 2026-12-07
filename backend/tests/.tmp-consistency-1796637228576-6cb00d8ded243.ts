
    import { parseDirectorShotHints } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/director-shot-hints.ts';
    const cast = ['林砚', '青衣女子'];
    const offscreen = parseDirectorShotHints({
      coverage: '信纸特写',
      blocking: '林砚在桥栏边就月色展信；女子在画外下方，保持沉默',
    }, cast);
    const voiceOver = parseDirectorShotHints({
      coverage: '中景',
      blocking: '林砚立在桥头；画外音：远处有人喊他',
    }, cast);
    const onscreen = parseDirectorShotHints({
      coverage: '中景',
      blocking: '林砚在画面左侧，青衣女子在画面右侧',
    }, cast);
    console.log(JSON.stringify({
      offscreen: offscreen.castOffScreen,
      voiceOver: voiceOver.castOffScreen,
      onscreen: onscreen.castOffScreen,
    }));
  