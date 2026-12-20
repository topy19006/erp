import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import { ProfitabilityQueryInput } from '@shared/profitabilityContracts'
import { getProfitabilityReport } from '@main/modules/reports/profitability'

/** تاريخ اليوم بالتوقيت المحلي للجهاز (مش UTC). */
function localToday(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

/** حل 28: ربحية العميل والمنتج + لوحة المؤشرات. */
export function profitabilityHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'profitability:report',
      input: ProfitabilityQueryInput,
      handler: ({ ctx, input }) => getProfitabilityReport(ctx.sqlite, input, localToday())
    })
  ]
}
