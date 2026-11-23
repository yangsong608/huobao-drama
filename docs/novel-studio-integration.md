# 小说工坊嵌入

火宝 `/novels` 与 `/novels/:id` 使用本地同源 `/yinghui/` 页面。该地址挂载共享 Node 运行时，不反向代理 DSH 小说接口。

## 代码与数据

- 共享发布代码：`shared/novel-studio/`，由小说工坊的同步脚本生成。只在小说工坊源项目修改业务逻辑，然后重新构建、同步。
- 可通过 `HUOBAO_NOVEL_STUDIO_BUNDLE` 指定共享发布目录；目录须包含 `dsh-plugin/lib/server/runtime.js` 与 `reference/yinghui/frontend/dist/index.html`。
- 火宝小说数据库：`HUOBAO_DATA_DIR/novel-studio/app.db`。
- 火宝小说正文：`HUOBAO_DATA_DIR/novel-studio/work/`。
- 未设置 `HUOBAO_DATA_DIR` 时，遵循火宝现有 `DATA_ROOT` 规则；不使用小说工坊源项目或 DSH 的数据库、正文目录。
- Electron 将共享代码复制到 `resources/novel-studio` 并注入目录。Docker 从构建上下文复制 `shared/novel-studio`；构建前需要同步共享发布代码。

`GET /api/v1/novel-studio/health` 返回 `module: novel-studio`、`host: huobao`、`independent_data: true` 与实例标识。AI 的远程 Agent 桥仅发送提示和会话参数，使用实例标识隔离会话；DSH 未启动时，本地资料仍可读取、编辑，生成操作会提示启动 DSH。可用 `NOVEL_STUDIO_DSH_AGENT_ORIGIN` 指定本机 DSH Agent 地址，不配置时自动发现；不需要复制令牌或模型密钥。

## 短剧导入

`POST /api/v1/novel-studio/imports/preview` 与 `/imports/apply` 接受：

```json
{
  "source": {
    "id": "novel-id",
    "title": "标题",
    "chapters": [{ "index": 1, "title": "第一章", "content": "正文" }],
    "story_bible": { "coreSeed": "核心设定" },
    "version": "源稿版本"
  },
  "options": { "split_mode": "chapter", "auto_extract": false, "auto_pipeline": false }
}
```

预览返回 `data.source_hash`；应用必须附带该值，否则返回 409。源稿改变后需重新预览。`/sync/preview` 与 `/sync/apply` 另外接受 `import_id` 和 `sync` 选项，并使用相同哈希校验。

导入映射保存在火宝自身 `novel_studio_sources` 表中。旧 `novels` 表只保留历史稿件和短剧导入缓存；预览不保存缓存。重复应用保持幂等；同步保留人工改过的短剧集，拒绝覆盖冲突。桥接不自动启动模型提取或制作流水线。旧小说读接口、导出与短剧导入兼容接口继续保留；旧小说编辑、AI 生成和 `/novel-jobs` 入口返回 410。

后端测试使用临时数据库及假 Agent，不调用付费生成：

```sh
cd backend
node --import tsx --test tests/novel-studio*.test.ts tests/novel-import.test.ts tests/novel-sync.test.ts
npm run typecheck
cd ../frontend
npm run generate
```

## 火宝外观适配

`NovelStudioFrame` 只保留火宝的应用导航，使用 `data-studio-host="huobao"` 标记同源 iframe。共享前端在挂载前读取父页面 `studio.css` 的语义变量：背景、文字、橙色主操作、状态色、字体、圆角与阴影，并监听父页面主题属性变化。火宝的浅色、深色及跟随系统切换即时作用于小说页面；不显示小说工坊单独的品牌和主题开关。页面留白采用火宝列表的 20px / 28px，窄屏 16px；按钮沿用胶囊形、卡片 14px 圆角。适配仅在明确标记的同源嵌入下启用，DSH 的主题偏好与外观不变。

共享前端样式和主题适配器在小说工坊源码维护，禁止修改 `shared/novel-studio` 生成目录。此适配不访问父页面业务数据、存储或模型配置。
