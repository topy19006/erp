import panelHtml from '../public/index.html'
import { createApp, runMaintenance } from './app'
import type { Env } from './handlers'

const app = createApp({ panelHtml })

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response> {
    const response = await app.handle(request, env)
    // تنضيف دوري خفيف: مرة كل ~٥٠ طلب، ومش بيأخّر الرد.
    if (ctx && Math.random() < 0.02) {
      ctx.waitUntil(runMaintenance(env, new Date()).catch(() => undefined))
    }
    return response
  }
}
