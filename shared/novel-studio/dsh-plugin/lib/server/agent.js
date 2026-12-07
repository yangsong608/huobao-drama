import { randomUUID } from 'node:crypto'

function hostService(ctx, name) {
  if (typeof ctx.get === 'function') return ctx.get(name, false)
  return ctx[name]
}

/** Owns short-lived DSH Agents; their transcripts persist in the host session store. */
export function createAgentBridge({ ctx, workshop, db, timeoutMs = 300_000, catalogTimeoutMs = 5000 }) {
  const owned = new Map(),
    active = new Set(),
    busy = new Set()
  let closed = false
  db?.exec(`CREATE TABLE IF NOT EXISTS novel_agent_sessions (
    session_id TEXT PRIMARY KEY, role TEXT NOT NULL, scope TEXT NOT NULL,
    title TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`)
  const registry = () => hostService(ctx, 'agents')
  const defaultSelection = () =>
    hostService(ctx, 'agentDefaultModel')?.currentSelection?.()
  const invalid = (message) => Object.assign(new Error(message), { status: 422 })
  function cleanSelection(selection) {
    if (!selection || typeof selection !== 'object' || Array.isArray(selection) ||
      Object.keys(selection).some(key => !['provider', 'model', 'reasoningEffort'].includes(key)) ||
      !['provider', 'model'].every(key => typeof selection[key] === 'string' && selection[key].trim()) ||
      (selection.reasoningEffort !== undefined && (typeof selection.reasoningEffort !== 'string' || !selection.reasoningEffort.trim())))
      throw invalid('DSH 模型选型无效，必须指定目录中的 provider 和 model')
    return { provider: selection.provider, model: selection.model, ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }) }
  }
  async function catalogDeadline(operation) {
    let timer
    try {
      return await Promise.race([
        Promise.resolve().then(operation),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('DSH 模型目录加载超时')), catalogTimeoutMs) }),
      ])
    } finally { clearTimeout(timer) }
  }
  async function models(onlyProvider) {
    const llm = hostService(ctx, 'llm')
    if (!llm?.listProviders || !llm?.listModels)
      throw Object.assign(new Error('DSH 模型目录服务未就绪'), { status: 503 })
    let providers
    try { providers = await catalogDeadline(() => llm.listProviders()) }
    catch { throw Object.assign(new Error('DSH 模型目录加载失败'), { status: 503 }) }
    if (onlyProvider) providers = providers.filter(provider => provider.id === onlyProvider)
    const entries = [], errors = []
    const loaded = await Promise.allSettled(providers.map(provider => catalogDeadline(() => llm.listModels(provider.id))))
    for (const [index, result] of loaded.entries()) {
      const provider = providers[index]
      if (result.status === 'rejected') errors.push({ provider: provider.id, message: '此供应商模型目录加载失败' })
      else for (const model of result.value)
        entries.push({ provider: provider.id, id: model.id, name: model.name || model.id, ...(provider.name ? { provider_name: provider.name } : {}) })
    }
    const current = defaultSelection()
    return { models: entries, default_selection: current ? cleanSelection(current) : null, ...(errors.length ? { errors } : {}) }
  }
  async function validateSelection(selection) {
    const clean = cleanSelection(selection)
    const catalog = await models(clean.provider)
    if (!catalog.models.some(item => item.provider === clean.provider && item.id === clean.model)) {
      if (catalog.errors?.some(item => item.provider === clean.provider))
        throw Object.assign(new Error('所选 DSH 供应商模型目录加载失败，请稍后重试'), { status: 503 })
      throw invalid('所选 DSH 模型不在当前可用目录中，请重新选择模型')
    }
    return clean
  }
  function available(selection = null) {
    selection = selection ?? defaultSelection()
    return (
      !closed &&
      typeof registry()?.create === 'function' &&
      !!selection?.provider &&
      !!selection?.model
    )
  }
  function remember(id, role, scope, title) {
    owned.set(id, { role, scope })
    db?.prepare(
      'INSERT INTO novel_agent_sessions(session_id,role,scope,title) VALUES(?,?,?,?)',
    ).run(id, role, scope, title)
  }
  function assertOwned(id, role, scope) {
    const entry =
      owned.get(id) ??
      db
        ?.prepare(
          'SELECT role,scope FROM novel_agent_sessions WHERE session_id=?',
        )
        .get(id)
    if (!entry || entry.role !== role || entry.scope !== scope) {
      throw Object.assign(new Error('不能使用其他角色或作品的 DSH 会话'), {
        status: 403,
      })
    }
  }
  async function run({
    role = 'author',
    scope = '',
    prompt,
    system = '',
    sessionId,
    title = '',
    signal,
    json = false,
    selection = null,
  }) {
    if (!available(selection))
      throw Object.assign(
        new Error('DSH Agent 服务未就绪，请在 DSH 中启用 Agent 运行服务'),
        { status: 503 },
      )
    const selected = await validateSelection(selection ?? defaultSelection())
    if (closed) throw Object.assign(new Error('小说工坊插件已卸载'), { status: 503 })
    if (signal?.aborted) throw signal.reason ?? new Error('调用已取消')
    scope = String(scope)
    if (sessionId) assertOwned(sessionId, role, scope)
    const id = sessionId || randomUUID()
    if (busy.has(id))
      throw Object.assign(new Error('该 DSH 会话正在生成，请稍后重试'), {
        status: 409,
      })
    busy.add(id)
    const controller = new AbortController()
    const operation = { controller, done: null }
    active.add(operation)
    let handle, failure, timer
    const cancel = () =>
      controller.abort(signal?.reason ?? new Error('调用已取消'))
    signal?.addEventListener('abort', cancel, { once: true })
    const abort = () => handle?.agent.cancel({ kind: 'user' })
    controller.signal.addEventListener('abort', abort, { once: true })
    operation.done = (async () => {
      const setup = (agentCtx, agent) => {
        const tools = hostService(agentCtx, 'tools')
        if (!tools?.restrict) throw new Error('DSH 缺少 Agent 工具权限服务')
        tools.restrict({ allow: [] })
        if (system) {
          const prompts = hostService(agentCtx, 'systemPrompt')
          if (!prompts?.section) throw new Error('DSH 缺少 Agent 系统提示服务')
          prompts.section({
            name: 'novel-studio:role',
            order: prompts.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
            text: system,
          })
        }
        agentCtx.on('agent/error', (event) => {
          if (event.agent.id === id) failure = event.error
        })
        // A failed request ends this budgeted turn; callers explicitly reserve retries.
        agentCtx.on('agent/request-error', async () => undefined)
      }
      const agents = registry()
      const agentOptions = selected
      handle = sessionId
        ? await agents.resume({
            resumeSessionId: id,
            agentOptions,
            signal: controller.signal,
            setup,
          })
        : await agents.create({
            sessionId: id,
            agentOptions,
            meta: { cwd: workshop },
            signal: controller.signal,
            setup,
          })
      if (!sessionId) remember(id, role, scope, title || `小说工坊 · ${role}`)
      const agent = handle.agent
      // Resume preserves the recorded route; explicitly select before queuing work.
      if (sessionId) {
        if (!agent.model?.select) throw new Error('DSH 缺少会话模型选型服务')
        agent.model.select(selected)
      }
      const before = agent.session.deriveMessages().length
      timer = setTimeout(
        () => controller.abort(new Error('DSH Agent 生成超时')),
        timeoutMs,
      )
      if (controller.signal.aborted) throw controller.signal.reason
      agent.followup(
        Object.freeze({
          id: randomUUID(),
          role: 'user',
          content: [
            {
              type: 'text',
              text: `${title ? `【${title}】\n` : ''}${prompt}${json ? '\n请仅返回有效 JSON，不要代码围栏。' : ''}`,
            },
          ],
          source: { kind: 'user' },
        }),
      )
      await agent.whenIdle()
      if (controller.signal.aborted) throw controller.signal.reason
      if (failure)
        throw failure instanceof Error ? failure : new Error(String(failure))
      const messages = agent.session.deriveMessages().slice(before)
      const last = messages.findLast((message) => message.role === 'assistant')
      const text = last?.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
      if (!text?.trim())
        throw new Error('DSH Agent 未返回正文，请查看宿主会话记录')
      return { text, sessionId: id }
    })()
    try {
      return await operation.done
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      controller.signal.removeEventListener('abort', abort)
      try {
        await handle?.dispose()
      } finally {
        active.delete(operation)
        busy.delete(id)
      }
    }
  }
  return {
    run,
    models,
    validateSelection,
    available,
    status: () => ({
      available: available(),
      runtime: 'dsh-agent',
      active: active.size,
    }),
    async dispose() {
      closed = true
      for (const item of active)
        item.controller.abort(new Error('小说工坊插件已卸载'))
      await Promise.allSettled([...active].map((item) => item.done))
    },
  }
}
