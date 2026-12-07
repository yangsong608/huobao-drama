
    import { decideAssetIdentity, durableStateKey } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/asset-resolution.ts';
    const out = await (async () => { 
    return decideAssetIdentity({ kind: 'items', incoming: { name: '半枚兽核' }, candidateDetails: [] });
   })();
    console.log(JSON.stringify(out));
  