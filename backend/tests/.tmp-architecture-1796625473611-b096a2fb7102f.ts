
    import { normalizeSegmentNeedsPayload } from "file:///F:/work/huobao/huobao-drama/backend/src/services/crew-specialist-automation.ts";
    console.log(JSON.stringify(normalizeSegmentNeedsPayload({
      segments: [
        { segmentId: 'S01', action: { applicable: true, requirement: '桥头取信' } },
        { segmentId: 'S02', effects: '不适用' },
      ],
    })));
  