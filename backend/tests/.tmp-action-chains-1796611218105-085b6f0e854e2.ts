
    import { normalizeDirectorActionChains } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-plan-action-chains.ts"
    const raw = {
      actionId: 'AC-SPELL-1',
      type: '大型法术',
      scale: '天地级',
      sceneKey: 'S01',
      participants: ['沈砚', '黑衣人'],
      events: [
        { phase: 'setup', description: '结印引动雷云' },
        { phase: 'turn', description: '剑指落下，雷柱贯地' },
        { phase: 'result', description: '地面裂开，气浪掀翻雨幕' },
      ],
      coverage: {
        main: ['D1S02'],
        geography: ['D1S01'],
        reaction: { 黑衣人: ['D1S03'] },
        insert: ['D1S04'],
        vfx: ['D1S01', 'D1S02'],
        aftermath: ['D1S05'],
      },
      vfx: ['遮天雷云', '雷柱贯地', '地裂气浪'],
      safetyBoundary: '雷柱不落在人物身上，群众沿街退开',
    }
    console.log(JSON.stringify(normalizeDirectorActionChains([raw])))
  