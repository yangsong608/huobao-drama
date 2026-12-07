# T09.3 后期交接自动化证据（2026-11-23）

- `pipeline-lineage-matrix-e2e.test.ts`：Take 切换、字幕改字、BGM/环境声变化、剪辑 Take/字幕来源变化，分别使混音/成片/剪辑/导出 stale；断言 film_id、source_merge_id、mix_revision_id、edit_revision_id 与各 plan hash。
- `edit-actions.test.ts` / `edit-bootstrap.test.ts`：on 保存/预览/导出；readonly 写入 403；off 返回 `EDIT_WORKSPACE_OFF`。
- `export-routes.test.ts`：`/episodes/:id/export-checks` 返回台词/视频/混音/字幕/FFmpeg/磁盘结构；无成片时降级。
- `delivery-lineage.test.ts`：镜头视频变化后 film/export stale 并给出恢复动作。
- `pipeline-full-short-drama-e2e.test.ts`：同一 episode 从 V3 落镜到混音、剪辑、导出、current film，lineage 中 film/mix/edit/export 均非 stale。

自动化门禁：相关 54/54；T10 全链 1/1。真实成片视听、真实后期素材差异仍归 T11；本证据不把合成媒体当最终质量验收。