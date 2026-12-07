
    import { normalizeDirectorActionChains } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan-action-chains.ts";
    const chains = normalizeDirectorActionChains([{
      actionId: 'AC-S02-letter-handover',
      kind: 'other',
      sceneKey: 'S2-boat-under-bridge',
      coverage: {
        main: 'D1S2-02 中近景承载取信全过程',
        geography: 'D1S2-01 已建立上下分层与桥栏地标',
        reaction: 'D1S2-02 尾部林砚接信迟疑半拍',
        insert: 'D1S2-02 内手部交接插入',
        vfxSlowMotion: '不使用慢镜',
        safetyBoundary: '不跨越桥栏',
      },
    }]);
    console.log(JSON.stringify(chains[0].coverage));
  