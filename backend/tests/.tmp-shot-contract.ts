
    import { validateShotContracts } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/shot-contract-validation.ts';
    
    const r = validateShotContracts([{
      shotId: 'S01-03', shotSize: 'wide', angle: 'eye_level', movement: 'static',
      screenLeft: [], screenRight: [], axisSide: null, castOnScreen: ['陆昭'],
      durationIntent: 8, blockingStart: '', blockingEnd: '',
    }]);
    console.log(JSON.stringify({ errors: r.errors.length, warnFields: r.warnings.map((w) => w.field) }));
  
  