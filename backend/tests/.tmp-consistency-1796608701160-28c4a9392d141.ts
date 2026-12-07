
    import { acceptanceGateLevel, acceptanceGateItem } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/acceptance-gate-policy.ts';
    console.log(JSON.stringify({
      missing: acceptanceGateLevel({ hasReport: false }, false),
      failed: acceptanceGateLevel({ hasReport: true, verdict: 'fail' }, false),
      failedFormal: acceptanceGateLevel({ hasReport: true, verdict: 'fail' }, true),
      staleDraft: acceptanceGateLevel({ hasReport: true, stale: true, verdict: 'pass' }, false),
      staleFormal: acceptanceGateLevel({ hasReport: true, stale: true, verdict: 'pass' }, true),
      warned: acceptanceGateLevel({ hasReport: true, verdict: 'warn' }, true),
      passed: acceptanceGateLevel({ hasReport: true, verdict: 'pass' }, true),
      message: acceptanceGateItem(5, { verdict: 'fail', checks: [
        { verdict: 'fail', label: '人物在场' },
        { verdict: 'pass', label: '轴线与屏幕方向' },
      ] }, false).message,
    }));
  