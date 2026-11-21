/** MCP pipeline 域工具：流水线链/批处理/分镜优化/声音计划。 */
import type { ToolDef } from '../registry.js'
import { bool, enumStr, int, intArray, obj, str } from '../registry.js'
import { callApi } from '../internal-api.js'

export const pipelineTools: ToolDef[] = [
  {
    name: 'list_pipeline_chains',
    description: '列出链式分镜流水线（全局/项目/集覆盖）。',
    inputSchema: obj({
      scope_type: str('作用域：global / drama / episode（可选）'),
      scope_id: int('作用域 ID（可选）'),
    }),
    handler: ({ scope_type, scope_id }) => callApi('GET', '/api/v1/pipelines/chains', {
      query: { scope_type, scope_id },
    }),
  },
  {
    name: 'get_pipeline_chain',
    description: '读取一条链式分镜流水线的步骤、插件、参数与覆盖。',
    inputSchema: obj({
      key: str('流水线 key'),
      scope_type: str('作用域：global / drama / episode（可选）'),
      scope_id: int('作用域 ID（可选）'),
    }, ['key']),
    handler: ({ key, scope_type, scope_id }) => callApi(
      'GET',
      `/api/v1/pipelines/chains/${encodeURIComponent(String(key))}`,
      { query: { scope_type, scope_id } },
    ),
  },
  {
    name: 'save_pipeline_overrides',
    description: '保存链式流水线覆盖：parameters、step_toggles、knowledge_refs。',
    inputSchema: obj({
      key: str('流水线 key'),
      scope_type: str('作用域：global / drama / episode（可选）'),
      scope_id: int('作用域 ID（可选）'),
      parameters: { type: 'object', description: '参数覆盖', additionalProperties: true },
      step_toggles: { type: 'object', description: '步骤开关', additionalProperties: true },
      knowledge_refs: { type: 'object', description: '步骤知识引用', additionalProperties: true },
    }, ['key']),
    handler: ({ key, scope_type, scope_id, parameters, step_toggles, knowledge_refs }) => callApi(
      'PUT',
      `/api/v1/pipelines/chains/${encodeURIComponent(String(key))}/overrides`,
      { body: { scope_type, scope_id, parameters, step_toggles, knowledge_refs } },
    ),
  },
  {
    name: 'start_pipeline_run',
    description: '启动链式分镜流水线运行；message 为创作要求，可指定模型、配置、chain_key 和参数覆盖。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      drama_id: int('项目 ID'),
      message: str('创作要求/修改说明'),
      model: str('文本模型（可选）'),
      config_id: int('AI 配置 ID（可选）'),
      chain_key: str('流水线 key（可选）'),
      parameters: { type: 'object', description: '运行参数覆盖（可选）', additionalProperties: true },
    }, ['episode_id', 'drama_id', 'message']),
    handler: args => callApi('POST', '/api/v1/pipelines/runs', { body: args }),
  },
  {
    name: 'get_pipeline_run',
    description: '读取链式流水线运行详情；include_trace=true 时同时返回步骤追踪。',
    inputSchema: obj({
      run_id: int('运行 ID'),
      include_trace: bool('是否同时返回 trace（可选）'),
    }, ['run_id']),
    handler: async ({ run_id, include_trace }) => {
      const id = Number(run_id)
      const run = await callApi('GET', `/api/v1/pipelines/runs/${id}`)
      if (!include_trace) return run
      const trace = await callApi('GET', `/api/v1/pipelines/runs/${id}/trace`)
      return { run, trace }
    },
  },
  {
    name: 'get_latest_pipeline_run',
    description: '读取某集最近一次链式流水线运行。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/pipelines/runs/latest/${Number(episode_id)}`),
  },
  {
    name: 'control_pipeline_run',
    description: '控制链式流水线运行：pause、resume、continue、auto_skip（auto_skip 需 attempts）。',
    inputSchema: obj({
      run_id: int('运行 ID'),
      action: enumStr(['pause', 'resume', 'continue', 'auto_skip'], '控制动作'),
      attempts: int('auto_skip 的尝试次数'),
    }, ['run_id', 'action']),
    handler: ({ run_id, action, attempts }) => {
      const id = Number(run_id)
      if (action === 'pause') return callApi('POST', `/api/v1/pipelines/runs/${id}/pause`, { body: {} })
      if (action === 'resume') return callApi('POST', `/api/v1/pipelines/runs/${id}/resume`, { body: {} })
      if (action === 'continue') return callApi('POST', `/api/v1/pipelines/runs/${id}/continue`, { body: {} })
      if (action === 'auto_skip') {
        const n = Number(attempts)
        if (!Number.isSafeInteger(n) || n < 0) throw new Error('auto_skip 需要非负整数 attempts')
        return callApi('POST', `/api/v1/pipelines/runs/${id}/auto-skip`, { body: { attempts: n } })
      }
      throw new Error('action 仅支持 pause / resume / continue / auto_skip')
    },
  },
  {
    name: 'skip_pipeline_shot',
    description: '在链式流水线中跳过指定镜头，可附原因。',
    inputSchema: obj({
      run_id: int('运行 ID'),
      shot_number: int('镜头序号'),
      reason: str('跳过原因（可选）'),
    }, ['run_id', 'shot_number']),
    handler: ({ run_id, shot_number, reason }) => callApi(
      'POST',
      `/api/v1/pipelines/runs/${Number(run_id)}/skip-shot`,
      { body: { shot_number: Number(shot_number), reason } },
    ),
  },
  {
    name: 'rerun_pipeline_sound',
    description: '重跑链式流水线的声音计划阶段。',
    inputSchema: obj({ run_id: int('运行 ID') }, ['run_id']),
    handler: ({ run_id }) => callApi('POST', `/api/v1/pipelines/runs/${Number(run_id)}/rerun-sound`, { body: {} }),
  },
  {
    name: 'start_video_batch',
    description: '启动整集批量视频生成（持久队列，并发 1-5）。items 每项含 storyboard_id 和 request 参数。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      concurrency: int('并发数 1-5'),
      items: {
        type: 'array',
        description: '分镜生成项',
        items: {
          type: 'object',
          properties: {
            storyboard_id: int('分镜 ID'),
            request: { type: 'object', description: '生成参数', additionalProperties: true },
          },
          required: ['storyboard_id'],
          additionalProperties: false,
        },
      },
    }, ['episode_id', 'concurrency', 'items']),
    handler: ({ episode_id, concurrency, items }) => callApi(
      'POST',
      `/api/v1/episodes/${Number(episode_id)}/video-batch`,
      { body: { concurrency: Number(concurrency), items } },
    ),
  },
  {
    name: 'get_video_batch',
    description: '读取某集当前批量视频进度。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/video-batch`),
  },
  {
    name: 'stop_video_batch',
    description: '停止某集批量视频生成（已完成项保留）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('POST', `/api/v1/episodes/${Number(episode_id)}/video-batch/stop`, { body: {} }),
  },
  {
    name: 'recover_task',
    description: '恢复一个可恢复的生成任务。',
    inputSchema: obj({ task_id: int('任务 ID') }, ['task_id']),
    handler: ({ task_id }) => callApi('POST', `/api/v1/tasks/${Number(task_id)}/recover`, { body: {} }),
  },
  {
    name: 'get_task_diagnostics',
    description: '读取任务诊断信息（失败原因、上游状态、建议）。',
    inputSchema: obj({ task_id: int('任务 ID') }, ['task_id']),
    handler: ({ task_id }) => callApi('GET', `/api/v1/tasks/${Number(task_id)}/diagnostics`),
  },
  {
    name: 'delete_task',
    description: '删除生成任务记录（不可恢复）。',
    inputSchema: obj({ task_id: int('任务 ID') }, ['task_id']),
    handler: ({ task_id }) => callApi('DELETE', `/api/v1/tasks/${Number(task_id)}`),
  },
  {
    name: 'get_episode_task_center',
    description: '读取某集任务中心：生成任务、合并、语音、音频、流水线、导出汇总。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/task-center`),
  },
  {
    name: 'clear_episode_tasks',
    description: '清空某集已完成/失败的生成任务（保留进行中与成片）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('DELETE', `/api/v1/episodes/${Number(episode_id)}/generation-tasks`),
  },
  {
    name: 'optimize_storyboard',
    description: '优化单个分镜的视频/图片提示词与生成参数（分镜工作台“优化”按钮）。',
    inputSchema: obj({ storyboard_id: int('分镜 ID') }, ['storyboard_id']),
    handler: ({ storyboard_id }) => callApi('POST', `/api/v1/storyboards/${Number(storyboard_id)}/optimize`, { body: {} }),
  },
  {
    name: 'preflight_storyboard',
    description: '对分镜执行视觉预检（参考图、首帧、上一镜尾帧），可传预检选项。',
    inputSchema: obj({
      storyboard_id: int('分镜 ID'),
      options: { type: 'object', description: '预检选项（可选）', additionalProperties: true },
    }, ['storyboard_id']),
    handler: ({ storyboard_id, options }) => callApi(
      'POST',
      `/api/v1/storyboards/${Number(storyboard_id)}/preflight`,
      { body: options || {} },
    ),
  },
  {
    name: 'acceptance_storyboard',
    description: '对分镜执行验收检查，可传验收选项。',
    inputSchema: obj({
      storyboard_id: int('分镜 ID'),
      options: { type: 'object', description: '验收选项（可选）', additionalProperties: true },
    }, ['storyboard_id']),
    handler: ({ storyboard_id, options }) => callApi(
      'POST',
      `/api/v1/storyboards/${Number(storyboard_id)}/acceptance`,
      { body: options || {} },
    ),
  },
  {
    name: 'recalc_storyboard_timing',
    description: '分镜时间重算：action=preview 预览，action=apply 应用。',
    inputSchema: obj({
      storyboard_id: int('分镜 ID'),
      action: enumStr(['preview', 'apply'], 'preview=预览，apply=应用'),
    }, ['storyboard_id', 'action']),
    handler: ({ storyboard_id, action }) => callApi(
      'POST',
      `/api/v1/storyboards/${Number(storyboard_id)}/recalc-timing/${action === 'apply' ? 'apply' : 'preview'}`,
      { body: {} },
    ),
  },
  {
    name: 'get_storyboard_generation_gate',
    description: '读取分镜生成门禁（是否允许提交视频生成及原因）。',
    inputSchema: obj({ storyboard_id: int('分镜 ID') }, ['storyboard_id']),
    handler: ({ storyboard_id }) => callApi('GET', `/api/v1/storyboards/${Number(storyboard_id)}/generation-gate`),
  },
  {
    name: 'get_sound_plan',
    description: '读取某集声音计划（音效/环境声/BGM 线索与状态）。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/storyboards/sound-plan/${Number(episode_id)}`),
  },
  {
    name: 'generate_sound_plan',
    description: '生成声音计划线索，可指定 cue_ids、覆盖、配置和提示词。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      cue_ids: intArray('要生成的线索 ID 列表'),
      overwrite: bool('是否覆盖已有结果（可选）'),
      config_id: int('音频生成配置 ID（可选）'),
      prompts: { type: 'object', description: '按 cue ID 覆盖提示词（可选）', additionalProperties: true },
      negatives: { type: 'object', description: '按 cue ID 覆盖负面词（可选）', additionalProperties: true },
    }, ['episode_id', 'cue_ids']),
    handler: ({ episode_id, ...body }) => callApi(
      'POST',
      `/api/v1/episodes/${Number(episode_id)}/sound-plan/generate`,
      { body },
    ),
  },
  {
    name: 'get_sound_plan_status',
    description: '读取某集声音计划生成进度。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/episodes/${Number(episode_id)}/sound-plan/status`),
  },
  {
    name: 'cancel_sound_plan',
    description: '取消某集声音计划生成。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('POST', `/api/v1/episodes/${Number(episode_id)}/sound-plan/cancel`, { body: {} }),
  },
  {
    name: 'attach_sound_cue',
    description: '把生成的声音线索挂到某条音频轨（可替换已有素材）。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      cue_id: int('声音线索 ID'),
      track_id: int('目标音轨 ID（可选）'),
      replace_existing: bool('是否替换已有素材（可选）'),
    }, ['episode_id', 'cue_id']),
    handler: ({ episode_id, cue_id, track_id, replace_existing }) => callApi(
      'POST',
      `/api/v1/episodes/${Number(episode_id)}/sound-plan/cues/${Number(cue_id)}/attach`,
      { body: { track_id, replace_existing } },
    ),
  },
]
