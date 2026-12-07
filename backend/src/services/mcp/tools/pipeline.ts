/** MCP pipeline 域工具：V3 计划落镜、批处理、分镜优化与声音制作。 */
import type { ToolDef } from '../registry.js'
import { bool, enumStr, int, intArray, obj, str } from '../registry.js'
import { callApi } from '../internal-api.js'

export const pipelineTools: ToolDef[] = [
  {
    name: 'create_storyboard_pipeline_run',
    description: '按已获批的 V3 分镜与声音计划对执行落镜。命令只消费 plan_id 指定的计划版本。',
    inputSchema: obj({
      episode_id: int('剧集 ID'),
      drama_id: int('项目 ID'),
      plan_id: int('已合审 V3 分镜计划 ID'),
      plan_version: int('计划版本（可选，服务端校验必须与计划当前版本一致）'),
      message: str('落镜执行说明（可选）'),
      segment_key: str('只落镜指定场次（可选）'),
    }, ['episode_id', 'drama_id', 'plan_id']),
    handler: args => callApi('POST', '/api/v1/pipelines/runs', { body: args }),
  },
  {
    name: 'get_storyboard_pipeline_run',
    description: '读取 V3 落镜任务；include_trace=true 时同时返回任务追踪。',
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
    name: 'get_latest_storyboard_pipeline_run',
    description: '读取某集最近一次 V3 落镜任务。',
    inputSchema: obj({ episode_id: int('剧集 ID') }, ['episode_id']),
    handler: ({ episode_id }) => callApi('GET', `/api/v1/pipelines/runs/latest/${Number(episode_id)}`),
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
