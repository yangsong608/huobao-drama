
    import { decideAssetIdentity, durableStateKey } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/asset-resolution.ts';
    const out = await (async () => { 
    return {
      transient: durableStateKey({ state: { condition: '枪身沾土' } }, 'items'),
      durable: durableStateKey({ state: { condition: '战损' } }, 'items'),
    };
   })();
    console.log(JSON.stringify(out));
  