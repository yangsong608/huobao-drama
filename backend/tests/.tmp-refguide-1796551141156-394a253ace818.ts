
    import { demoteFirstFrameToReference } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-reference-guide.ts';
    const result = demoteFirstFrameToReference({
      firstFrame: '/static/a/first.png',
      references: ['/static/a/first.png', '/static/a/scene.png', '/static/a/char.png'],
    });
    console.log(JSON.stringify(result));
  