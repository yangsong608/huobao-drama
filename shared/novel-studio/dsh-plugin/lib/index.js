import { fileURLToPath } from 'node:url'
import { createRuntime } from './server/runtime.js'

export const name = 'dsh-novel-studio'
export const inject = ['webServer', 'agents', 'agentDefaultModel']

/** Mount the native Node service under the existing DSH origin. */
export function apply(ctx, config = {}) {
  const workshop = fileURLToPath(new URL('../..', import.meta.url))
  const webServer = ctx.get ? ctx.get('webServer') : ctx.webServer
  const mount = () => {
    const runtime = createRuntime({ ctx, workshop, ...config })
    let unregister
    try {
      unregister = webServer.register({
        kind: 'prefix',
        path: '/yinghui',
        handler: runtime.handle,
      })
    } catch (error) {
      void runtime.close()
      throw error
    }
    return async () => {
      unregister()
      await runtime.close()
    }
  }
  if (typeof ctx.effect === 'function')
    ctx.effect(mount, 'novel-studio native Node service')
  else return mount()
}
