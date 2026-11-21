/** MCP novel 域工具：小说写作与小说→短剧导入。 */
import type { ToolDef } from '../registry.js'
import { bool, int, intArray, obj, parseChapterRange, str } from '../registry.js'
import { callApi } from '../internal-api.js'
import { commitNovelImport } from '../../novel-import.js'

export const novelTools: ToolDef[] = [
  {
    name: 'import_novel_to_drama',
    description: '把小说按章节导入为短剧（默认 16:9、1200 字/集、规则生成背景）。target_words 为每集目标字数（600-5000，不是硬上限）；request_id 幂等，返回 import_id / drama_id / episode_count。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      title: str('短剧标题（默认《小说名》短剧）'),
      aspect_ratio: str('画幅 16:9 或 9:16（默认 16:9）'),
      target_words: int('每集目标字数（600-5000，目标值而非硬上限）'),
      chapter_range: str('章节范围，如 1-10 或 1,3,5；留空导入全部'),
      request_id: str('幂等键（可选）'),
    }, ['novel_id']),
    handler: async ({ novel_id, title, aspect_ratio, target_words, chapter_range, request_id }) => {
      const id = Number(novel_id)
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('novel_id 必须是正整数')
      const result = await commitNovelImport(id, {
        title: typeof title === 'string' ? title : undefined,
        aspect_ratio: typeof aspect_ratio === 'string' ? aspect_ratio : undefined,
        target_words: target_words === undefined || target_words === null ? undefined : Number(target_words),
        chapter_nos: parseChapterRange(chapter_range),
        request_id: typeof request_id === 'string' ? request_id : undefined,
      })
      return {
        import_id: result.import_id,
        drama_id: result.drama_id,
        episode_count: result.episode_count,
        existing: result.existing,
      }
    },
  },
  {
    name: 'list_novels',
    description: '列出小说（分页/关键字/状态过滤），返回列表与分页信息。',
    inputSchema: obj({
      keyword: str('标题或主题关键字'),
      status: str('状态过滤（draft / writing / completed 等）'),
      page: int('页码，从 1 开始'),
      page_size: int('每页数量'),
    }),
    handler: ({ keyword, status, page, page_size }) => callApi('GET', '/api/v1/novels', {
      query: { keyword, status, page, page_size },
    }),
  },
  {
    name: 'get_novel',
    description: '读取小说详情：全量章节正文、解析后的章节大纲、已导入短剧记录。',
    inputSchema: obj({ novel_id: int('小说 ID') }, ['novel_id']),
    handler: ({ novel_id }) => callApi('GET', `/api/v1/novels/${Number(novel_id)}`),
  },
  {
    name: 'list_novel_jobs',
    description: '列出某小说的生成任务（可按 status 过滤），含进度、结果与错误。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      status: str('任务状态过滤（running / done / failed / cancelled / interrupted）'),
    }, ['novel_id']),
    handler: ({ novel_id, status }) => callApi('GET', `/api/v1/novels/${Number(novel_id)}/jobs`, {
      query: { status },
    }),
  },
  {
    name: 'get_novel_job',
    description: '读取单个小说生成任务（含 result / partial / error）。',
    inputSchema: obj({ job_id: int('任务 ID') }, ['job_id']),
    handler: ({ job_id }) => callApi('GET', `/api/v1/novel-jobs/${Number(job_id)}`),
  },
  {
    name: 'list_novel_imports',
    description: '列出小说的导入记录（含 has_update、上次同步时间与摘要）。',
    inputSchema: obj({ novel_id: int('小说 ID') }, ['novel_id']),
    handler: ({ novel_id }) => callApi('GET', `/api/v1/novels/${Number(novel_id)}/imports`),
  },
  {
    name: 'get_novel_graph',
    description: '读取小说灵感罗盘图谱（graph_data 与 chapter_graphs，不含正文）。',
    inputSchema: obj({ novel_id: int('小说 ID') }, ['novel_id']),
    handler: ({ novel_id }) => callApi('GET', `/api/v1/novels/${Number(novel_id)}/graph`),
  },
  {
    name: 'create_novel',
    description: '新建小说。genre 传题材数组；background 传故事背景；writing_style 传 {key,name,prompt} 文风快照；章节数与单章字数会被后端限制在合法范围。',
    inputSchema: obj({
      title: str('小说标题'),
      topic: str('主题/一句话梗概'),
      genre: { type: 'array', items: { type: 'string' }, description: '题材列表，如 ["悬疑","推理"]' },
      background: str('故事背景（可空）'),
      writing_style: {
        type: 'object',
        description: '文风快照 {key,name,prompt}（可空）',
        properties: { key: str('预设 key'), name: str('文风名称'), prompt: str('文风提示词') },
      },
      number_of_chapters: int('计划章节数'),
      word_number: int('单章目标字数'),
      user_guidance: str('创作指导'),
    }, ['title']),
    handler: args => callApi('POST', '/api/v1/novels', { body: args }),
  },
  {
    name: 'update_novel',
    description: '更新小说白名单字段：标题/主题/题材/背景/文风/章数字数/指导/架构五件套与生成标记。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      title: str('标题'),
      topic: str('主题'),
      genre: { type: 'array', items: { type: 'string' }, description: '题材列表' },
      background: str('故事背景'),
      writing_style: {
        type: 'object',
        description: '文风快照 {key,name,prompt}；传 null 清除',
        properties: { key: str('预设 key'), name: str('文风名称'), prompt: str('文风提示词') },
      },
      number_of_chapters: int('计划章节数'),
      word_number: int('单章目标字数'),
      user_guidance: str('创作指导'),
      core_seed: str('核心种子'),
      character_dynamics: str('角色动力学'),
      character_state: str('角色状态'),
      world_building: str('世界观'),
      plot_architecture: str('情节架构'),
      chapter_blueprint: str('章节大纲原文'),
      global_summary: str('全局摘要'),
      graph_meta: str('图谱元信息（JSON 字符串）'),
      architecture_generated: bool('架构是否已生成'),
      blueprint_generated: bool('大纲是否已生成'),
    }, ['novel_id']),
    handler: ({ novel_id, ...patch }) => callApi('PUT', `/api/v1/novels/${Number(novel_id)}`, { body: patch }),
  },
  {
    name: 'delete_novel',
    description: '软删小说；已导入的短剧保留，导入映射由后端标记 orphaned。',
    inputSchema: obj({ novel_id: int('小说 ID') }, ['novel_id']),
    handler: ({ novel_id }) => callApi('DELETE', `/api/v1/novels/${Number(novel_id)}`),
  },
  {
    name: 'save_novel_chapter',
    description: '保存章节标题/正文/状态。base_updated_at 传当前 updated_at 做乐观锁，冲突返回 409。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      chapter_no: int('章节号'),
      title: str('章节标题'),
      content: str('章节正文'),
      status: str('章节状态（draft / final 等）'),
      base_updated_at: str('保存前读到的 updated_at，用于冲突检测'),
    }, ['novel_id', 'chapter_no']),
    handler: ({ novel_id, chapter_no, ...body }) => callApi(
      'PUT',
      `/api/v1/novels/${Number(novel_id)}/chapters/${Number(chapter_no)}`,
      { body },
    ),
  },
  {
    name: 'delete_novel_import',
    description: '删除小说到短剧的导入映射，保留短剧与已有剧集。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      import_id: int('导入记录 ID'),
    }, ['novel_id', 'import_id']),
    handler: ({ novel_id, import_id }) => callApi(
      'DELETE',
      `/api/v1/novels/${Number(novel_id)}/imports/${Number(import_id)}`,
    ),
  },
  {
    name: 'generate_novel_architecture',
    description: '启动五步架构生成任务（coreSeed→characterDynamics→characterState→worldBuilding→plotArchitecture），返回 job_id，用任务工具轮询。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      force: bool('已有架构时强制重生成'),
    }, ['novel_id']),
    handler: ({ novel_id, force }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/architecture/generate`,
      { body: { force: Boolean(force) } },
    ),
  },
  {
    name: 'generate_novel_blueprint',
    description: '启动章节大纲生成任务（按章节数分块），返回 job_id，用任务工具轮询。',
    inputSchema: obj({ novel_id: int('小说 ID') }, ['novel_id']),
    handler: ({ novel_id }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/blueprint/generate`,
      { body: {} },
    ),
  },
  {
    name: 'generate_novel_chapter',
    description: '启动章节草稿生成任务。章节已有正文且 force=false 返回 409；content 可作为改写依据。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      chapter_no: int('章节号'),
      force: bool('已有正文时强制覆盖'),
      content: str('改写依据（可选）'),
    }, ['novel_id', 'chapter_no']),
    handler: ({ novel_id, chapter_no, force, content }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/chapters/${Number(chapter_no)}/generate`,
      { body: { force: Boolean(force), content } },
    ),
  },
  {
    name: 'finalize_novel_chapter',
    description: '启动章节定稿任务，返回 job_id；content 可传当前修改稿。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      chapter_no: int('章节号'),
      content: str('待定稿正文（可选）'),
    }, ['novel_id', 'chapter_no']),
    handler: ({ novel_id, chapter_no, content }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/chapters/${Number(chapter_no)}/finalize`,
      { body: { content } },
    ),
  },
  {
    name: 'enrich_novel_chapter',
    description: '启动章节扩写/润色任务，返回 job_id；word_number 为目标字数。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      chapter_no: int('章节号'),
      content: str('待扩写正文（可选）'),
      word_number: int('目标字数'),
    }, ['novel_id', 'chapter_no']),
    handler: ({ novel_id, chapter_no, content, word_number }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/chapters/${Number(chapter_no)}/enrich`,
      { body: { content, word_number } },
    ),
  },
  {
    name: 'cancel_novel_job',
    description: '取消小说生成任务；已结束任务原样返回。',
    inputSchema: obj({ job_id: int('任务 ID') }, ['job_id']),
    handler: ({ job_id }) => callApi('POST', `/api/v1/novel-jobs/${Number(job_id)}/cancel`),
  },
  {
    name: 'preview_novel_import',
    description: '导入前预览：按章节范围与拆集模式给出集数、标题与正文字数，不创建短剧。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      title: str('短剧标题'),
      style: str('风格预设 value'),
      aspect_ratio: str('画幅 16:9 或 9:16'),
      chapter_nos: intArray('章节号数组，留空导入全部'),
      split_mode: str('拆集模式：legacy / words / chapter'),
      target_words: int('每集目标字数（600-5000，仅 words 模式生效）'),
      include_draft: bool('是否包含草稿章节'),
      background_mode: str('背景生成模式：rule / ai / none'),
      auto_extract: bool('导入后自动提取角色'),
      auto_pipeline: bool('导入后自动入队（需开启队列）'),
    }, ['novel_id']),
    handler: ({ novel_id, ...input }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/imports/preview`,
      { body: input },
    ),
  },
  {
    name: 'preview_novel_sync',
    description: '预览小说到短剧的同步差异：new/updated/conflict/missing/unchanged 与冲突原因，不写库。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      import_id: int('导入记录 ID'),
    }, ['novel_id', 'import_id']),
    handler: ({ novel_id, import_id }) => callApi(
      'GET',
      `/api/v1/novels/${Number(novel_id)}/imports/${Number(import_id)}/preview`,
    ),
  },
  {
    name: 'sync_novel_import',
    description: '应用小说到短剧的同步；默认跳过冲突，overwrite_conflicts=true 时覆盖正文并标记 source_stale。',
    inputSchema: obj({
      novel_id: int('小说 ID'),
      import_id: int('导入记录 ID'),
      items: {
        type: 'array',
        description: '逐条动作（可省略，省略时按预览默认应用）',
        items: {
          type: 'object',
          properties: {
            chapter_no: int('章节号'),
            part_no: int('部分号，默认 1'),
            action: str('create / update / overwrite / recreate / skip / orphan'),
          },
          required: ['chapter_no', 'action'],
          additionalProperties: false,
        },
      },
      overwrite_conflicts: bool('是否覆盖冲突项'),
    }, ['novel_id', 'import_id']),
    handler: ({ novel_id, import_id, ...input }) => callApi(
      'POST',
      `/api/v1/novels/${Number(novel_id)}/imports/${Number(import_id)}/sync`,
      { body: input },
    ),
  },
]
