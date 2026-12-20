import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { EtaConfigInputSchema } from '@shared/contracts'
import { getEtaConfig, saveEtaConfig } from '@main/modules/eta/config'
import { electronSecretBox, testEtaConnection } from '@main/modules/eta/service'

/**
 * أوامر ربط منظومة الفاتورة الإلكترونية (ETA).
 * كل الأوامر للإدارة فقط: فيها بيانات اعتماد النظام.
 */
export function etaHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'eta:get-config',
      handler: ({ ctx }) => {
        return getEtaConfig(ctx.sqlite)
      }
    }),
    command({
      channel: 'eta:save-config',
      input: EtaConfigInputSchema,
      handler: ({ ctx, session, input }) => {
        return saveEtaConfig(ctx.sqlite, session.userId, input, electronSecretBox())
      }
    }),
    query({
      channel: 'eta:test-connection',
      handler: ({ ctx }) => {
        return testEtaConnection(ctx.sqlite)
      }
    })
  ]
}
