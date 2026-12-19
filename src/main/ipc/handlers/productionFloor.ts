import type { IpcHandlerDef } from '../registry'
import { command, query } from '../registry'
import { dialog } from 'electron'
import {
  CloseOrderInput,
  CreateMaterialIssueInput,
  CreateTimeTicketInput,
  FloorTransitionInput,
  MaterialIssueIdInput,
  ProductionOrderIdInput,
  RecordOrderApprovalInput,
  RevokeOrderApprovalInput,
  TimeTicketIdInput
} from '@shared/productionFloorContracts'
import {
  cancelMaterialIssue,
  createMaterialIssue,
  listMaterialIssues,
  postMaterialIssue
} from '@main/modules/production/materials'
import { createTimeTicket, deleteTimeTicket, listTimeTickets } from '@main/modules/production/timeTickets'
import { closeOrder, computeOrderVariance } from '@main/modules/production/variance'
import { exportOrderVarianceXlsx, printOrderVariancePdf } from '@main/modules/production/varianceReport'
import {
  getOrderFloorDetail,
  getProductionBoard,
  listApprovals,
  recordOrderApproval,
  revokeOrderApproval,
  transitionFloorStatus
} from '@main/modules/production/workflow'

/** تاريخ اليوم بالتوقيت المحلي للجهاز (مش UTC). */
function localToday(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

/** أوامر أرض الورشة: الحالات، الموافقة، صرف المواد، تذاكر الوقت، الفعلي مقابل المقدّر. */
export function productionFloorHandlers(): IpcHandlerDef[] {
  return [
    query({
      channel: 'production-floor:board',
      handler: ({ ctx }) => getProductionBoard(ctx.sqlite, localToday())
    }),
    command({
      channel: 'production-floor:order-detail',
      input: ProductionOrderIdInput,
      handler: ({ ctx, session, input }) =>
        getOrderFloorDetail(ctx.sqlite, session.role, input.orderId)
    }),
    command({
      channel: 'production-floor:transition',
      input: FloorTransitionInput,
      handler: ({ ctx, session, input }) =>
        transitionFloorStatus(
          ctx.sqlite,
          session.userId,
          session.role,
          input.orderId,
          input.nextStatus,
          input.note
        )
    }),
    command({
      channel: 'production-floor:record-approval',
      input: RecordOrderApprovalInput,
      handler: ({ ctx, session, input }) =>
        recordOrderApproval(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'production-floor:revoke-approval',
      input: RevokeOrderApprovalInput,
      handler: ({ ctx, session, input }) =>
        revokeOrderApproval(ctx.sqlite, session.userId, session.role, input.approvalId, input.note)
    }),
    command({
      channel: 'production-floor:list-issues',
      input: ProductionOrderIdInput,
      handler: ({ ctx, session, input }) => listMaterialIssues(ctx.sqlite, session.role, input.orderId)
    }),
    command({
      channel: 'production-floor:create-issue',
      input: CreateMaterialIssueInput,
      handler: ({ ctx, session, input }) =>
        createMaterialIssue(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'production-floor:post-issue',
      input: MaterialIssueIdInput,
      handler: ({ ctx, session, input }) =>
        postMaterialIssue(ctx.sqlite, session.userId, session.role, input.issueId)
    }),
    command({
      channel: 'production-floor:cancel-issue',
      input: MaterialIssueIdInput,
      handler: ({ ctx, session, input }) =>
        cancelMaterialIssue(ctx.sqlite, session.userId, session.role, input.issueId)
    }),
    command({
      channel: 'production-floor:list-tickets',
      input: ProductionOrderIdInput,
      handler: ({ ctx, session, input }) => listTimeTickets(ctx.sqlite, session.role, input.orderId)
    }),
    command({
      channel: 'production-floor:create-ticket',
      input: CreateTimeTicketInput,
      handler: ({ ctx, session, input }) =>
        createTimeTicket(ctx.sqlite, session.userId, session.role, input)
    }),
    command({
      channel: 'production-floor:delete-ticket',
      input: TimeTicketIdInput,
      handler: ({ ctx, session, input }) =>
        deleteTimeTicket(ctx.sqlite, session.userId, session.role, input.ticketId)
    }),
    command({
      channel: 'production-floor:variance',
      input: ProductionOrderIdInput,
      handler: ({ ctx, session, input }) => computeOrderVariance(ctx.sqlite, session.role, input.orderId)
    }),
    command({
      channel: 'production-floor:close-order',
      input: CloseOrderInput,
      handler: ({ ctx, session, input }) =>
        closeOrder(ctx.sqlite, session.userId, session.role, input.orderId, input.note)
    }),
    command({
      channel: 'production-floor:print-variance',
      input: ProductionOrderIdInput,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const saveRes = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'حفظ تقرير التكلفة الفعلية PDF',
          defaultPath: `variance-report-${input.orderId}.pdf`,
          filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
        })
        if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
        await printOrderVariancePdf(ctx.sqlite, session.role, input.orderId, saveRes.filePath)
        return { canceled: false, filePath: saveRes.filePath }
      }
    }),
    command({
      channel: 'production-floor:export-variance-xlsx',
      input: ProductionOrderIdInput,
      handler: async ({ ctx, session, input }) => {
        const win = ctx.getMainWindow()
        const saveRes = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'حفظ جدول الفعلي مقابل المقدّر Excel',
          defaultPath: `variance-report-${input.orderId}.xlsx`,
          filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
        })
        if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
        await exportOrderVarianceXlsx(ctx.sqlite, session.role, input.orderId, saveRes.filePath)
        return { canceled: false, filePath: saveRes.filePath }
      }
    }),
    command({
      channel: 'production-floor:list-approvals',
      input: ProductionOrderIdInput,
      handler: ({ ctx, input }) => listApprovals(ctx.sqlite, input.orderId)
    })
  ]
}
