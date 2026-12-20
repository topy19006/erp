import type { IpcHandlerDef } from '../registry'
import { command } from '../registry'
import {
  SaveScheduleConfigSchema,
  SaveSchedulePlanSchema,
  ScheduleQuerySchema
} from '@shared/contracts'
import {
  getMachineSchedule,
  saveScheduleConfig,
  saveSchedulePlan
} from '@main/modules/scheduling/gantt'

/** أوامر جدولة الآلات: عرض وتخطيط فقط، ومفيش أي تعديل على تواريخ التسليم. */
export function scheduleHandlers(): IpcHandlerDef[] {
  return [
    command({
      channel: 'schedule:get',
      input: ScheduleQuerySchema,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => getMachineSchedule(ctx.sqlite, { department: input.department })
    }),
    command({
      channel: 'schedule:save-plan',
      input: SaveSchedulePlanSchema,
      handler: ({ ctx, session, input }) =>
        saveSchedulePlan(ctx.sqlite, session.userId, input.entries)
    }),
    command({
      channel: 'schedule:save-config',
      input: SaveScheduleConfigSchema,
      handler: ({ ctx, session, input }) => saveScheduleConfig(ctx.sqlite, session.userId, input)
    })
  ]
}
