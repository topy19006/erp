import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import {
  CreateSalesOrderFromQuoteSchema,
  SalesOrderIdSchema,
  SetSalesOrderStatusSchema
} from '@shared/contracts'
import {
  createSalesOrderFromQuotation,
  getSalesOrder,
  listSalesOrders,
  setSalesOrderStatus
} from '@main/modules/sales/orders'

/** أوامر أمر البيع: مستند بيع مباشر بسعر العرض، من غير أي أمر تشغيل. */
export function salesHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'sales:list-orders',
      handler: ({ ctx }) => listSalesOrders(ctx.sqlite)
    }),
    command({
      channel: 'sales:get-order',
      input: SalesOrderIdSchema,
      handler: ({ ctx, input }) => getSalesOrder(ctx.sqlite, input.salesOrderId)
    }),
    command({
      channel: 'sales:create-from-quote',
      input: CreateSalesOrderFromQuoteSchema,
      handler: ({ ctx, session, input }) =>
        createSalesOrderFromQuotation(ctx.sqlite, session.userId, input)
    }),
    command({
      channel: 'sales:set-status',
      input: SetSalesOrderStatusSchema,
      handler: ({ ctx, session, input }) => setSalesOrderStatus(ctx.sqlite, session.userId, input)
    })
  ]
}
