
    import { normalizeShotNeedsPayload } from "file:///F:/work/huobao/huobao-drama/backend/src/services/crew-specialist-automation.ts";
    console.log(JSON.stringify(normalizeShotNeedsPayload({
      requirements: [
        { shotId: 'S1-01', role: '武指', applicable: true, reason: '桥栏边取信动作需武指' },
        { shotId: 'S1-02', role: '特效', applicable: false, reason: '不适用' },
      ],
    })));
  