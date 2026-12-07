# T05.2 A/B/E 覆盖与镜头语言镜像（2026-11-23）

| 样例 | 输入/断言 | 结果 | 证据 |
|---|---|---|---|
| A 对话 | 两步 OTS/反打：pairId、cutReason、screenLeft/right、axisSide；逐步 beatIds 与目标 Beat 一致 | 通过；mapping 保留 PAIR-A/切点理由/左右/轴线 | `backend/tests/director-shot-map.test.ts` “A/B 样例保留正反打配对…” |
| B 信息揭示 | 单步 insert close_up + beatIds；目标镜头 Beat 有交集 | 通过；ShotPlan camera=close_up，coverageStepBeatIds 保留 | 同上 |
| E 越轴 | A→B 轴且 axisCrossingReason；无理由翻转对照 | 合法 B 轴保留并触发 P4-C1-EXCEPTION；无理由翻转 P4-C1 阻断 | `director-shot-map.test.ts` “五层计划保留逐步越轴…” / “无理由跨轴…” |
| 错配负例 | step B3 命中目标 B2 | D1-MAP-14 阻断，不放行 | 同文件“逐步 coverage…错配时阻断” |

补充：`D1-MAP-14` 已接入，正例/负例 20/20；本表只证明合同与映射，不证明真实影像质量（T11）。