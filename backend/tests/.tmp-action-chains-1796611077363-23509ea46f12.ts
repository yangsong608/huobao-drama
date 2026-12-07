
    import { parseDirectorShotHints } from "file:///F:/work/huobao/huobao-drama/backend/src/services/director-shot-hints.ts"
    const cast = ['沈砚', '黑衣人']
    const ots = parseDirectorShotHints({
      coverage: '中近景，过黑衣人右肩看沈砚，平视，A 侧轴线；static；前景肩占画面右，沈砚正面在画面左',
      purpose: '交付对白与沉默回应',
    }, cast)
    const field = parseDirectorShotHints({ screenLeft: '沈砚', screenRight: '黑衣人（右前景肩）' }, cast)
    console.log(JSON.stringify({ ots, field }))
  