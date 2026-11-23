import { randomUUID } from 'node:crypto'

function hostService(ctx, name) {
  if (typeof ctx.get === 'function') return ctx.get(name, false)
  return ctx[name]
}

/** Owns short-lived DSH Agents; their transcripts persist in the host session store. */
export function createAgentBridge({ ctx, workshop, db, timeoutMs = 300_000 }) {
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
  function available() {
    const selection = defaultSelection()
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
  }) {
    if (!available())
      throw Object.assign(
        new Error('DSH Agent 服务未就绪，请在 DSH 中启用 Agent 运行服务'),
        { status: 503 },
      )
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
      const agentOptions = defaultSelection()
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
