
    import { decideAssetIdentity, durableStateKey } from 'file:///F:/work/huobao/huobao-drama/backend/src/services/asset-resolution.ts';
    const out = await (async () => { 
    return decideAssetIdentity({
      kind: 'items',
      incoming: { name: '半枚兽核', type: '物品/关键物证', state: { condition: '战损' } },
      candidateDetails: [
        {"id":1,"name":"半枚兽核","type":"物品/关键物证","identityKey":"asset-same-subject","assetState":"{}","imageUrl":"img.png","deletedAt":null},
        {"id":2,"name":"半枚兽核","type":"物品/关键物证","identityKey":"asset-same-subject","assetState":"{\"condition\":\"战损\"}","imageUrl":null,"deletedAt":null},
      ],
    });
   })();
    console.log(JSON.stringify(out));
  