/** MCP core 域工具：项目/剧集/分镜/资产/风格/存储/生成/上传/任务/合并/自动化/配音。 */
import type { ToolDef } from '../registry.js'
import { bool, int, intArray, obj, str } from '../registry.js'
import { callApi, callApiRaw, callUpload, setAssetImage } from '../internal-api.js'

function retiredStoryboardWrite(message: string): never {
  const error = new Error(message) as Error & { code: string }
  error.code = 'GONE'
  throw error
}

export const coreTools: ToolDef[] = [
  {
    name: 'list_projects',
    description: '列出全部短剧项目（含 id、标题、风格、集数、更新时间）。',
    inputSchema: obj({}),
    handler: () => callApi('GET', '/api/v1/dramas'),
  },
  {
    name: 'get_project',
    description: '读取单个项目详情与统计信息。',
    inputSchema: obj({ drama_id: int('项目 ID') }, ['drama_id']),
    handler: ({ drama_id }) => callApi('GET', `/api/v1/dramas/${Number(drama_id)}`),
  },
  {
    name: 'create_project',
    description: '新建短剧项目。style 传风格预设的 value（见 list_style_presets），默认 3d。background 是项目背景（世界观/时代/地域），会注入到所有资产与视频生成提示词。',
    inputSchema: obj({
      title: str('项目标题'),
      style: str('风格预设 value，如 3d / guofeng / custom-xxx'),
      background: str('项目背景（世界观/时代/地域/主线设定），可选'),
      aspect_ratio: str('画面比例，如 16:9 或 9:16'),
    }, ['title']),
    handler: args => callApi('POST', '/api/v1/dramas', { body: args }),
  },
  {
    name: 'list_episodes',
    description: '列出某个项目下的剧集。',
    inputSchema: obj({ drama_id: int('项目 ID') }, ['drama_id']),
    handler: ({ drama_id }) => callApi('GET', '/api/v1/episodes', { query: { drama_id } }),
  },
  {
    name: 'get_episode',
    description: '读取单集详情（含剧本内容、锁定模型、分辨率等）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}`),
  },
  {
    name: 'create_episode',
    description: [
      '在某项目下新建一集并返回 id。content 传该集原始内容（小说章节/剧本文本），供全自动流程改写使用。',
      '短剧生成完整链路：list_projects → create_project → create_episode → start_episode_automation → get_episode_automation 轮询到 done → merge_episode 合片。',
    ].join('\n'),
    inputSchema: obj({
      drama_id: int('项目 ID'),
      title: str('集标题（可选，默认「第N集」）'),
      content: str('该集原始内容：小说章节/剧本正文（可选）'),
      resolution: str('视频分辨率 480p / 720p / 1080p（可选，默认 720p）'),
      auto_pipeline: bool('建集后是否自动进入全自动流程（可选）'),
      auto_dub: bool('视频阶段结束后是否自动跑配音（可选）'),
    }, ['drama_id']),
    handler: args => callApi('POST', '/api/v1/episodes', { body: args }),
  },
  {
    name: 'update_episode',
    description: [
      '修改剧集字段：标题、原始内容（content，改完重跑 start_episode_automation 可增量补齐缺失阶段）、剧本（script_content）、状态、',
      '分辨率 480p/720p/1080p、原声模式 video_audio_mode（auto/native/ambient/silent）、BGM 地址、视频模式等。只传需要修改的字段。',
    ].join('\n'),
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      title: str('新标题（可选）'),
      content: str('新原始内容（可选）'),
      script_content: str('新剧本内容（可选）'),
      status: str('状态（可选）'),
      resolution: str('480p / 720p / 1080p（可选）'),
      video_audio_mode: str('auto / native / ambient / silent（可选）'),
      bgm_url: str('BGM 文件路径（可选）'),
      auto_dub: bool('视频后是否自动配音（可选）'),
    }, ['episode_id']),
    handler: ({ episode_id, ...rest }) => callApi('PUT', `/api/v1/episodes/${Number(episode_id)}`, { body: rest }),
  },
  {
    name: 'list_storyboards',
    description: '列出某集的全部分镜（含提示词、首帧图、视频地址、状态）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/storyboards`),
  },
  {
    name: 'create_storyboard',
    description: '已退役：分镜只能由分镜导演从已获批计划对和稳定计划镜号创建，MCP 通用建镜不能形成无计划血缘的第二条生产链。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      storyboard_number: int('镜头序号（可选，默认 1）'),
      title: str('镜头标题（可选）'),
      description: str('镜头内容描述（可选）'),
      scene_id: int('绑定场景 ID（可选）'),
      character_ids: intArray('绑定角色 ID 列表（可选）'),
      prop_ids: intArray('绑定道具 ID 列表（可选）'),
      duration: int('时长秒数（可选，默认 10）'),
      transition: str('转场方式（可选）'),
    }, ['episode_id']),
    handler: () => {
      retiredStoryboardWrite('create_storyboard 已退役；请先形成获批计划对，再由分镜导演执行正式落镜命令')
    },
  },
  {
    name: 'update_storyboard',
    description: '已退役：MCP 通用分镜修订不能验证当前计划版本和岗位权限；请使用分镜导演的正式计划命令。',
    inputSchema: obj({
      storyboard_id: int('分镜 ID'),
      title: str('镜头标题（可选）'),
      description: str('镜头描述（可选）'),
      image_prompt: str('首帧图片提示词（可选）'),
      shot_type: str('景别（可选）'),
      angle: str('角度（可选）'),
      movement: str('运镜（可选）'),
      duration: int('时长秒数（可选）'),
      scene_id: int('绑定场景 ID（可选）'),
      location: str('地点（可选）'),
      time: str('时间（可选）'),
      atmosphere: str('氛围（可选）'),
      result: str('画面结果描述（可选）'),
      sound_effect: str('音效提示词（可选）'),
      bgm_prompt: str('配乐提示词（可选）'),
      transition: str('转场方式（可选）'),
      continuity: str('连贯性说明（可选）'),
      character_ids: intArray('重新绑定角色 ID 列表（可选，传空数组清空）'),
      prop_ids: intArray('重新绑定道具 ID 列表（可选，传空数组清空）'),
    }, ['storyboard_id']),
    handler: () => {
      retiredStoryboardWrite('update_storyboard 已退役；请使用分镜导演的正式计划命令')
    },
  },
  {
    name: 'delete_storyboard',
    description: '已退役：计划镜映射和历史记录由领域命令维护，MCP 通用删除不能直接清除生产谱系。',
    inputSchema: obj({ storyboard_id: int('分镜 ID') }, ['storyboard_id']),
    handler: () => {
      retiredStoryboardWrite('delete_storyboard 已退役；请使用分镜导演的正式计划命令')
    },
  },
  {
    name: 'list_characters',
    description: '列出某集涉及的角色资产。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/characters`),
  },
  {
    name: 'list_scenes',
    description: '列出某集涉及的场景资产。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/scenes`),
  },
  {
    name: 'list_props',
    description: '列出某集涉及的道具资产。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/props`),
  },
  {
    name: 'generate_image',
    description: '提交图片生成任务。prompt 必填；绑定 storyboard_id 时结果会回写该分镜首帧。返回任务 id。',
    inputSchema: obj({
      prompt: str('完整提示词'),
      storyboard_id: int('分镜 ID（可选）'),
      drama_id: int('项目 ID（可选）'),
      model: str('图片模型名（可选）'),
      config_id: int('AI 服务配置 ID（可选）'),
      size: str('分辨率，如 1920x1080（可选）'),
    }, ['prompt']),
    handler: args => callApi('POST', '/api/v1/tasks', { body: { ...args, type: 'image' } }),
  },
  {
    name: 'generate_video',
    description: '提交视频生成任务。必须传 storyboard_id、当前 prompt_revision 和 prompt_hash；服务端只读取已审定提示，不接受请求体提示词。',
    inputSchema: obj({
      storyboard_id: int('分镜 ID'),
      drama_id: int('项目 ID（可选）'),
      prompt_revision: int('当前已审定视频提示修订号'),
      prompt_hash: str('当前已审定视频提示哈希'),
      model: str('视频模型名（可选）'),
      config_id: int('AI 服务配置 ID（可选）'),
      duration: ({ type: 'integer', description: '时长秒数（可选）' } as Record<string, unknown>),
      force_new: bool('失败任务是否强制新建（会再次计费）'),
    }, ['storyboard_id', 'prompt_revision', 'prompt_hash']),
    handler: args => {
      if ('prompt' in args || 'promptRevision' in args || 'promptHash' in args) {
        throw new Error('分镜视频生成不接受请求体提示词或别名版本字段；请提交 prompt_revision + prompt_hash')
      }
      return callApi('POST', '/api/v1/tasks', { body: { ...args, type: 'video' } })
    },
  },
  {
    name: 'list_tasks',
    description: '按条件列出生成任务（可按 type / drama_id / storyboard_id 过滤）。',
    inputSchema: obj({
      type: str('image 或 video'),
      drama_id: int('项目 ID'),
      storyboard_id: int('分镜 ID'),
    }),
    handler: args => callApi('GET', '/api/v1/tasks', { query: args }),
  },
  {
    name: 'get_task',
    description: '读取单个任务的状态、阶段与产物路径。',
    inputSchema: obj({ task_id: int('任务 ID') }, ['task_id']),
    handler: ({ task_id }) => callApi('GET', `/api/v1/tasks/${Number(task_id)}`),
  },
  {
    name: 'merge_episode',
    description: '把某集已生成的分镜视频拼接成片（不传 storyboard_ids 则按顺序拼全部）。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      storyboard_ids: { type: 'array', items: { type: 'integer' }, description: '指定分镜顺序（可选）' },
    }, ['episode_id']),
    handler: ({ episode_id, storyboard_ids }) => callApi('POST', `/api/v1/merge/episodes/${Number(episode_id)}/merge`, {
      body: storyboard_ids ? { storyboard_ids } : {},
    }),
  },
  {
    name: 'get_merge_status',
    description: '查询某集最近一次合并任务的状态与成片地址。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/merge/episodes/${Number(episode_id)}/merge`),
  },
  {
    name: 'list_style_presets',
    description: '列出风格预设（含 value、名称、提示词）。新建项目时 style 字段取其中的 value。',
    inputSchema: obj({ include_disabled: bool('是否包含已停用的预设') }),
    handler: ({ include_disabled }) => callApi('GET', '/api/v1/style-presets', { query: include_disabled ? { all: 1 } : {} }),
  },
  {
    name: 'analyze_style_from_images',
    description: '用视觉模型分析参考图片并生成新的风格预设（会写入风格库）。images 传 static/ 开头的相对路径。',
    inputSchema: obj({
      images: { type: 'array', items: { type: 'string' }, description: '参考图路径数组，1-4 张' },
      language: str('输出语言 zh/en/ja/ko，默认 zh'),
      config_id: int('视觉模型配置 ID（可选）'),
    }, ['images']),
    handler: args => callApi('POST', '/api/v1/style-presets/analyze', { body: args }),
  },
  {
    name: 'get_project_storage',
    description: '查看项目存储目录、各子目录占用与进行中任务数。',
    inputSchema: obj({ drama_id: int('项目 ID') }, ['drama_id']),
    handler: ({ drama_id }) => callApi('GET', `/api/v1/dramas/${Number(drama_id)}/storage`),
  },
  {
    name: 'upload_image',
    description: '把图片以 base64 上传到素材目录，返回 { url, path }。带 drama_id 时落到该项目的 uploads 子目录；只上传不绑定资产，要直接设为角色/场景/道具备图请用 set_asset_image。单文件上限 25MB。',
    inputSchema: obj({
      data_base64: str('图片内容 base64，可带 data:image/png;base64, 前缀'),
      filename: str('文件名（含扩展名，如 ref.png），缺省用 mcp-<时间>.png'),
      drama_id: int('项目 ID（可选，带则落项目目录）'),
    }, ['data_base64']),
    handler: args => callUpload('image', args),
  },
  {
    name: 'upload_video',
    description: '把视频以 base64 上传（.mp4/.mov/.webm/.m4v），返回 { url, path }。上限 25MB；更大的文件请在界面里上传。',
    inputSchema: obj({
      data_base64: str('视频内容 base64'),
      filename: str('文件名（含扩展名，如 ref.mp4）'),
      drama_id: int('项目 ID（可选）'),
    }, ['data_base64']),
    handler: args => callUpload('video', args),
  },
  {
    name: 'upload_audio',
    description: '把音频以 base64 上传（.mp3/.wav/.m4a/.aac），返回 { url, path, name }。上限 20MB，可用于角色音色或视频参考音频。',
    inputSchema: obj({
      data_base64: str('音频内容 base64'),
      filename: str('文件名（含扩展名，如 voice.mp3）'),
      drama_id: int('项目 ID（可选）'),
    }, ['data_base64']),
    handler: args => callUpload('audio', args),
  },
  {
    name: 'set_asset_image',
    description: '一步到位：把图片设为角色/场景/道具的成图。传 data_base64 会先上传到该项目 uploads 目录再回写资产；也可传已上传的 path 直接绑定。单文件上限 25MB。',
    inputSchema: obj({
      asset_type: str('资产类型：character / scene / prop'),
      asset_id: int('资产 ID'),
      data_base64: str('图片内容 base64（与 path 二选一），可带 data:image/png;base64, 前缀'),
      path: str('已上传的图片路径或 URL（与 data_base64 二选一），如 static/projects/1/uploads/x.png'),
      filename: str('文件名（仅 data_base64 时生效，缺省 mcp-<时间>.png）'),
      also_reference: bool('是否同时把这张图记为资产参考图（默认 false）'),
    }, ['asset_type', 'asset_id']),
    handler: args => setAssetImage(args),
  },
  {
    name: 'start_episode_automation',
    description: '启动某集的全自动流程：AI 改写 → 资产提取 → 声音设定 → 资产生图 → 分镜计划 → 声音计划 → 计划合审 → 获批计划落镜 → 视频提示词 → 视频生成 → 配音。返回当前状态；已在运行则 already_running=true。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('POST', `/api/v1/episodes/${Number(episode_id)}/automation`, { body: {} }),
  },
  {
    name: 'get_episode_automation',
    description: '查询某集全自动流程的状态、当前阶段、进度（0-100）、阶段内说明与错误信息。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/automation`),
  },
  {
    name: 'stop_episode_automation',
    description: '停止某集的全自动流程（已完成的内容保留，可再次 start 继续）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('POST', `/api/v1/episodes/${Number(episode_id)}/automation/stop`, { body: {} }),
  },
  {
    name: 'list_pipeline_rules',
    description: '列出流水线任务规则（AI 改写 / 资产提取 / 分镜拆分 / 视频提示词），含默认值与是否已自定义。',
    inputSchema: obj({}),
    handler: () => callApi('GET', '/api/v1/pipeline-rules'),
  },
  {
    name: 'update_pipeline_rule',
    description: '修改一条流水线任务规则（key 见 list_pipeline_rules）。传空字符串恢复默认。占位符如 {{videoModel}} 会在执行时替换。',
    inputSchema: obj({
      key: str('规则 key，如 rewrite / extract.characters / storyboards / video_prompts'),
      rule: str('规则全文；传空字符串表示恢复默认'),
    }, ['key', 'rule']),
    handler: ({ key, rule }) => callApi('PUT', `/api/v1/pipeline-rules/${encodeURIComponent(String(key))}`, { body: { rule } }),
  },
  {
    name: 'list_voice_profiles',
    description: '列出项目内所有角色音色与旁白音色：激活项、状态、声音提示词与试听地址。',
    inputSchema: obj({ drama_id: int('项目 ID') }, ['drama_id']),
    handler: ({ drama_id }) => callApi('GET', `/api/v1/voices?drama_id=${Number(drama_id)}`),
  },
  {
    name: 'generate_voice_profiles',
    description: '为一集里的角色批量生成声音提示词（中文 voice_prompt + 英文 design_instruct + 试听文本）。不传 character_ids 时处理本集全部角色。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      character_ids: { type: 'array', items: { type: 'number' }, description: '指定角色 ID（可选）' },
      force: bool('已有激活音色时是否覆盖（默认 false）'),
    }, ['episode_id']),
    handler: async ({ episode_id, character_ids, force }) => {
      const episodeId = Number(episode_id)
      let ids = Array.isArray(character_ids) ? character_ids.map(Number) : []
      if (!ids.length) {
        const characters = await callApi('GET', `/api/v1/episodes/${episodeId}/characters`)
        const list = Array.isArray(characters) ? characters : (characters?.items || [])
        ids = list.map((c: any) => Number(c.id)).filter(Boolean)
      }
      const results = []
      for (const id of ids) {
        try {
          results.push(await callApi('POST', `/api/v1/characters/${id}/voice-profile`, { body: { force: Boolean(force), episode_id: episodeId } }))
        } catch (error: any) {
          results.push({ character_id: id, error: String(error?.message || error) })
        }
      }
      return { total: ids.length, results }
    },
  },
  {
    name: 'synthesize_voice_sample',
    description: '生成一条试听音频。角色传 character_id；旁白传 scope="narrator" + drama_id，且不传 character_id。',
    inputSchema: obj({
      character_id: int('角色 ID（言白时省略）'),
      scope: str('character / narrator'),
      drama_id: int('项目 ID（旁白时必填）'),
      text: str('试听文本（可选，缺省用该角色第一句台词）'),
      seed: int('随机种子（可选）'),
    }),
    handler: async ({ character_id, scope, drama_id, text, seed }) => {
      if (scope === 'narrator' || !character_id) {
        if (!drama_id) throw new Error('旁白试听需要 drama_id')
        return callApi('POST', '/api/v1/voices/narrator/sample', { body: { drama_id: Number(drama_id), text } })
      }
      return callApi('POST', `/api/v1/characters/${Number(character_id)}/voice-sample`, {
        body: { text, seed: seed ? Number(seed) : undefined },
      })
    },
  },
  {
    name: 'clone_voice',
    description: '用本地参考音频克隆角色音色（3–20 秒，≤20MB）。会记录授权确认时间；建议先试听再激活。',
    inputSchema: obj({
      character_id: int('角色 ID'),
      file_path: str('本地音频绝对路径（mp3/wav/m4a/aac）'),
      ref_text: str('参考音频的文字内容（可选）'),
      x_vector_only: bool('只取音色向量、不依赖文本（可选）'),
    }, ['character_id', 'file_path']),
    handler: async ({ character_id, file_path, ref_text, x_vector_only }) => {
      const fs = await import('node:fs/promises')
      const path = await import('node:path')
      const abs = path.resolve(String(file_path))
      const buffer = await fs.readFile(abs)
      const form = new FormData()
      form.append('file', new Blob([new Uint8Array(buffer)]), path.basename(abs))
      form.append('consent_confirmed', '1')
      if (ref_text) form.append('ref_text', String(ref_text))
      if (x_vector_only) form.append('x_vector_only', 'true')
      return callApiRaw('POST', `/api/v1/characters/${Number(character_id)}/voice-clone`, form)
    },
  },
  {
    name: 'list_storyboard_lines',
    description: '列出某集台词（含说话人、时间轴、音频地址、超长与待复核标记）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/lines`),
  },
  {
    name: 'update_storyboard_line',
    description: '人工修订一句台词：改文本、说话人或绑定角色。改文本会清空该句音频并置为待合成。',
    inputSchema: obj({
      line_id: int('台词 ID'),
      text: str('新文本'),
      speaker_type: str('dialogue / narration / inner'),
      character_id: int('绑定角色 ID（0 表示清空）'),
      locked: bool('锁定后重抽不覆盖'),
    }, ['line_id']),
    handler: ({ line_id, text, speaker_type, character_id, locked }) => callApi('PUT', `/api/v1/lines/${Number(line_id)}`, {
      body: {
        ...(text !== undefined ? { text } : {}),
        ...(speaker_type !== undefined ? { speaker_type } : {}),
        ...(character_id !== undefined ? { character_id: Number(character_id) || null } : {}),
        ...(locked !== undefined ? { locked: Boolean(locked) } : {}),
      },
    }),
  },
  {
    name: 'start_episode_dubbing',
    description: '为整集生成逐句录音候选，不自动采用，也不启动字幕、混音或导出。返回 job_id，之后用 get_episode_dubbing 轮询；候选齐备后调用 adopt_episode_dubbing。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      filter: str('pending / failed / audio_stale / all（默认 pending）'),
      line_ids: intArray('仅生成指定台词 ID（可选）'),
      concurrency: int('并发生成数（可选）'),
    }, ['episode_id']),
    handler: ({ episode_id, filter, line_ids, concurrency }) => callApi('POST', `/api/v1/episodes/${Number(episode_id)}/takes/batch`, {
      body: {
        ...(filter ? { filter } : {}),
        ...(line_ids ? { line_ids } : {}),
        ...(concurrency !== undefined ? { concurrency: Number(concurrency) } : {}),
      },
    }),
  },
  {
    name: 'get_episode_dubbing',
    description: '查询整集录音候选与已采用进度；传 batch_job_id 时查询该候选生成任务。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      batch_job_id: str('候选生成任务 ID（可选）'),
    }, ['episode_id']),
    handler: ({ episode_id, batch_job_id }) => callApi(
      'GET',
      batch_job_id
        ? `/api/v1/episodes/${Number(episode_id)}/takes/batch/${encodeURIComponent(String(batch_job_id))}`
        : `/api/v1/episodes/${Number(episode_id)}/takes/status`,
    ),
  },
  {
    name: 'adopt_episode_dubbing',
    description: '将整集当前已就绪且文本、音色指纹匹配的录音候选显式采用。只采用已有候选，不调用 TTS，不触发字幕、混音或导出。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('POST', `/api/v1/episodes/${Number(episode_id)}/takes/adopt-ready`),
  },
  {
    name: 'generate_grid_sheet',
    description: '一次生成 rows×cols 宫格素材（角色/场景/道具），再按坐标切分，用于保持同风格一致性。',
    inputSchema: obj({
      drama_id: int('项目 ID'),
      kind: str('character / scene / prop'),
      rows: int('行数 1–5'),
      cols: int('列数 1–5'),
      prompt: str('补充提示词（可选）'),
      targets: { type: 'array', items: { type: 'string' }, description: '每格主体名称（可选）' },
      episode_id: int('关联集（可选）'),
    }, ['drama_id', 'kind']),
    handler: ({ drama_id, kind, rows, cols, prompt, targets, episode_id }) => callApi('POST', '/api/v1/grid', {
      body: { drama_id: Number(drama_id), kind, rows: Number(rows || 2), cols: Number(cols || 2), prompt, targets, episode_id },
    }),
  },
  {
    name: 'parse_script',
    description: '解析整本剧本（纯文本）：切分章节并给出拆集预览，不创建剧集。确认预览后可用 api_request 调用 /api/v1/dramas/{id}/script/commit 建集。',
    inputSchema: obj({
      drama_id: int('项目 ID'),
      text: str('剧本全文（与 filename 二选一）'),
      filename: str('文件名（可选，用于识别格式）'),
    }, ['drama_id']),
    handler: ({ drama_id, text, filename }) => callApi('POST', `/api/v1/dramas/${Number(drama_id)}/script/parse`, {
      body: { text, filename },
    }),
  },
]
