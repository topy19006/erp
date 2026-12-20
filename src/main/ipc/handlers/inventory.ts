import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'

import { z } from 'zod'
import { ExportInventoryReportSchema, InventoryOperationSchema, SaveItemSchema, StockMovementInputSchema } from '@shared/contracts'
import { executeInventoryOperation, getCustodyReconciliation, getItemDetail, listCustomerCustody, listItems, listStockBalances, listStockLocations, listStockMovements, recordStockMovement, saveItem, softDeleteItem } from '@main/modules/inventory/service'
import { exportCustodyReconciliationToExcel, exportCustodyReconciliationToPdf, exportStockBalancesToExcel, exportStockBalancesToPdf } from '@main/services/inventoryExport'
import { saveDialog } from '@main/services/saveFile'

/** مخطط تحقق لأمر InventoryDeleteItemInput */
const InventoryDeleteItemInput = z.object({ id: z.number().int().positive() })

/** مخطط تحقق لأمر InventoryListMovementsInput */
const InventoryListMovementsInput = z.object({ itemId: z.number().int().positive().optional() })

/** مخطط تحقق لأمر InventoryListBalancesInput */
const InventoryListBalancesInput =   z
  .object({
  locationCode: z.string().optional(),
  ownerType: z.enum(['own', 'customer']).optional(),
  ownerCustomerId: z.number().int().positive().optional()
  })

/** مخطط تحقق لأمر InventoryItemDetailInput */
const InventoryItemDetailInput = z.object({ itemId: z.number().int().positive() })

/** مخطط تحقق لأمر InventoryCustomerCustodyInput */
const InventoryCustomerCustodyInput =   z
  .object({ customerId: z.number().int().positive().optional() })

/** مخطط تحقق لأمر InventoryCustodyReconciliationInput */
const InventoryCustodyReconciliationInput =   z
  .object({ customerId: z.number().int().positive().optional() })

/** أوامر inventory. الصلاحية والتحقق مفروضان مركزياً من السجل. */
export function inventoryHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'inventory:list-items',
      handler: ({ ctx, session }) => {
        return listItems(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'inventory:save-item',
      input: SaveItemSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return saveItem(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'inventory:delete-item',
      input: InventoryDeleteItemInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        softDeleteItem(ctx.sqlite, session.userId, parsed.id)
      }
    }),
    command({
      channel: 'inventory:list-movements',
      input: InventoryListMovementsInput,
      emptyInputIsValid: true,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listStockMovements(ctx.sqlite, session.role, parsed.itemId)
      }
    }),
    command({
      channel: 'inventory:record-movement',
      input: StockMovementInputSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return recordStockMovement(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    query({
      channel: 'inventory:list-locations',
      handler: ({ ctx, session }) => {
        return listStockLocations(ctx.sqlite, session.role)
      }
    }),
    command({
      channel: 'inventory:list-balances',
      input: InventoryListBalancesInput,
      emptyInputIsValid: true,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listStockBalances(ctx.sqlite, session.role, parsed)
      }
    }),
    command({
      channel: 'inventory:item-detail',
      input: InventoryItemDetailInput,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return getItemDetail(ctx.sqlite, session.role, parsed.itemId)
      }
    }),
    command({
      channel: 'inventory:operation',
      input: InventoryOperationSchema,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return executeInventoryOperation(ctx.sqlite, session.userId, session.role, parsed)
      }
    }),
    command({
      channel: 'inventory:customer-custody',
      input: InventoryCustomerCustodyInput,
      emptyInputIsValid: true,
      handler: ({ ctx, session, input }) => {
        const parsed = input
        return listCustomerCustody(ctx.sqlite, session.role, parsed.customerId)
      }
    }),
    command({
      channel: 'inventory:custody-reconciliation',
      input: InventoryCustodyReconciliationInput,
      emptyInputIsValid: true,
      handler: ({ ctx, input }) => {
        const parsed = input
        return getCustodyReconciliation(ctx.sqlite, parsed.customerId)
      }
    }),
    command({
      channel: 'inventory:export-report',
      input: ExportInventoryReportSchema,
      handler: async ({ ctx, session, input }) => {
        const parsed = input
        const win = ctx.getMainWindow()
        const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
        const res = await saveDialog(ctx, win, {
          defaultPath: `${parsed.reportKind}-${new Date().toISOString().slice(0, 10)}.${ext}`,
          filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
        })
        if (res.canceled || !res.filePath) return { canceled: true }

        if (parsed.reportKind === 'custody_reconciliation') {
          const rows = getCustodyReconciliation(ctx.sqlite, parsed.customerId)
          if (parsed.format === 'excel') await exportCustodyReconciliationToExcel(rows, res.filePath)
          else await exportCustodyReconciliationToPdf(rows, res.filePath)
          return { canceled: false, filePath: res.filePath }
        }

        const rows = listStockBalances(ctx.sqlite, session.role, {
          locationCode: parsed.locationCode,
          ownerType: parsed.reportKind === 'valuation' ? 'own' : undefined,
          ownerCustomerId: parsed.customerId
        })
        const titleMap: Record<string, string> = {
          stock_by_location: 'تقرير المخزون حسب الموقع',
          stock_by_owner: 'تقرير المخزون حسب الملكية',
          valuation: 'تقرير تقييم المخزون (ملك المصنع فقط)'
        }
        const title = titleMap[parsed.reportKind] ?? 'تقرير المخزون'
        if (parsed.format === 'excel') await exportStockBalancesToExcel(rows, title, res.filePath)
        else await exportStockBalancesToPdf(rows, title, res.filePath)
        return { canceled: false, filePath: res.filePath }
      }
    }),
  ]
}
