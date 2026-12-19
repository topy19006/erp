import { z } from 'zod'
import { DEPARTMENTS, OWNER_TYPES, STOCK_LOCATION_CODES } from './constants'
import { FLOOR_STATUSES, type FloorStatus, type VarianceLine } from './productionWorkflow'

/**
 * عقود شاشة أرض الورشة (الحلول 19–24): حالات وسير عمل، بوابة موافقة،
 * صرف مواد، تذاكر وقت، ومقارنة الفعلي بالمقدّر.
 */

export const FloorStatusSchema = z.enum(FLOOR_STATUSES)

export const FloorTransitionInput = z.object({
  orderId: z.number().int().positive(),
  nextStatus: FloorStatusSchema,
  note: z.string().max(300).default('')
})

export const RecordOrderApprovalInput = z.object({
  orderId: z.number().int().positive(),
  approvalType: z.enum(['customer', 'manager']),
  approverName: z.string().min(2).max(120),
  note: z.string().max(300).default(''),
  /** يحوّل الأمر من مسودة لمعتمد في نفس الخطوة. */
  approveOrder: z.boolean().default(true)
})

export const RevokeOrderApprovalInput = z.object({
  approvalId: z.number().int().positive(),
  note: z.string().max(300).default('')
})

export const CreateMaterialIssueInput = z.object({
  orderId: z.number().int().positive(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(300).default(''),
  lines: z
    .array(
      z.object({
        itemId: z.number().int().positive(),
        qty: z.number().positive(),
        ownerType: z.enum(OWNER_TYPES).default('own'),
        ownerCustomerId: z.number().int().positive().nullable().optional(),
        locationCode: z.enum(STOCK_LOCATION_CODES).default('MAIN'),
        note: z.string().max(200).default('')
      })
    )
    .min(1)
})

export const MaterialIssueIdInput = z.object({ issueId: z.number().int().positive() })

export const CreateTimeTicketInput = z.object({
  orderId: z.number().int().positive(),
  employeeId: z.number().int().positive().nullable().optional(),
  workerName: z.string().min(2).max(120),
  department: z.enum(DEPARTMENTS),
  stage: z.string().max(120).default(''),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  minutes: z.number().int().min(0).max(24 * 60),
  pieces: z.number().int().min(0).default(0),
  hourlyCost: z.number().min(0).default(0),
  pieceRate: z.number().min(0).default(0)
})

export const TimeTicketIdInput = z.object({ ticketId: z.number().int().positive() })

export const CloseOrderInput = z.object({
  orderId: z.number().int().positive(),
  note: z.string().max(300).default('')
})

export const ProductionOrderIdInput = z.object({ orderId: z.number().int().positive() })

export interface ProductionStatusEventDto {
  id: number
  fromStatus: string
  toStatus: FloorStatus
  actorName: string
  actorRole: string
  note: string
  createdAt: string
}

export interface ProductionApprovalDto {
  id: number
  approvalType: 'customer' | 'manager'
  approverName: string
  approvedAt: string
  note: string
  active: boolean
  revokedAt: string | null
}

export interface MaterialIssueLineDto {
  id: number
  itemId: number
  itemName: string
  sku: string
  unit: string
  qtyInt: number
  estimatedCostInt: number | null
  actualCostInt: number | null
  note: string
}

export interface MaterialIssueDto {
  id: number
  issueNumber: string
  issueDate: string
  status: 'draft' | 'posted' | 'cancelled'
  notes: string
  postedAt: string | null
  totalEstimatedInt: number | null
  totalActualInt: number | null
  lines: MaterialIssueLineDto[]
}

export interface TimeTicketDto {
  id: number
  employeeId: number | null
  workerName: string
  department: string
  stage: string
  workDate: string
  minutes: number
  pieces: number
  laborCostInt: number | null
}

export interface TimeSummaryDto {
  estimatedMinutes: number
  actualMinutes: number
  /** الفعلي ÷ المقدّر ×10000 (أقل من 10000 = أسرع من التقدير). */
  actualVsEstimatedPctInt: number
  actualLaborCostInt: number | null
}

export interface MaterialSummaryDto {
  estimatedInt: number | null
  issuedInt: number | null
  /** نسبة اللي اتصرف من المقدّر ×10000. */
  issuedPctInt: number
  ready: boolean
  readyPct: number
}

export interface OrderVarianceDto {
  orderId: number
  orderNumber: string
  status: FloorStatus
  rawStatus: string
  estimatedInt: number | null
  actualInt: number | null
  varianceInt: number | null
  variancePctInt: number | null
  overBudget: boolean
  lines: VarianceLine[]
  closedAt: string | null
  materialIssueCount: number
  ticketCount: number
}

export interface FloorOrderRowDto {
  id: number
  orderNumber: string
  customerName: string
  department: string
  status: FloorStatus
  rawStatus: string
  dueDate: string
  daysLate: number
  qty: number
  issuedPctInt: number
  materialReady: boolean
  waitingReason: 'no_issue' | 'shortfall' | null
}

export interface FloorBoardCountsDto {
  overdue: number
  onMachine: number
  waitingMaterials: number
  finishing: number
  approved: number
}

export interface FloorBoardDto {
  today: string
  readyPct: number
  counts: FloorBoardCountsDto
  overdue: FloorOrderRowDto[]
  onMachine: FloorOrderRowDto[]
  waitingMaterials: FloorOrderRowDto[]
  finishing: FloorOrderRowDto[]
}

export interface OrderFloorDetailDto {
  order: {
    id: number
    orderNumber: string
    customerName: string
    department: string
    status: FloorStatus
    rawStatus: string
    qty: number
    startDate: string
    dueDate: string
  }
  events: ProductionStatusEventDto[]
  approvals: ProductionApprovalDto[]
  hasActiveApproval: boolean
  issues: MaterialIssueDto[]
  tickets: TimeTicketDto[]
  time: TimeSummaryDto
  material: MaterialSummaryDto
  variance: OrderVarianceDto
}
