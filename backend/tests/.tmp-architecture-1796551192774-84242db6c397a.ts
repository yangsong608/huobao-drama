
    import { clampShotNeedsToApprovedCandidates } from "file:///F:/work/huobao/huobao-drama/backend/src/services/crew-specialist-automation.ts";
    const view = {
      document: { layers: { shotPlan: { shots: [
        { shotId: 'S1-01', sceneLabel: 'S01' },
        { shotId: 'S1-02', sceneLabel: 'S02' },
      ] } } },
    };
    const approved = [{ segmentId: 'S01', role: 'action', candidateId: 11 }];
    const rows = clampShotNeedsToApprovedCandidates([
      { planShotId: 'S1-01', role: 'action', applicable: true, requirement: '桥栏边取信' },
      { planShotId: 'S1-02', role: 'action', applicable: true, requirement: '登船动作' },
    ], view, approved);
    console.log(JSON.stringify(rows));
  