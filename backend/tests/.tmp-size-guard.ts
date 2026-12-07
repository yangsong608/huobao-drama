import { shotSizeLabel, resolveShotSize } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/shot-size-guard.ts';
console.log(JSON.stringify({
    master: shotSizeLabel('master'), ots: shotSizeLabel('ots'), insert: shotSizeLabel('insert'),
    wide: shotSizeLabel('wide'), mediumClose: shotSizeLabel('medium_close'),
    resolveMaster: resolveShotSize('master'), resolveWide: resolveShotSize('wide'),
    resolveFallback: resolveShotSize(null, 'medium'),
    resolveBadFallback: resolveShotSize(null, 'master'),
  }))