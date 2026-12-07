
    import { declaredShotSeconds, recalculatePlanDurations } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/director-shot-map.ts';
    const plan: any = {
      shots: [
        { shotId: 'a', durationIntent: 4, flags: ['very_short_intent'] },
        { shotId: 'b', durationIntent: 5, flags: [] },
      ],
      scenes: [],
      totalDurationIntent: 9,
      averageDuration: 4.5,
    };
    recalculatePlanDurations(plan);
    console.log(JSON.stringify({
      bySec: declaredShotSeconds({ durationSec: 9 }),
      byDuration: declaredShotSeconds({ duration: 7 }),
      bySnake: declaredShotSeconds({ duration_seconds: 6 }),
      missing: declaredShotSeconds({ purpose: 'x' }),
      total: plan.totalDurationIntent,
      average: plan.averageDuration,
      flags: plan.shots[0].flags,
    }));
  