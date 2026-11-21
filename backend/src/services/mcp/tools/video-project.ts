/** MCP video-project 域工具：视频换人项目。 */
import type { ToolDef } from '../registry.js'
import { enumStr, int, obj, str } from '../registry.js'
import { callApi, callApiUpload } from '../internal-api.js'

export const videoProjectTools: ToolDef[] = [
  {
    name: 'list_video_projects',
    description: '列出视频换人项目（单脸换脸/角色替换），支持关键字、状态和分页。',
    inputSchema: obj({
      keyword: str('标题关键字（可选）'),
      status: str('状态过滤（可选）'),
      page: int('页码（可选）'),
      page_size: int('每页数量（可选，最大 100）'),
    }),
    handler: args => callApi('GET', '/api/v1/video-projects', { query: args }),
  },
  {
    name: 'get_video_project',
    description: '读取视频换人项目详情（模式、素材、配置、当前运行）。',
    inputSchema: obj({ project_id: int('视频项目 ID') }, ['project_id']),
    handler: ({ project_id }) => callApi('GET', `/api/v1/video-projects/${Number(project_id)}`),
  },
  {
    name: 'create_video_project',
    description: '新建视频换人项目。mode=face 为单脸换脸，mode=character 为整角色替换；config_id 传视频换人服务配置 ID。',
    inputSchema: obj({
      title: str('项目标题'),
      mode: enumStr(['face', 'character'], 'face=单脸换脸，character=角色替换'),
      prompt: str('提示词（可选）'),
      config_id: int('视频换人配置 ID（可选，默认当前启用配置）'),
    }, ['title', 'mode']),
    handler: args => callApi('POST', '/api/v1/video-projects', { body: args }),
  },
  {
    name: 'update_video_project',
    description: '修改视频换人项目标题、提示词或换人配置。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      title: str('新标题（可选）'),
      prompt: str('新提示词（可选）'),
      config_id: int('视频换人配置 ID（可选）'),
    }, ['project_id']),
    handler: ({ project_id, ...patch }) => callApi('PATCH', `/api/v1/video-projects/${Number(project_id)}`, { body: patch }),
  },
  {
    name: 'delete_video_project',
    description: '删除视频换人项目及素材（不可恢复）。',
    inputSchema: obj({ project_id: int('视频项目 ID') }, ['project_id']),
    handler: ({ project_id }) => callApi('DELETE', `/api/v1/video-projects/${Number(project_id)}`),
  },
  {
    name: 'duplicate_video_project',
    description: '复制视频换人项目。',
    inputSchema: obj({ project_id: int('视频项目 ID') }, ['project_id']),
    handler: ({ project_id }) => callApi('POST', `/api/v1/video-projects/${Number(project_id)}/duplicate`, { body: {} }),
  },
  {
    name: 'upload_video_project_asset',
    description: '上传视频换人项目素材：kind=source 上传源视频（≤64MB），kind=face 上传参考人脸（≤20MB）。data_base64 可带 data 前缀。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      kind: enumStr(['source', 'face'], 'source=源视频，face=参考人脸'),
      data_base64: str('文件 base64 内容'),
      filename: str('文件名（可选）'),
    }, ['project_id', 'kind', 'data_base64']),
    handler: async ({ project_id, kind, data_base64, filename }) => {
      if (kind !== 'source' && kind !== 'face') throw new Error('kind 仅支持 source / face')
      const path = kind === 'source'
        ? `/api/v1/video-projects/${Number(project_id)}/source-video`
        : `/api/v1/video-projects/${Number(project_id)}/reference-faces`
      return callApiUpload(path, { field: kind === 'source' ? 'video' : 'image', data_base64, filename })
    },
  },
  {
    name: 'get_video_project_route',
    description: '查看视频换人配置实际会走的链路：单脸引擎/工作流、角色长短工作流与 Relay 预卷。不传 config_id 使用当前启用配置。',
    inputSchema: obj({ config_id: int('视频换人配置 ID（可选）') }),
    handler: ({ config_id }) => callApi('GET', '/api/v1/video-projects/route-preview', {
      query: config_id === undefined ? {} : { config_id },
    }),
  },
  {
    name: 'preflight_video_project',
    description: '预检视频换人项目：源视频、参考人脸、配置、网关工作流/本地 FaceFusion、磁盘。',
    inputSchema: obj({ project_id: int('视频项目 ID') }, ['project_id']),
    handler: ({ project_id }) => callApi('POST', `/api/v1/video-projects/${Number(project_id)}/preflight`, { body: {} }),
  },
  {
    name: 'analyze_video_project',
    description: '启动视频换人媒体分析（镜头/片段/时长），返回运行信息。',
    inputSchema: obj({ project_id: int('视频项目 ID') }, ['project_id']),
    handler: ({ project_id }) => callApi('POST', `/api/v1/video-projects/${Number(project_id)}/analyze`, { body: {} }),
  },
  {
    name: 'get_video_project_shots',
    description: '读取视频换人镜头与片段计划；可指定 run_id 查看历史运行。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      run_id: int('运行 ID（可选）'),
    }, ['project_id']),
    handler: ({ project_id, run_id }) => callApi('GET', `/api/v1/video-projects/${Number(project_id)}/shots`, {
      query: run_id === undefined ? {} : { run_id },
    }),
  },
  {
    name: 'ai_analyze_video_project',
    description: '启动视频换人 AI 分析并生成提示词计划（通常需要视觉模型配置）。',
    inputSchema: obj({ project_id: int('视频项目 ID') }, ['project_id']),
    handler: ({ project_id }) => callApi('POST', `/api/v1/video-projects/${Number(project_id)}/ai-analysis`, { body: {} }),
  },
  {
    name: 'save_video_project_prompt',
    description: '保存视频换人最终提示词/提示词计划。payload 可包含 run_id、global_prompt、negative_prompt、shots 等字段。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      payload: { type: 'object', description: '提示词计划字段（可选 run_id）', additionalProperties: true },
    }, ['project_id', 'payload']),
    handler: ({ project_id, payload }) => callApi('PATCH', `/api/v1/video-projects/${Number(project_id)}/prompt`, { body: payload }),
  },
  {
    name: 'video_project_scene_reference',
    description: '读取或确认视频换人场景参考帧：action=get 列出候选，action=confirm 需传 candidate_path。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      shot_id: int('镜头 ID'),
      action: enumStr(['get', 'confirm'], 'get=读取候选，confirm=确认'),
      candidate_path: str('确认时必填，候选帧路径'),
    }, ['project_id', 'shot_id', 'action']),
    handler: ({ project_id, shot_id, action, candidate_path }) => {
      const path = `/api/v1/video-projects/${Number(project_id)}/shots/${Number(shot_id)}/scene-reference`
      if (action === 'get') return callApi('GET', path)
      const candidate = String(candidate_path || '').trim()
      if (!candidate) throw new Error('confirm 时 candidate_path 必填')
      return callApi('PATCH', path, { body: { candidate_path: candidate } })
    },
  },
  {
    name: 'generate_video_project',
    description: '启动视频换人生成；可选 run_id 重新生成指定运行。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      run_id: int('运行 ID（可选）'),
    }, ['project_id']),
    handler: ({ project_id, run_id }) => callApi('POST', `/api/v1/video-projects/${Number(project_id)}/generate`, {
      body: run_id === undefined ? {} : { run_id },
    }),
  },
  {
    name: 'video_project_runs',
    description: '管理视频换人运行：action=list 列表，get 详情，logs 日志，cancel 取消。',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      action: enumStr(['list', 'get', 'logs', 'cancel'], '运行操作'),
      run_id: int('运行 ID（get/logs/cancel 必填）'),
      after_id: int('日志起始 ID（可选）'),
      limit: int('日志条数（可选，默认 200）'),
    }, ['project_id', 'action']),
    handler: ({ project_id, action, run_id, after_id, limit }) => {
      const base = `/api/v1/video-projects/${Number(project_id)}/runs`
      if (action === 'list') return callApi('GET', base)
      const id = Number(run_id)
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`${action} 需要 run_id`)
      if (action === 'get') return callApi('GET', `${base}/${id}`)
      if (action === 'logs') return callApi('GET', `${base}/${id}/logs`, { query: { after_id, limit } })
      if (action === 'cancel') return callApi('POST', `${base}/${id}/cancel`, { body: {} })
      throw new Error('action 仅支持 list / get / logs / cancel')
    },
  },
  {
    name: 'retry_video_project_chunk',
    description: '重试视频换人的单个失败片段。',
    inputSchema: obj({
      project_id: int('视频项目 ID'),
      chunk_id: int('片段 ID'),
    }, ['project_id', 'chunk_id']),
    handler: ({ project_id, chunk_id }) => callApi('POST', `/api/v1/video-projects/${Number(project_id)}/chunks/${Number(chunk_id)}/retry`, { body: {} }),
  },
]
