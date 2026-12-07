
    import { demoteFirstFrameToReference } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-reference-guide.ts';
    console.log(JSON.stringify({
      inserted: demoteFirstFrameToReference({ firstFrame: 'first.png', references: ['scene.png'] }),
      withLastFrame: demoteFirstFrameToReference({ firstFrame: 'first.png', lastFrame: 'last.png', references: ['scene.png'] }),
      empty: demoteFirstFrameToReference({ firstFrame: '', references: ['scene.png'] }),
    }));
  