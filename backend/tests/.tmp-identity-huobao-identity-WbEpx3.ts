
    import { decideAssetIdentity, durableStateKey } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/asset-resolution.ts';
    const out = await (async () => { 
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/关键物证', state: { condition: '镜筒沾土，被袖口抹过一圈' } },
      candidateDetails: [{"id":1,"name":"半枚兽核","type":"物品/关键物证","identityKey":"asset-same-subject","assetState":"{}","imageUrl":"img.png","deletedAt":null}],
    });
   })();
    console.log(JSON.stringify(out));
  