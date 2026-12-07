
    import { appendReferenceGuide, hasReferenceGuide, buildReferenceGuideBlock } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-reference-guide.ts';
    const block = buildReferenceGuideBlock([{ index: 1, name: '首帧', role: 'first_frame', url: '/f.png' }]);
    const once = appendReferenceGuide('原始提示词', block);
    const twice = appendReferenceGuide(once, block);
    console.log(JSON.stringify({ once, twice, detected: hasReferenceGuide(once) }));
  