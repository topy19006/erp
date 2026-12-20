import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { z } from 'zod'
import { COST_PERIODS, WORK_CENTER_DEPARTMENTS } from '@shared/workCenterRate'
import { listWorkCenterRateHistory, listWorkCenters, saveWorkCenter } from '@main/modules/workCenters/service'

/** مخطط حفظ مركز عمل: كل التكاليف بالجنيه، والساعات لازم تكون موجبة. */
const SaveWorkCenterSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1).max(120),
  department: z.enum(WORK_CENTER_DEPARTMENTS),
  monthlyDirectLaborEgp: z.number().finite().min(0),
  monthlyDepreciationEgp: z.number().finite().min(0),
  monthlyMaintenanceEgp: z.number().finite().min(0),
  monthlyConsumablesEgp: z.number().finite().min(0),
  monthlySpaceEgp: z.number().finite().min(0),
  billableHoursPerMonth: z.number().int().positive().max(7440),
  costPeriod: z.enum(COST_PERIODS).optional(),
  notes: z.string().max(500).optional(),
  isActive: z.boolean().optional()
})

const RateHistoryInput = z.object({ workCenterId: z.number().int().positive() })

/** أوامر مراكز العمل. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function workCenterHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'work-centers:list',
      handler: ({ ctx }) => listWorkCenters(ctx.sqlite)
    }),
    command({
      channel: 'work-centers:save',
      input: SaveWorkCenterSchema,
      handler: ({ ctx, session, input }) => saveWorkCenter(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'work-centers:rate-history',
      input: RateHistoryInput,
      handler: ({ ctx, input }) => listWorkCenterRateHistory(ctx.sqlite, input.workCenterId)
    })
  ]
}
