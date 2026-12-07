
    import { buildReferenceGuideBlock } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-reference-guide.ts';
    console.log(buildReferenceGuideBlock([
      { index: 1, name: '首帧', role: 'first_frame', url: '/f.png' },
      { index: 2, name: '古桥', role: 'scene', url: '/s.png' },
      { index: 3, name: '林砚', role: 'character', url: '/c.png' },
    ]));
  