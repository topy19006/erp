import { z } from 'zod'
import { publicCommand, publicQuery, type IpcHandlerDef } from '../registry'
import { createNetworkClient } from '@main/network/client'
import {
  NetworkSetupInput,
  readSetupState,
  saveSetupConfig
} from '@main/network/setup'

/**
 * أوامر محلية للشبكة (حل 26).
 *
 * الأوامر دي بتتنفذ على الجهاز نفسه (مش على السيرفر) في كل الأوضاع — أول تشغيل،
 * جهاز عميل، وجهاز رئيسي — عشان شاشة الإعداد وشريط حالة الاتصال يشتغلوا قبل
 * تسجيل الدخول وقبل وجود قاعدة بيانات. كلها أوامر إعداد جهاز، ومفيش فيها أي
 * وصول لقاعدة البيانات.
 */

const NetworkSetupTestInput = z.object({
  serverUrl: z.string().trim().min(1).max(200),
  token: z.string().trim().min(1).max(200)
})

export function localHandlers(): IpcHandlerDef[] {
  return [
    publicQuery({
      channel: 'network:setup-state',
      handler: ({ ctx }) => readSetupState(ctx.userDataDir ?? '')
    }),
    publicCommand({
      channel: 'network:setup-save',
      input: NetworkSetupInput,
      handler: ({ ctx, input }) => saveSetupConfig(ctx.userDataDir ?? '', input)
    }),
    publicCommand({
      channel: 'network:setup-test',
      input: NetworkSetupTestInput,
      handler: async ({ input }) => {
        const client = createNetworkClient({
          serverUrl: input.serverUrl,
          token: input.token,
          timeoutMs: 8_000
        })
        try {
          const health = await client.health()
          return { ok: true, version: health.version ?? '' }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      }
    }),
    publicQuery({
      channel: 'network:connection-status',
      handler: ({ ctx }) => ctx.networkConnection?.status() ?? null
    }),
    publicQuery({
      channel: 'network:retry',
      handler: async ({ ctx }) => (await ctx.networkConnection?.retryNow()) ?? null
    }),
    publicQuery({
      channel: 'app:relaunch',
      handler: async () => {
        const { app } = await import('electron')
        // في بيئة الاختبار مفيش app حقيقي — بنرجع ok من غير إعادة تشغيل.
        if (typeof app?.relaunch !== 'function') return { ok: false }
        app.relaunch()
        setTimeout(() => app.exit(0), 100)
        return { ok: true }
      }
    })
  ]
}
