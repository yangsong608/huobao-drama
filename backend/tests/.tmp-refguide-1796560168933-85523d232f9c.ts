
    import { buildReferenceGuideBlock } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/video-reference-guide.ts';
    import { compileH3Prompt } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/h3-prompt.ts';
    const block = buildReferenceGuideBlock([{ index: 1, name: '首帧', role: 'first_frame', url: '/f.png' }]);
    console.log(compileH3Prompt('画面延续\n' + block, 'silent'));
  