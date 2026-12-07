
  import {
    needsMultiCastSplit,
    needsEmotionTurnSplit,
    needsVfxBoundarySplit,
    findSplitTrigger,
    sameEmotionFamily,
    MULTI_CAST_SPLIT_THRESHOLD,
  } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/shot-split-triggers.ts';
  import { semanticBoundary } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/storyboard-beat-plan.ts';

  const out = {
    threshold: MULTI_CAST_SPLIT_THRESHOLD,
    // ①三人以上
    cast2: needsMultiCastSplit(['陆昭', '郑铎']),
    cast3: needsMultiCastSplit(['陆昭', '郑铎', '沈砚']),
    cast4: needsMultiCastSplit(['陆昭', '郑铎', '沈砚', '黑衣人']),
    castDup: needsMultiCastSplit(['陆昭', '陆昭', '郑铎']),
    castEmpty: needsMultiCastSplit([]),
    // ④情绪转折
    emotionTurn: needsEmotionTurnSplit('他满脸愤怒', '他忽然恐惧起来'),
    emotionSame: needsEmotionTurnSplit('他很愤怒', '他暴怒起来'),
    emotionFamily: needsEmotionTurnSplit('他很愤怒', '他恨意翻涌'),
    emotionOneSide: needsEmotionTurnSplit('他站定', '他忽然害怕'),
    emotionNeutral: needsEmotionTurnSplit('他满脸愤怒', '他忽然笑了'),
    emotionSmile: needsEmotionTurnSplit('他微笑', '他很愤怒'),
    emotionNone: needsEmotionTurnSplit('他站定', '他抬手'),
    // ⑤特效起止
    vfxStart: needsVfxBoundarySplit('他站定', '火焰骤然亮起'),
    vfxEnd: needsVfxBoundarySplit('火焰翻涌', '火焰渐渐消散'),
    vfxBoth: needsVfxBoundarySplit('火焰亮起', '火焰消散'),
    vfxNone: needsVfxBoundarySplit('他站定', '他抬手'),
    // 组合优先级
    combined: findSplitTrigger({ castNames: ['甲','乙','丙'], previousText: '他很愤怒', nextText: '火焰亮起' }),
    // semanticBoundary 已接入情绪转折
    semEmotion: semanticBoundary(
      { subject: '陆昭', target: '', emotion: '愤怒', prop: '', camera: '', vocalAction: '' },
      { subject: '陆昭', target: '', emotion: '恐惧', prop: '', camera: '', vocalAction: '' },
    ),
    semEmotionSame: semanticBoundary(
      { subject: '陆昭', target: '', emotion: '愤怒', prop: '', camera: '', vocalAction: '' },
      { subject: '陆昭', target: '', emotion: '暴怒', prop: '', camera: '', vocalAction: '' },
    ),
    semNoEmotion: semanticBoundary(
      { subject: '陆昭', target: '', emotion: '', prop: '', camera: '', vocalAction: '' },
      { subject: '陆昭', target: '', emotion: '', prop: '', camera: '', vocalAction: '' },
    ),
    family: sameEmotionFamily('愤怒', '暴怒'),
    familyCross: sameEmotionFamily('愤怒', '恐惧'),
  };
  console.log(JSON.stringify(out));
