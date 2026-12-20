import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import {
  SilkDeliveryInput,
  SilkDeliveryOrderInput,
  SilkEndStopInput,
  SilkStartStopInput,
  SilkStopsQuery
} from '@shared/silkOpsContracts'
import {
  createSilkDeliveryNote,
  endSilkMachineStop,
  getSilkDeliverySummary,
  getSilkDowntimeSummary,
  listSilkMachineStops,
  startSilkMachineStop
} from '@main/modules/silkscreen/deliveryDowntime'

/** 15 + 26: إذن تسليم السلك سكرين (تسليم جزئي) وسجل توقف الماكينة. */
export function silkOpsHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'silkscreen:delivery-summary',
      input: SilkDeliveryOrderInput,
      handler: ({ ctx, input }) => getSilkDeliverySummary(ctx.sqlite, input.orderId)
    }),
    command({
      channel: 'silkscreen:create-delivery',
      input: SilkDeliveryInput,
      handler: ({ ctx, session, input }) => createSilkDeliveryNote(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'silkscreen:list-stops',
      input: SilkStopsQuery,
      handler: ({ ctx, input }) =>
        listSilkMachineStops(ctx.sqlite, input.fromDate, input.toDate)
    }),
    command({
      channel: 'silkscreen:start-stop',
      input: SilkStartStopInput,
      handler: ({ ctx, session, input }) => startSilkMachineStop(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'silkscreen:end-stop',
      input: SilkEndStopInput,
      handler: ({ ctx, session, input }) => endSilkMachineStop(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'silkscreen:downtime-summary',
      input: SilkStopsQuery,
      handler: ({ ctx, input }) => getSilkDowntimeSummary(ctx.sqlite, input.fromDate, input.toDate)
    })
  ]
}
