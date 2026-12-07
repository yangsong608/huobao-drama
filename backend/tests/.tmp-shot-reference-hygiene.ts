import * as mod from 'file:///F:/work/huobao/huobao-drama/backend/src/services/post-generation-validation.ts';

    const report = (checks, issues = []) => ({ checks, issues });
    console.log(JSON.stringify({
      presence: mod.cameraFactFailureReasons(report([{ key: 'presence', verdict: 'fail', detail: '画外人物入画' }])),
      action: mod.cameraFactFailureReasons(report([{ key: 'action', verdict: 'fail', detail: '核心动作缺失' }])),
      prop: mod.cameraFactFailureReasons(report([{ key: 'prop', verdict: 'fail', detail: '弹袋异化' }])),
      subtitleWarn: mod.cameraFactFailureReasons(report([{ key: 'subtitle', verdict: 'warn', detail: '烧录字幕' }])),
      issueOnly: mod.cameraFactFailureReasons(report([], [{ code: 'accept_presence', severity: 'error', message: '画外人物入画' }])),
      lip: mod.cameraFactFailureReasons(report([{ key: 'lip', verdict: 'fail', detail: '口型' }])),
      audio: mod.cameraFactFailureReasons(report([{ key: 'audio', verdict: 'fail', detail: '削波' }])),
      clean: mod.cameraFactFailureReasons(report([{ key: 'shot_size', verdict: 'pass', detail: 'ok' }])),
    }));
  