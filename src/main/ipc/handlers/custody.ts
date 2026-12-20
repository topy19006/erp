import type { IpcHandlerDef } from '../registry'
import { command, readCommand } from '../registry'
import { z } from 'zod'
import { STOCK_LOCATION_CODES } from '@shared/constants'
import {
  getCustodyOverview,
  issueCustodyToOrder,
  recordCustodyReceipt,
  returnCustody
} from '@main/modules/customers/custody'

/** مخطط كشف العهدة */
const CustodyOverviewInput = z.object({ partyId: z.number().int().positive() })

/** مخطط استلام عهدة جديدة */
const CustodyReceiptInput = z.object({
  partyId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  locationCode: z.enum(STOCK_LOCATION_CODES).default('MAIN'),
  qty: z.number().positive(),
  description: z.string().trim().min(3).max(250),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  deliveryNoteNo: z.string().max(80).default(''),
  rollNo: z.string().max(60).optional(),
  colorLot: z.string().max(80).default(''),
  weightKg: z.number().min(0).nullable().optional()
})

/** مخطط صرف عهدة على أمر تشغيل */
const CustodyIssueInput = z.object({
  partyId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  productionOrderId: z.number().int().positive(),
  locationCode: z.enum(STOCK_LOCATION_CODES).default('MAIN'),
  qty: z.number().positive(),
  description: z.string().max(250).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
})

/** مخطط إرجاع باقي العهدة */
const CustodyReturnInput = z.object({
  partyId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  locationCode: z.enum(STOCK_LOCATION_CODES).default('MAIN'),
  qty: z.number().positive(),
  reason: z.string().max(250).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
})

export function custodyHandlers(): IpcHandlerDef[] {
  return [
    readCommand({
      channel: 'customers:custody-overview',
      input: CustodyOverviewInput,
      handler: ({ ctx, input }) => getCustodyOverview(ctx.sqlite, input.partyId)
    }),
    command({
      channel: 'customers:custody-receipt',
      input: CustodyReceiptInput,
      handler: ({ ctx, session, input }) =>
        recordCustodyReceipt(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'customers:custody-issue',
      input: CustodyIssueInput,
      handler: ({ ctx, session, input }) =>
        issueCustodyToOrder(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'customers:custody-return',
      input: CustodyReturnInput,
      handler: ({ ctx, session, input }) =>
        returnCustody(ctx.sqlite, session.userId, session.role, input)
    })
  ]
}
