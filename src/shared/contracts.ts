import { z } from 'zod'
import type {
  FloorBoardDto,
  MaterialIssueDto,
  OrderFloorDetailDto,
  OrderVarianceDto,
  ProductionApprovalDto,
  TimeTicketDto
} from './productionFloorContracts'
import {
  CloseOrderInput,
  CreateMaterialIssueInput,
  CreateTimeTicketInput,
  FloorTransitionInput,
  RecordOrderApprovalInput,
  RevokeOrderApprovalInput
} from './productionFloorContracts'
import { ProfitabilityQueryInput, type ProfitabilityReportDto } from './profitabilityContracts'
import {
  SilkDeliveryInput,
  SilkEndStopInput,
  SilkStartStopInput,
  SilkStopsQuery,
  type SilkDeliverySummaryDto,
  type SilkDowntimeSummaryDto,
  type SilkMachineStopDto
} from './silkOpsContracts'
import {
  BOM_GROUPS,
  DEPARTMENTS,
  EXPENSE_CATEGORIES,
  ORDER_STATUSES,
  OWNER_TYPES,
  REPORT_TYPES,
  ROLES,
  SEWING_STAGES,
  SKILL_LEVELS,
  STOCK_LOCATION_CODES,
  type BomGroup,
  type Department,
  type ExpenseCategory,
  type InventoryMovementType,
  type OrderStatus,
  type OwnerType,
  type ReportType,
  type RollStatus,
  type SewingStage,
  type SkillLevel,
  type StockLocationCode,
  type UserRole
} from './constants'

export const DateRangeSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})
export type DateRangeInput = z.infer<typeof DateRangeSchema>

export const DashboardRequestSchema = z.object({
  months: z.number().int().min(1).max(24).default(6)
})

export const ReportRequestSchema = z.object({
  reportType: z.enum(REPORT_TYPES),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  department: z.enum(DEPARTMENTS).optional()
})
export type ReportRequest = z.infer<typeof ReportRequestSchema>

export const ExportReportSchema = ReportRequestSchema.extend({
  format: z.enum(['excel', 'pdf'])
})
export type ExportReportRequest = z.infer<typeof ExportReportSchema>

export const ActivateLicenseSchema = z.object({
  licenseJson: z.string().min(10).max(16384)
})

export const ActivateLicenseCodeSchema = z.object({
  code: z.string().trim().min(4).max(64)
})

export const OfflineUpdateSchema = z.object({
  packagePath: z.string().min(1).max(1024).optional()
})

export const SwitchRoleSchema = z.object({
  role: z.enum(ROLES)
})

export const LoginSchema = z.object({
  username: z.string().min(2).max(64),
  password: z.string().min(4).max(128)
})

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(4).max(128),
  newPassword: z.string().min(6).max(128)
})

export const CreateUserSchema = z.object({
  username: z.string().min(2).max(64),
  fullName: z.string().min(2).max(120),
  role: z.enum(ROLES),
  password: z.string().min(6).max(128)
})

export const UpdateSettingSchema = z.object({
  key: z.string().min(1).max(100),
  value: z.string().max(500)
})

/**
 * شعار الشركة: بييجي data URL من ملف على الجهاز، فسقفه أعلى من الإعدادات
 * العادية (اللي 500 حرف). التحسين بيحصل في العملية الرئيسية قبل التخزين.
 */
export const SetCompanyLogoSchema = z.object({
  dataUrl: z.string().min(1).max(6_000_000)
})

export interface CompanyLogoResultDto {
  bytesBefore: number
  bytesAfter: number
  width: number
  height: number
  changed: boolean
}

export const RestoreBackupSchema = z.object({
  backupId: z.number().int().positive()
})

export const PartyTypeSchema = z.enum(['customer', 'supplier'])
export type PartyType = z.infer<typeof PartyTypeSchema>

export const SavePartySchema = z.object({
  id: z.number().int().positive().optional(),
  partyType: PartyTypeSchema,
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  phone: z.string().max(40).default('')
})

export const SaveItemSchema = z.object({
  id: z.number().int().positive().optional(),
  sku: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  unit: z.string().min(1).max(30),
  category: z.string().min(1).max(50).default('general'),
  trackedByRoll: z.boolean().default(false),
  minQty: z.number().min(0),
  avgCost: z.number().min(0).optional()
})

export const StockMovementInputSchema = z.object({
  itemId: z.number().int().positive(),
  movementType: z.enum(['in', 'out', 'adjustment']),
  qty: z.number().positive(),
  unitCost: z.number().min(0).default(0)
})

export const InventoryOperationSchema = z.object({
  operation: z.enum([
    'purchase_receipt',
    'customer_receipt',
    'transfer',
    'issue_to_order',
    'return_from_order',
    'customer_return',
    'waste',
    'adjustment'
  ]),
  itemId: z.number().int().positive(),
  locationCode: z.enum(STOCK_LOCATION_CODES).default('MAIN'),
  toLocationCode: z.enum(STOCK_LOCATION_CODES).optional(),
  ownerType: z.enum(OWNER_TYPES).default('own'),
  ownerCustomerId: z.number().int().positive().nullable().optional(),
  qty: z.number().min(0),
  unitCost: z.number().min(0).default(0),
  productionOrderId: z.number().int().positive().nullable().optional(),
  deliveryNoteNo: z.string().max(80).default(''),
  reason: z.string().max(250).default(''),
  rollId: z.number().int().positive().nullable().optional(),
  rollNo: z.string().max(60).optional(),
  weightKg: z.number().min(0).nullable().optional(),
  colorLot: z.string().max(80).default(''),
  paymentMethod: z.enum(['cash', 'bank', 'credit']).default('credit'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
})
export type InventoryOperationInput = z.infer<typeof InventoryOperationSchema>

export const ExportInventoryReportSchema = z.object({
  reportKind: z.enum([
    'stock_by_location',
    'stock_by_owner',
    'valuation',
    'custody_reconciliation'
  ]),
  format: z.enum(['excel', 'pdf']),
  customerId: z.number().int().positive().optional(),
  locationCode: z.enum(STOCK_LOCATION_CODES).optional()
})

export const PRODUCTION_STATUSES = [
  'draft',
  'confirmed',
  'new',
  'in_progress',
  'completed',
  'delivered',
  'cancelled'
] as const
export type ProductionStatus = (typeof PRODUCTION_STATUSES)[number]

export const SEWING_MODES = ['own', 'cmt', 'mixed'] as const
export type SewingMode = (typeof SEWING_MODES)[number]

export const SaveStyleSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  sizes: z.array(z.string().min(1)).min(1),
  colors: z.array(z.string().min(1)).min(1),
  versionNo: z.string().min(1).max(20).default('v1'),
  notes: z.string().max(400).default(''),
  attachments: z.array(z.string()).default([]),
  bomLines: z
    .array(
      z.object({
        groupName: z.enum(BOM_GROUPS),
        itemId: z.number().int().positive(),
        qtyPerPiece: z.number().positive(),
        sizeVariations: z.record(z.string(), z.number().positive()).default({}),
        wastePct: z.number().min(0).max(99).default(0),
        sourceDefault: z.enum(OWNER_TYPES).default('own')
      })
    )
    .default([]),
  routingOperationIds: z.array(z.number().int().positive()).default([])
})

export const SaveOperationSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  samMinutes: z.number().positive(),
  skillLevel: z.enum(SKILL_LEVELS).default('skilled'),
  pieceRate: z.number().min(0).default(0)
})

export const MatrixCellSchema = z.object({
  size: z.string().min(1),
  color: z.string().min(1),
  qty: z.number().int().min(0)
})

export const CreateMatrixSewingOrderSchema = z.object({
  customerId: z.number().int().positive(),
  styleId: z.number().int().positive(),
  styleVersionId: z.number().int().positive(),
  mode: z.enum(SEWING_MODES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(500).default(''),
  matrix: z.array(MatrixCellSchema).min(1),
  sourceOverrides: z.record(z.string(), z.enum(OWNER_TYPES)).default({}),
  serviceFeePerPiece: z.number().min(0).default(0),
  chargeOwnTrims: z.boolean().default(true),
  sellingPricePerPiece: z.number().min(0).default(0),
  initialStatus: z.enum(['draft', 'confirmed']).default('draft')
})

export const IssueSewingMaterialSchema = z.object({
  productionOrderId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  source: z.enum(OWNER_TYPES),
  qty: z.number().positive(),
  rollId: z.number().int().positive().nullable().optional(),
  reason: z.string().max(250).default('')
})

export const TransitionSewingOrderSchema = z.object({
  orderId: z.number().int().positive(),
  nextStatus: z.enum(PRODUCTION_STATUSES),
  reason: z.string().max(300).default('')
})

/** افتراضات تسجيل الإنتاج: آخر ماكينة للعامل في نفس القسم + وردية الوقت الحالي. */
export const ProductionEntryDefaultsSchema = z.object({
  department: z.enum(DEPARTMENTS),
  employeeId: z.number().int().positive().nullable().optional(),
  at: z.string().max(40).optional()
})

export const RecordCuttingLogSchema = z.object({
  productionOrderId: z.number().int().positive(),
  cutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** الوردية والماكينة على سطر القص — فاضية = غير مسجل (الوردية بتتحسب من الوقت). */
  shiftName: z.string().max(30).optional(),
  machineName: z.string().max(60).optional(),
  itemId: z.number().int().positive(),
  rollId: z.number().int().positive().nullable().optional(),
  ownerType: z.enum(OWNER_TYPES),
  metersConsumed: z.number().positive(),
  endBitsWaste: z.number().min(0).default(0),
  details: z.array(MatrixCellSchema).min(1),
  reason: z.string().max(300).default(''),
  notes: z.string().max(300).default('')
})

export const RecordStageEntrySchema = z.object({
  productionOrderId: z.number().int().positive(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stage: z.enum(SEWING_STAGES),
  /** الوردية والماكينة على سطر الإنتاج — فاضية = غير مسجل (الوردية بتتحسب من الوقت). */
  shiftName: z.string().max(30).optional(),
  machineName: z.string().max(60).optional(),
  employeeId: z.number().int().positive(),
  operationId: z.number().int().positive().nullable().optional(),
  bundleCode: z.string().max(60).default(''),
  qtyGood: z.number().int().min(0),
  qtyDefect: z.number().int().min(0).default(0),
  qtyRework: z.number().int().min(0).default(0),
  reworkTargetStage: z.enum(SEWING_STAGES).nullable().optional(),
  defectReasonId: z.number().int().positive().nullable().optional(),
  minutesWorked: z.number().int().min(0).max(1440).default(0),
  notes: z.string().max(300).default('')
})

export const SaveDefectReasonSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(30),
  nameAr: z.string().min(2).max(120)
})

export const SavePackingCartonSchema = z.object({
  productionOrderId: z.number().int().positive(),
  cartonNo: z.string().min(1).max(40),
  size: z.string().min(1),
  color: z.string().min(1),
  qty: z.number().int().positive(),
  netWeightKg: z.number().min(0).default(0)
})

export const RecordSewingDeliverySchema = z.object({
  productionOrderId: z.number().int().positive(),
  deliveredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deliveredQty: z.number().int().positive(),
  closeCustodyAction: z.enum(['none', 'return', 'waste']).default('none'),
  wasteReason: z.string().max(250).default(''),
  notes: z.string().max(300).default('')
})

export const SewingPdfPrintSchema = z.object({
  kind: z.enum([
    'worker_card',
    'cutting_sheet',
    'packing_list',
    'delivery_note',
    'custody_reconciliation'
  ]),
  orderId: z.number().int().positive()
})

export const SewingReportExportSchema = z.object({
  reportKind: z.enum([
    'order_profit',
    'fabric_yield',
    'piecework_earnings',
    'wip_by_stage',
    'customer_reconciliation'
  ]),
  format: z.enum(['excel', 'pdf', 'word'])
})

export const SewingCostingInputSchema = z.object({
  mode: z.enum(SEWING_MODES),
  qty: z.number().int().positive(),
  fabricMetersPerPiece: z.number().min(0).default(0),
  fabricCostPerMeter: z.number().min(0).default(0),
  wastePct: z.number().min(0).max(100),
  printingCostPerPiece: z.number().min(0).optional(),
  accessoriesPerPiece: z.number().min(0).default(0),
  sewingLaborPerPiece: z.number().min(0),
  overheadPerPiece: z.number().min(0).default(0),
  otherCostsTotal: z.number().min(0).optional(),
  sellingPricePerPiece: z.number().min(0)
})
export type SewingCostingInput = z.infer<typeof SewingCostingInputSchema>

export const CreateSewingOrderSchema = z.object({
  orderNumber: z.string().min(2).max(50),
  customerId: z.number().int().positive(),
  garmentModel: z.string().min(2).max(120),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  costing: SewingCostingInputSchema
})

export const TransitionOrderStatusSchema = z.object({
  orderId: z.number().int().positive(),
  nextStatus: z.enum(PRODUCTION_STATUSES)
})

export const ProductionLogInputSchema = z.object({
  orderId: z.number().int().positive(),
  workerName: z.string().trim().min(2).max(120),
  department: z.string().trim().max(40).optional(),
  piecesCompleted: z.number().int().positive(),
  hoursWorked: z.number().min(0).max(24).optional(),
  pieceRate: z.number().min(0).optional(),
  workDate: z.string().optional()
})
export type ProductionLogInput = z.infer<typeof ProductionLogInputSchema>

/** سطر إنتاج مسجل على أمر تشغيل. */
export interface ProductionLogDto {
  id: number
  orderId: number
  orderNumber: string | null
  workerName: string
  department: string
  piecesCompleted: number
  hoursWorked: number
  pieceRate: number
  workDate: string
}

export const UpdateActualCostSchema = z.object({
  orderId: z.number().int().positive(),
  actualCost: z.number().min(0)
})

export const CreateExpenseSchema = z.object({
  title: z.string().min(2).max(160),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().positive(),
  paymentMethod: z.enum(['cash', 'bank']).default('cash'),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(500).default('')
})

export const SaveHrAdjustmentSchema = z.object({
  employeeId: z.number().int().positive(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  absentDays: z.number().int().min(0).max(31).default(0),
  advanceAmount: z.number().min(0).default(0),
  notes: z.string().max(300).default('')
})

export const SilkScreenCostingInputSchema = z.object({
  qty: z.number().int().positive(),
  colorCount: z.number().int().min(1).max(16),
  screensCount: z.number().int().min(1).max(32).optional(),
  frameSizeFactor: z.number().positive().default(1),
  inkPricePerKg: z.number().min(0),
  inkGramsPerPiecePerColor: z.number().min(0),
  screenSetupPrice: z.number().min(0),
  filmCostPerColor: z.number().min(0).optional(),
  emulsionCostPerScreen: z.number().min(0).optional(),
  chemCostPerPiece: z.number().min(0),
  wastePct: z.number().min(0).max(100),
  laborPerPiece: z.number().min(0),
  overheadPerPiece: z.number().min(0).default(0),
  cleaningSolventsTotal: z.number().min(0).optional(),
  sellingPricePerPiece: z.number().min(0)
})
export type SilkScreenCostingInput = z.infer<typeof SilkScreenCostingInputSchema>

export const CreateSilkScreenOrderSchema = z.object({
  orderNumber: z.string().min(2).max(50),
  customerId: z.number().int().positive(),
  designName: z.string().min(2).max(120),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  costing: SilkScreenCostingInputSchema
})

export const DtfCostingInputSchema = z.object({
  qty: z.number().int().positive(), // linear meters or pieces; we track linearMeters + qty
  rollWidthCm: z.union([z.literal(30), z.literal(60)]),
  linearMeters: z.number().positive(),
  filmPricePerMeter: z.number().min(0),
  powderCostPerMeter: z.number().min(0),
  inkCostPerMeter: z.number().min(0),
  wastePct: z.number().min(0).max(100),
  pressingAndLaborTotal: z.number().min(0),
  sellingPriceTotal: z.number().min(0)
})
export type DtfCostingInput = z.infer<typeof DtfCostingInputSchema>

export const CreateDtfOrderSchema = z.object({
  orderNumber: z.string().min(2).max(50),
  customerId: z.number().int().positive(),
  jobName: z.string().min(2).max(120),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  costing: DtfCostingInputSchema
})

export const InvoiceLineInputSchema = z.object({
  description: z.string().trim().min(1).max(200),
  itemId: z.number().int().positive().optional(),
  /** كود الصنف وقت الإصدار (EGS/GS1 لاحقًا) — يُحفظ كما هو. */
  itemCode: z.string().trim().max(60).default(''),
  unit: z.string().trim().max(20).default(''),
  quantity: z.number().positive(),
  unitPrice: z.number().min(0),
  /** خصم بمبلغ ثابت على السطر كله (مش نسبة). */
  discount: z.number().min(0).default(0),
  /** نسبة الضريبة للسطر؛ لو مش محددة بياخد نسبة الفاتورة. */
  vatRate: z.number().min(0).max(100).optional()
})

export const CreateInvoiceSchema = z
  .object({
    /** يُترك فارغًا ليولّد النظام رقمًا متسلسلًا INV-YYYY-NNNN. */
    invoiceNumber: z.string().trim().max(50).optional(),
    customerId: z.number().int().positive(),
    productionOrderId: z.number().int().positive().optional(),
    /** قيمة البيع قبل ضريبة القيمة المضافة. تُحسب من السطور لو موجودة. */
    totalAmount: z.number().positive().optional(),
    vatRate: z.number().min(0).max(100).default(0),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** سطور الفاتورة: لو موجودة بتتحسب الإجماليات منها وتتخزن كنسخة ثابتة. */
    lines: z.array(InvoiceLineInputSchema).min(1).max(200).optional(),
    /** خصم على مستوى الفاتورة يوزّع نسبياً على السطور قبل الضريبة. */
    discountKind: z.enum(['none', 'percent', 'amount']).optional(),
    discountValue: z.number().min(0).max(1_000_000_000).optional(),
    /** إضافة (شحن/خدمات) تدخل الوعاء الضريبي وتتحسب إيراداً مستقلاً. */
    additionAmount: z.number().min(0).max(1_000_000_000).optional(),
    additionNote: z.string().trim().max(200).optional()
  })
  .refine((value) => (value.lines && value.lines.length > 0) || typeof value.totalAmount === 'number', {
    message: 'الفاتورة محتاجة سطور أو إجمالي',
    path: ['totalAmount']
  })

export const RecordInvoicePaymentSchema = z.object({
  invoiceId: z.number().int().positive(),
  amount: z.number().positive(),
  method: z.enum(['cash', 'bank']).default('cash')
})

export const ManualJournalLineSchema = z
  .object({
    accountCode: z.string().min(2).max(24),
    debit: z.number().min(0).default(0),
    credit: z.number().min(0).default(0),
    /** مركز التكلفة (department) المرتبط ببند القيد — اختياري. */
    department: z.string().trim().max(60).nullish()
  })
  .refine((line) => (line.debit > 0) !== (line.credit > 0), {
    message: 'يجب أن يحتوي سطر القيد على مدين أو دائن فقط'
  })

export const CreateManualJournalSchema = z
  .object({
    entryNumber: z.string().min(4).max(50),
    description: z.string().min(3).max(300),
    entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    lines: z.array(ManualJournalLineSchema).min(2).max(20)
  })
  .superRefine((input, ctx) => {
    const debit = input.lines.reduce((sum, line) => sum + line.debit, 0)
    const credit = input.lines.reduce((sum, line) => sum + line.credit, 0)
    if (debit <= 0 || Math.abs(debit - credit) > 0.00001) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lines'],
        message: 'إجمالي المدين يجب أن يساوي إجمالي الدائن'
      })
    }
  })

export const PAY_TYPES = ['monthly', 'piecework', 'hourly'] as const
export type PayType = (typeof PAY_TYPES)[number]

export const SaveEmployeeSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(40),
  fullName: z.string().min(2).max(120),
  department: z.enum(DEPARTMENTS),
  payType: z.enum(PAY_TYPES),
  baseSalaryOrRate: z.number().min(0),
  phone: z.string().optional(),
  nationalId: z.string().optional(),
  hireDate: z.string().optional(),
  status: z.enum(['active', 'on_leave', 'terminated']).optional(),
  shiftId: z.number().int().positive().nullable().optional(),
  fixedAllowance: z.number().min(0).optional(),
  annualLeaveBalance: z.number().int().min(0).optional(),
  notes: z.string().optional(),
  jobTitle: z.string().max(120).optional(),
  contractNumber: z.string().max(60).optional(),
  contractType: z.enum(['permanent', 'fixed', 'temporary']).optional(),
  contractStart: z.string().max(10).optional(),
  contractEnd: z.string().max(10).optional(),
  probationDays: z.number().int().min(0).max(365).optional(),
  residencyExpiry: z.string().max(10).optional(),
  insuranceExpiry: z.string().max(10).optional(),
  leaveAccrualStart: z.string().max(10).optional()
})

/** ربط موظف بوردية: موظف واحد يقدر يكون له أكتر من وردية في اليوم. */
export const SaveEmployeeShiftSchema = z.object({
  id: z.number().int().positive().optional(),
  employeeId: z.number().int().positive(),
  shiftId: z.number().int().positive(),
  effectiveFrom: z.string().max(10).optional(),
  effectiveTo: z.string().max(10).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).optional(),
  notes: z.string().max(300).optional()
})

export const DeleteEmployeeShiftSchema = z.object({ id: z.number().int().positive() })

export const SaveHolidaySchema = z.object({
  id: z.number().int().positive().optional(),
  holidayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().min(1).max(120)
})

export const DeleteHolidaySchema = z.object({ id: z.number().int().positive() })

export const LeaveAccrualSchema = z.object({
  throughMonth: z.string().regex(/^\d{4}-\d{2}$/)
})

export const LeaveCarryoverSchema = z.object({
  year: z.number().int().min(2000).max(2200)
})

export const LeaveLedgerQuerySchema = z.object({
  employeeId: z.number().int().positive().optional()
})

export const GratuityPreviewSchema = z.object({
  employeeId: z.number().int().positive(),
  lastWorkDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})

export const SaveEndOfServiceSchema = z.object({
  employeeId: z.number().int().positive(),
  lastWorkDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(300).optional()
})

export const PrintEmploymentContractSchema = z.object({
  employeeId: z.number().int().positive()
})

// ---------------------------------------------------------------------------
// أجهزة البصمة: ربط مباشر، ملف من فلاشة، واستقبال تلقائي.
// ---------------------------------------------------------------------------
export const SaveHrDeviceSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().min(1).max(120),
  kind: z.enum(['lan', 'file', 'adms']),
  ip: z.string().max(64).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  commPassword: z.string().max(64).optional(),
  serialNo: z.string().max(64).optional(),
  model: z.string().max(120).optional(),
  isActive: z.boolean().optional(),
  notes: z.string().max(300).optional()
})

export const HrDeviceIdSchema = z.object({ id: z.number().int().positive() })

export const HrDeviceSyncSchema = z.object({
  id: z.number().int().positive(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})

export const HrImportAttendanceFileSchema = z.object({
  deviceId: z.number().int().positive().nullable().optional()
})

export const HrDeviceUserQuerySchema = z.object({
  deviceId: z.number().int().positive().optional()
})

export const HrMapDeviceUserSchema = z.object({
  id: z.number().int().positive(),
  employeeId: z.number().int().positive().nullable()
})

export const HrAutoMapSchema = z.object({
  deviceId: z.number().int().positive().optional()
})

export const HrPunchQuerySchema = z.object({
  employeeId: z.number().int().positive().optional(),
  from: z.string().max(19).optional(),
  to: z.string().max(19).optional(),
  limit: z.number().int().min(1).max(1000).optional()
})

export const HrProposeSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  employeeId: z.number().int().positive().optional()
})

export const HrApplyAttendanceSchema = z.object({
  employeeId: z.number().int().positive(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  overwriteManual: z.boolean().optional()
})

export const HrApplyProposalSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  employeeId: z.number().int().positive().optional()
})

export const HrAdmsPortSchema = z.object({
  port: z.number().int().min(1).max(65535).optional()
})

export const GeneratePayrollSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  overtimeHoursByEmployee: z.record(z.string(), z.number().min(0)).default({}),
  deductionsByEmployee: z.record(z.string(), z.number().min(0)).default({})
})

export interface ExpenseDto {
  id: number
  title: string
  category: ExpenseCategory
  amountInt: number
  paymentMethod: 'cash' | 'bank'
  expenseDate: string
  notes: string
  createdAt: string
}

export interface HrAdjustmentDto {
  id?: number
  employeeId: number
  employeeName: string
  month: string
  absentDays: number
  advanceAmountInt: number | null
  notes: string
}

export interface ProductionOrderDetailsDto {
  order: ProductionOrderDto
  costLines: CostLineDto[]
  summaryLabel: string
}

export interface EmployeeDto {
  id: number
  code: string
  fullName: string
  department: Department
  payType: PayType
  baseSalaryOrRateInt: number | null
  phone?: string
  nationalId?: string
  hireDate?: string
  status?: 'active' | 'on_leave' | 'terminated'
  shiftId?: number | null
  fixedAllowanceInt?: number | null
  annualLeaveBalance?: number
  notes?: string
  jobTitle?: string
  contractNumber?: string
  contractType?: 'permanent' | 'fixed' | 'temporary'
  contractStart?: string
  contractEnd?: string
  probationDays?: number
  residencyExpiry?: string
  insuranceExpiry?: string
  leaveAccrualStart?: string
  createdAt: string
}

export interface PayrollRunDto {
  id: number
  month: string
  employeeId: number
  employeeName: string
  department?: string
  baseAmountInt: number | null
  pieceworkAmountInt: number | null
  overtimeAmountInt: number | null
  allowanceAmountInt?: number | null
  bonusAmountInt?: number | null
  loanDeductionInt?: number | null
  deductionsInt: number | null
  employeeInsuranceInt?: number | null
  employerInsuranceInt?: number | null
  incomeTaxInt?: number | null
  earlyLeaveDeductionInt?: number | null
  overtimeHoursX100?: number
  netPayInt: number | null
  disbursedAmountInt?: number | null
  disbursedAt?: string | null
  disbursementBoxId?: number | null
  journalEntryId?: number | null
  status?: 'posted' | 'disbursed' | 'reversed'
  createdAt: string
}

export interface AccountDto {
  id: number
  code: string
  name: string
  accountType: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'
  balanceInt: number
}

export interface InvoiceLineDto {
  id: number
  invoiceId: number
  lineNo: number
  itemId: number | null
  description: string
  itemCode: string
  unit: string
  qtyX1000: number
  unitPriceInt: number
  discountInt: number
  netInt: number
  vatRatePctInt: number
  vatInt: number
  totalInt: number
  /** manual | derived | legacy_backfill | department */
  source: string
}

export interface InvoiceDto {
  id: number
  invoiceNumber: string
  customerId: number
  customerName: string
  orderId: number | null
  status: 'draft' | 'issued' | 'reversed'
  subtotalAmountInt: number
  vatAmountInt: number
  vatRatePctInt: number
  discountKind: 'none' | 'percent' | 'amount'
  discountValueInt: number
  discountAmountInt: number
  additionAmountInt: number
  additionNote: string
  totalAmountInt: number
  paidAmountInt: number
  remainingInt: number
  issuedAt: string
  dueDate: string
  lines: InvoiceLineDto[]
}

export interface CreditNoteDto {
  id: number
  noteNumber: string
  invoiceId: number
  invoiceNumber: string
  customerId: number
  customerName: string
  issueDate: string
  reason: string
  subtotalInt: number
  vatInt: number
  totalInt: number
  status: 'issued' | 'cancelled'
  journalEntryId: number | null
  createdAt: string
}

export interface JournalLineDto {
  id: number
  journalEntryId: number
  accountId: number
  accountCode: string
  accountName: string
  debitInt: number
  creditInt: number
}

export interface AccountLedgerDto {
  account: AccountDto
  openingBalanceInt: number
  movements: Array<JournalLineDto & { entryNumber: string; description: string; createdAt: string; balanceAfterInt: number }>
}

export interface TrialBalanceRowDto extends AccountDto {
  debitBalanceInt: number
  creditBalanceInt: number
}

export interface AccountingSummaryDto {
  cashAndBankInt: number
  receivablesInt: number
  liabilitiesInt: number
  revenueInt: number
  expensesInt: number
  netProfitInt: number
  trialDifferenceInt: number
}

export interface JournalEntryDto {
  id: number
  entryNumber: string
  description: string
  referenceType: string
  referenceId: string
  posted: boolean
  totalDebitInt: number
  totalCreditInt: number
  createdAt: string
}

export interface CostLineDto {
  id?: number
  category: string
  description: string
  estimatedInt: number | null
  actualInt: number | null
}

export interface ProfitabilityMetricsDto {
  unitCostInt: number
  profitPerPieceInt: number
  breakEvenPriceInt: number
  recommendedPrice20Int: number
  recommendedPrice30Int: number
  recommendedPrice40Int: number
  recommendedPrice50Int: number
  isLoss: boolean
  isLowMargin: boolean
  lowMarginThresholdPct: number
}

export interface CostingPreviewDto {
  estimatedCostInt: number | null
  sellingPriceInt: number
  profitInt: number | null
  profitMarginPctInt: number | null
  profitability: ProfitabilityMetricsDto | null
  lines: CostLineDto[]
}

export interface ProductionOrderDto {
  id: number
  orderNumber: string
  customerId: number
  customerName: string
  department: Department
  status: ProductionStatus
  startDate: string
  dueDate: string
  qty: number
  estimatedCostInt: number | null
  actualCostInt: number | null
  sellingPriceInt: number
  profitInt: number | null
  profitMarginPctInt: number | null
  /** false = التكلفة الفعلية لسه ما اتحملتش على الأمر، فالربح مش معروف (يتعرض «—»). */
  profitKnown?: boolean
  garmentModel?: string
  sewingMode?: SewingMode
  costLines?: CostLineDto[]
}

export interface PartyDto {
  id: number
  partyType: PartyType
  code: string
  name: string
  phone: string
  balanceInt: number
  createdAt: string
}

export interface ItemDto {
  id: number
  sku: string
  name: string
  unit: string
  category: string
  trackedByRoll: boolean
  currentQtyInt: number
  minQtyInt: number
  avgCostInt: number | null
  isLowStock: boolean
  createdAt: string
}

export interface StockMovementDto {
  id: number
  itemId: number
  productionOrderId?: number | null
  orderNumber?: string | null
  itemName: string
  sku: string
  movementType: InventoryMovementType
  locationCode?: StockLocationCode | string
  locationName?: string
  toLocationCode?: StockLocationCode | string | null
  toLocationName?: string | null
  ownerType?: OwnerType
  ownerCustomerId?: number | null
  ownerCustomerName?: string | null
  rollNo?: string | null
  deliveryNoteNo?: string
  reason?: string
  qtyInt: number
  unitCostInt: number | null
  /** اسم المستخدم اللي سجّل الحركة. */
  createdByName?: string | null
  createdAt: string
}

export interface StockLocationDto {
  id: number
  code: StockLocationCode | string
  nameAr: string
  department: string | null
  isActive: boolean
}

export interface StockBalanceRowDto {
  id: number
  itemId: number
  sku: string
  itemName: string
  category: string
  unit: string
  trackedByRoll: boolean
  minQtyInt: number
  locationId: number
  locationCode: StockLocationCode | string
  locationName: string
  ownerType: OwnerType
  ownerCustomerId: number | null
  ownerCustomerName: string | null
  qtyInt: number
  avgCostInt: number | null
  valueInt: number | null
  isLowStock: boolean
}

export interface FabricRollDto {
  id: number
  rollNo: string
  itemId: number
  itemName: string
  sku: string
  locationId: number
  locationCode: string
  locationName: string
  ownerType: OwnerType
  ownerCustomerId: number | null
  ownerCustomerName: string | null
  initialQtyInt: number
  qtyInt: number
  weightKgInt: number | null
  colorLot: string
  status: RollStatus
  receivedAt: string
}

export interface ItemDetailDto {
  item: ItemDto
  balances: StockBalanceRowDto[]
  rolls: FabricRollDto[]
  movements: StockMovementDto[]
}

export interface CustomerCustodyRowDto {
  customerId: number
  customerName: string
  itemId: number
  sku: string
  itemName: string
  unit: string
  locationCode: string
  locationName: string
  rollNo: string | null
  qtyInt: number
  receivedAt: string
  daysHeld: number
}

export interface CustodyReconciliationRowDto {
  customerId: number
  customerName: string
  itemId: number
  sku: string
  itemName: string
  unit: string
  receivedInt: number
  usedInt: number
  returnedInt: number
  wasteInt: number
  remainingInt: number
  diffInt: number
  tolerancePct: number
  flagged: boolean
}

export interface UserDto {
  id: number
  username: string
  fullName: string
  role: UserRole
  mustChangePassword: boolean
  isLocked: boolean
  createdAt: string
}

export interface AppSettingDto {
  key: string
  value: string
  unit: string
  min: string | null
  max: string | null
  isExample: boolean
}

/** بيئات منظومة الفاتورة الإلكترونية المصرية (ETA). */
export const EtaEnvironmentSchema = z.enum(['preprod', 'production'])

export const EtaAddressSchema = z.object({
  governate: z.string().trim().max(80).default(''),
  regionCity: z.string().trim().max(80).default(''),
  street: z.string().trim().max(200).default(''),
  buildingNumber: z.string().trim().max(40).default(''),
  postalCode: z.string().trim().max(20).default(''),
  floor: z.string().trim().max(20).default(''),
  room: z.string().trim().max(20).default(''),
  landmark: z.string().trim().max(120).default(''),
  additionalInformation: z.string().trim().max(200).default('')
})

/**
 * إعدادات الربط. `clientSecret` هنا **مدخل فقط** (يُشفّر قبل التخزين)،
 * واللي بيرجع للواجهة هو `EtaConfigDto` من غير أي سر.
 */
export const EtaConfigInputSchema = z.object({
  environment: EtaEnvironmentSchema.default('preprod'),
  clientId: z.string().trim().max(200).default(''),
  clientSecret: z.string().max(500).optional(),
  rin: z.string().trim().max(20).default(''),
  activityCode: z.string().trim().max(10).default(''),
  branchId: z.string().trim().max(10).default('0'),
  companyName: z.string().trim().max(200).default(''),
  address: EtaAddressSchema.optional()
})

export interface EtaConfigDto {
  environment: 'preprod' | 'production'
  clientId: string
  /** موجود ولا لأ — السر نفسه مايترجعش أبدًا للواجهة. */
  hasClientSecret: boolean
  rin: string
  activityCode: string
  branchId: string
  companyName: string
  address: z.infer<typeof EtaAddressSchema>
  /** الإعدادات كافية للمحاولة؟ */
  configured: boolean
}

export interface EtaConnectionTestDto {
  ok: boolean
  environment: 'preprod' | 'production'
  identityUrl: string
  apiUrl: string
  tokenExpiresIn: number | null
  documentTypes: number | null
  invoiceVersion: string | null
  /** رسالة عربية للواجهة، سواء نجح الاتصال أو فشل. */
  message: string
}

export interface BackupLogDto {
  id: number
  filePath: string
  triggerType: string
  integrityOk: boolean
  sizeBytes: number
  createdAt: string
  /** النسخة مشفّرة (AES-256-GCM) ومفتاحها برّه مجلد النسخ. */
  encrypted?: boolean
  /** نسخة تانية على مسار تاني (فلاشة/هارد خارجي)، null لو مفيش مسار تاني مضبوط. */
  secondaryPath?: string | null
  /** نجحت النسخة التانية ولا لأ؛ null يعني مفيش مسار تاني. */
  secondaryOk?: boolean | null
}

/** نوع مشكلة في حالة النسخ الاحتياطي — الواجهة بتترجم الكود. */
export type BackupProblemCode =
  | 'no_backup'
  | 'stale'
  | 'last_failed'
  | 'secondary_missing'
  | 'secondary_failed'
  | 'encryption_off'

export interface BackupProblemDto {
  code: BackupProblemCode
  severity: 'danger' | 'warning' | 'info'
  /** رقم بيتحط في نص الرسالة (أيام مثلاً) */
  value: number | null
}

export interface BackupHealthDto {
  lastBackupAt: string | null
  lastBackupAgeHours: number | null
  lastBackupFilePath: string | null
  lastBackupIntegrityOk: boolean | null
  lastBackupEncrypted: boolean
  alertDays: number
  secondaryFolder: string
  secondaryConfigured: boolean
  lastSecondaryAt: string | null
  lastSecondaryOk: boolean | null
  secondaryCopyCount: number
  encryptionEnabled: boolean
  encryptionKeyExists: boolean
  backupCount: number
  problems: BackupProblemDto[]
}

/** صف في سلة المحذوفات: سجل محذوف حذفاً ناعماً وقابل للاسترجاع. */
export interface RecycleBinRowDto {
  table: string
  tableLabel: string
  recordId: number
  label: string
  code: string | null
  deletedAt: string
}

/** نتيجة فحص سلامة قاعدة البيانات. */
export interface IntegrityCheckDto {
  id: number
  checkedAt: string
  mode: 'quick' | 'full'
  ok: boolean
  message: string
  source: 'startup' | 'manual'
  durationMs: number
}

/** أمر إنتاج جاهز للأرشفة (قديم ومُسلَّم). */
export interface ArchiveCandidateDto {
  id: number
  orderNumber: string
  customerName: string
  department: string
  status: string
  dueDate: string
  qty: number
}

export interface ArchivePreviewDto {
  months: number
  cutoffDate: string
  count: number
  rows: ArchiveCandidateDto[]
  archivedCount: number
}

/** أنواع الاستيراد من Excel المدعومة. */
export type ExcelImportKind = 'parties' | 'items' | 'opening_balances'

export interface ExcelImportErrorDto {
  rowIndex: number
  label: string
  error: string
}

export interface PartyImportRowDto {
  name: string
  phone: string
  taxRegNo: string
  partyRole: 'customer' | 'supplier' | 'both'
  partyType: 'company' | 'individual'
  creditLimitEgp: number
}

export interface ItemImportRowDto {
  sku: string
  name: string
  unit: string
  minQty: number
  maxQty: number
  openingQty: number
  openingUnitCostEgp: number
}

export interface OpeningBalanceImportRowDto {
  partyCode: string
  partyName: string
  balanceEgp: number
  balanceType: 'debit' | 'credit'
  balanceDate: string
}

export interface ExcelImportPreviewDto {
  kind: ExcelImportKind
  fileName: string
  totalRows: number
  validCount: number
  errors: ExcelImportErrorDto[]
  parties: PartyImportRowDto[]
  items: ItemImportRowDto[]
  openingBalances: OpeningBalanceImportRowDto[]
}

export interface ExcelImportCommitResultDto {
  kind: ExcelImportKind
  importedCount: number
  errors: ExcelImportErrorDto[]
}

export interface DashboardKpis {
  openOrdersCount: number
  monthlySalesInt: number
  lowStockCount: number
  customerReceivablesInt: number
}

export interface MonthlySalesPoint {
  month: string
  salesInt: number
}

export interface DepartmentOrderCount {
  department: Department
  count: number
  revenueInt: number
}

export interface LatestOrderRow {
  id: number
  orderNumber: string
  customerName: string
  department: Department
  status: OrderStatus
  /** الكمية المطلوبة في الأمر. */
  qty: number
  /** القطع المسجلة إنتاج على الأمر. */
  producedPieces: number
  totalAmountInt: number
  profitInt: number | null
  createdAt: string
}

export interface LowStockAlertRow {
  id: number
  sku: string
  name: string
  unit: string
  currentQtyInt: number
  minQtyInt: number
}

export interface DashboardData {
  kpis: DashboardKpis
  monthlySales: MonthlySalesPoint[]
  ordersByDepartment: DepartmentOrderCount[]
  latestOrders: LatestOrderRow[]
  lowStockAlerts: LowStockAlertRow[]
  queryDurationMs: number
}

export interface ReportColumn {
  key: string
  labelKey: string
  type: 'text' | 'money' | 'qty' | 'number' | 'date' | 'percent'
}

export type ReportCellValue = string | number | null

export interface ReportResult {
  reportType: ReportType
  columns: ReportColumn[]
  rows: Record<string, ReportCellValue>[]
  totals?: Record<string, ReportCellValue>
  redactedCostFields: boolean
}

export interface ExportResult {
  canceled: boolean
  filePath?: string
}

export type LicenseStatusCode =
  | 'valid'
  | 'grace_period'
  /** نسخة تجريبية على الجهاز من غير ملف ترخيص — بتشتغل أول تشغيل. */
  | 'trial'
  | 'missing'
  | 'expired'
  | 'invalid_signature'
  | 'hardware_mismatch'
  | 'malformed'
  /** السيرفر قال إن الترخيص موقوف — البرنامج شغال في مهلة السماح. */
  | 'suspended_grace'
  /** انتهت مهلة السماح بعد الإيقاف — البرنامج بيقفل. */
  | 'suspended'
  /** الجهاز بقاله مدة طويلة من غير اتصال بالسيرفر — تنبيه، والبرنامج شغال. */
  | 'offline_warning'
  /** خلصت مهلة الأوفلاين — البرنامج شغال قراءة فقط لحد ما يتأكد من السيرفر. */
  | 'offline_limited'

/** تشخيص قراءة الترخيص المدموج — بيتعرض في شاشة التفعيل عند أي فشل. */
export interface LicenseDiagnostics {
  licensePath: string
  alreadyInstalled: boolean
  attempts: Array<{ dir: string; file: string; found: boolean; outcome: string; status?: string }>
  searchDirs: string[]
  resourcesPath: string | null
  execPath: string
  portableDir: string | null
  isPackaged: boolean
  platform: string
  checkedAt: string
}

export interface LicenseStatus {
  status: LicenseStatusCode
  allowed: boolean
  machineFingerprint: string
  customerName?: string
  expiresAt?: string
  graceDaysRemaining?: number
  /** أيام النسخة التجريبية الباقية (لما status = trial). */
  trialDaysRemaining?: number
  /** البرنامج في وضع القراءة فقط (مفيش إدخال جديد) لحد ما الترخيص يتأكد. */
  readOnly?: boolean
  /** الميزات المسموحة للترخيص ده (بترجع من السيرفر في النبضة). */
  features?: LicenseFeature[]
  messageKey: string
}

/** مفاتيح الميزات اللي السيرفر بيقولها في النبضة. */
export type LicenseFeature = 'reports_export' | 'cloud_backup' | 'eta'

export const ALL_LICENSE_FEATURES: LicenseFeature[] = ['reports_export', 'cloud_backup', 'eta']

/** أسباب فشل التفعيل بكود — الواجهة بتترجمها لرسالة عربية. */
export type LicenseActivationError =
  | 'invalid_code'
  | 'device_limit'
  /** الكود مقفول على بصمة جهاز تانية. */
  | 'fingerprint_mismatch'
  | 'suspended'
  | 'revoked'
  | 'expired'
  | 'rate_limited'
  | 'network'
  | 'server_error'
  | 'not_configured'
  | 'malformed_response'

/** خطة في كتالوج الأسعار اللي جاي من السيرفر. */
export interface LicensePlanInfo {
  /** daily | monthly | quarterly | yearly | perpetual */
  key: string
  nameAr: string
  days: number | null
  price: number
}

export interface LicensePlansInfo {
  plans: LicensePlanInfo[]
  currency: string
  vatRate: number
  fetchedAt: string
  /** true لو دي أرقام محفوظة لأن السيرفر مش متاح. */
  stale: boolean
}

export interface LicenseActivationResult {
  ok: boolean
  status?: LicenseStatus
  error?: LicenseActivationError
}

export interface UpdateResult {
  success: boolean
  backupPath: string
  appliedMigrations: number
  rolledBack: boolean
  error?: string
}

export interface AppSessionInfo {
  userId: number
  username: string
  fullName: string
  role: UserRole
  mustChangePassword: boolean
  appVersion: string
  dbPath: string
  lastBackupAt: string | null
  /** الجلسة مقفولة بعد خمول — الشاشة لازم تطلب كلمة السر تاني. */
  locked?: boolean
}

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'leave'

export const BatchSaveDailyAttendanceSchema = z.object({
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  entries: z.array(
    z.object({
      employeeId: z.number().int().positive(),
      status: z.enum(['present', 'late', 'absent', 'leave']),
      checkIn: z.string().max(10).default(''),
      checkOut: z.string().max(10).default(''),
      lateMinutes: z.number().int().min(0).max(1440).default(0),
      overtimeHours: z.number().min(0).max(24).default(0),
      deductionAmount: z.number().min(0).default(0),
      notes: z.string().max(250).default('')
    })
  )
})

export const ExportHrMonthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  format: z.enum(['excel', 'pdf'])
})

export const PrintPaySlipSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  employeeId: z.number().int().positive()
})

export interface HrDailyAttendanceDto {
  employeeId: number
  employeeCode: string
  employeeName: string
  department: Department
  workDate: string
  status: AttendanceStatus
  checkIn: string
  checkOut: string
  lateMinutes: number
  earlyLeaveMinutes: number
  shiftId: number | null
  overtimeHours: number
  deductionAmountInt: number | null
  notes: string
}

export interface HrMonthlyAttendanceSummaryDto {
  employeeId: number
  employeeCode: string
  employeeName: string
  department: Department
  presentDays: number
  lateDays: number
  absentDays: number
  leaveDays: number
  totalLateMinutes: number
  totalEarlyLeaveMinutes: number
  totalOvertimeHours: number
  totalDeductionsInt: number | null
  advanceAmountInt: number | null
}

export interface StyleBomLineDto {
  id: number
  styleVersionId: number
  groupName: BomGroup
  itemId: number
  itemSku: string
  itemName: string
  unit: string
  avgCostInt: number | null
  qtyPerPieceInt: number
  sizeVariations: Record<string, number>
  wastePct: number
  sourceDefault: OwnerType
}

export interface SewingOperationDto {
  id: number
  code: string
  name: string
  samMinutes: number
  skillLevel: SkillLevel
  pieceRateInt: number | null
}

export interface StyleVersionDto {
  id: number
  styleId: number
  versionNo: string
  notes: string
  attachments: string[]
  isActive: boolean
  bomLines: StyleBomLineDto[]
  routing: Array<SewingOperationDto & { stepOrder: number }>
}

export interface StyleDto {
  id: number
  code: string
  name: string
  sizes: string[]
  colors: string[]
  versions: StyleVersionDto[]
}

export interface SewingMaterialRequirementDto {
  itemId: number
  sku: string
  itemName: string
  unit: string
  groupName: BomGroup
  source: OwnerType
  requiredQtyInt: number
  wastePct: number
  totalWithWasteInt: number
  issuedQtyInt: number
  availableInSewingInt: number
  shortageInt: number
  shortageStatus: 'ok' | 'suggest_transfer_or_purchase' | 'waiting_customer_fabric'
  avgCostInt: number | null
}

export interface SewingMatrixCostPreviewDto {
  totalQty: number
  materialCostInt: number | null
  laborCostInt: number | null
  overheadCostInt: number | null
  estimatedCostInt: number | null
  vatAmountInt: number | null
  sellingPriceInt: number
  profitInt: number | null
  profitMarginPctInt: number | null
  requirements: SewingMaterialRequirementDto[]
}

export interface SewingOrderDetailDto {
  order: ProductionOrderDto
  mode: SewingMode
  styleName: string
  versionNo: string
  matrix: Array<{ size: string; color: string; qty: number }>
  materials: SewingMaterialRequirementDto[]
  hasActualData: boolean
  actualCostDisplay: number | null
  estimatedSnapshotJson: string
}

export interface SewingDefectReasonDto {
  id: number
  code: string
  nameAr: string
  isActive: boolean
}

export interface SewingStageBalanceDto {
  stage: SewingStage
  inQty: number
  goodQty: number
  defectQty: number
  reworkOutQty: number
  remainingQty: number
}

export interface SewingStageEntryResultDto {
  id: number
  wageInt: number | null
  shiftWarning: string | null
  progressPct: number
}

export interface SewingPackingCartonDto {
  id: number
  cartonNo: string
  size: string
  color: string
  qty: number
  netWeightKgInt: number
}

export interface SewingWorkerOrderCardDto {
  orderNumber: string
  customerName: string
  styleName: string
  versionNo: string
  mode: SewingMode
  startDate: string
  dueDate: string
  totalQty: number
  matrix: Array<{ size: string; color: string; qty: number }>
  routing: Array<{ stepOrder: number; code: string; name: string; samMinutes: number }>
  notes: string
}

export interface SewingShopFloorSnapshotDto {
  orderId: number
  orderNumber: string
  mode: SewingMode
  orderedQty: number
  totalCutQty: number
  cutVariance: number
  totalMetersConsumedInt: number
  actualMetersPerPieceInt: number
  progressPct: number
  defectCount: number
  defectRatePct: number
  defectThresholdAlert: boolean
  stages: SewingStageBalanceDto[]
  cartons: SewingPackingCartonDto[]
  totalPackedQty: number
  totalDeliveredQty: number
}

export const SaveSilkInkTypeSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(100),
  itemId: z.number().int().positive().nullable().optional(),
  fallbackPricePerKg: z.number().min(0),
  additivePct: z.number().min(0).max(100).default(0),
  defaultDefectPct: z.number().min(0).max(50).default(3),
  isSpecialInk: z.boolean().default(false)
})

export const SaveSilkInkDepositSchema = z.object({
  id: z.number().int().positive().optional(),
  inkTypeId: z.number().int().positive(),
  meshCount: z.number().int().positive(),
  fabricType: z.string().min(1).max(40),
  gramsPerCm2: z.number().positive(),
  source: z.string().min(1).max(60).default('calibration'),
  calibratedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(250).default('')
})

export const SaveSilkPressRateSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(30),
  pressType: z.enum(['manual_carousel', 'automatic']),
  name: z.string().min(2).max(100),
  colorCount: z.number().int().positive().max(16),
  piecesPerHour: z.number().int().positive(),
  setupMinutesPerScreen: z.number().int().min(0).default(15),
  machineCostPerHour: z.number().min(0).default(0),
  crewSize: z.number().int().positive().default(2)
})

export const SaveSilkScreenSchema = z.object({
  id: z.number().int().positive().optional(),
  meshCount: z.number().int().positive(),
  frameSize: z.string().min(1).max(40),
  linkedDesign: z.string().max(120).default(''),
  maxUses: z.number().int().positive().default(50),
  status: z.enum(['active', 'reclaim', 'retired']).default('active'),
  location: z.string().max(60).default('SILKSCREEN'),
  frameCost: z.number().min(0).default(0),
  meshCost: z.number().min(0).default(0),
  emulsionCost: z.number().min(0).default(0),
  filmCost: z.number().min(0).default(0),
  chemicalCost: z.number().min(0).default(0),
  prepMinutes: z.number().int().min(0).default(30)
})

export const SaveSilkColorRecipeSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(100),
  notes: z.string().max(250).default(''),
  components: z
    .array(
      z.object({
        inkTypeId: z.number().int().positive(),
        ratioPct: z.number().positive().max(100)
      })
    )
    .min(1)
})

export const SilkCalculatorPreviewSchema = z.object({
  goodQty: z.number().int().positive(),
  fabricType: z.string().min(1).max(40),
  pressType: z.enum(['manual_carousel', 'automatic']),
  blanksSource: z.enum(['own', 'customer']),
  blankItemId: z.number().int().positive().nullable().optional(),
  isRush: z.boolean().default(false),
  defectRatePctOverride: z.number().min(0).max(99).nullable().optional(),
  inkPricePerKgOverride: z.number().min(0).nullable().optional(),
  piecesPerHourOverride: z.number().positive().nullable().optional(),
  sellingPricePerPiece: z.number().min(0),
  colors: z
    .array(
      z.object({
        name: z.string().min(1),
        isUnderbase: z.boolean().default(false),
        inkTypeId: z.number().int().positive().nullable().optional(),
        recipeId: z.number().int().positive().nullable().optional(),
        areaCm2: z.number().positive(),
        coveragePct: z.number().min(0).max(100),
        meshCount: z.number().int().positive(),
        screenMode: z.enum(['new', 'reuse']),
        screenId: z.number().int().positive().nullable().optional(),
        garmentColor: z.string().max(40).optional(),
        garmentHex: z.string().max(20).optional()
      })
    )
    .min(1)
})

export interface SilkInkTypeDto {
  id: number
  code: string
  name: string
  itemId: number | null
  itemName: string | null
  effectivePricePerKgInt: number
  additivePct: number
  defaultDefectPct: number
  isSpecialInk: boolean
  isExample: boolean
}

export interface SilkInkDepositDto {
  id: number
  inkTypeId: number
  inkName: string
  meshCount: number
  fabricType: string
  gramsPerCm2: number
  source: string
  calibratedAt: string
  notes: string
  isExample: boolean
}

export interface SilkPressRateDto {
  id: number
  code: string
  pressType: 'manual_carousel' | 'automatic'
  name: string
  colorCount: number
  piecesPerHour: number
  setupMinutesPerScreen: number
  machineCostPerHourInt: number
  crewSize: number
  isExample: boolean
}

export interface SilkScreenDto {
  id: number
  code: string
  meshCount: number
  frameSize: string
  linkedDesign: string
  useCount: number
  maxUses: number
  status: 'active' | 'reclaim' | 'retired'
  location: string
  frameCostInt: number
  meshCostInt: number
  emulsionCostInt: number
  filmCostInt: number
  chemicalCostInt: number
  prepMinutes: number
}

export interface SilkColorRecipeDto {
  id: number
  code: string
  name: string
  notes: string
  derivedCostPerKgInt: number
  components: Array<{ inkTypeId: number; inkName: string; ratioPct: number }>
}

export interface SilkCalculatorPreviewDto {
  goodQty: number
  grossQty: number
  spoiledQty: number
  fixedCostInt: number | null
  variableCostInt: number | null
  estimatedCostInt: number | null
  costPerGoodPieceInt: number | null
  setupCostPerPieceInt: number | null
  customerBlankClaimQty: number
  breakEvenPiecesAtPrice: number | null
  sellingPriceInt: number
  profitInt: number | null
  profitMarginPctInt: number | null
  detailedLines: Array<{
    category: string
    description: string
    isFixed: boolean
    estimatedInt: number | null
    formulaExplanation: string
  }>
  costCurve: Array<{
    qty: number
    grossQty: number
    totalCostInt: number | null
    costPerGoodPieceInt: number | null
    fixedPerPieceInt: number | null
    variablePerPieceInt: number | null
  }>
}

export const CreateSilkOrderV2Schema = z.object({
  sourceType: z.enum(['internal_sewing', 'external']),
  sewingOrderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive(),
  productName: z.string().min(1).max(120),
  designName: z.string().min(1).max(120),
  positionsText: z.string().max(200).default('صدر'),
  pressType: z.enum(['manual_carousel', 'automatic']),
  fabricType: z.string().min(1).max(40),
  priority: z.enum(['normal', 'urgent', 'critical']).default('normal'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  designImagePath: z.string().max(300).default(''),
  /** بصمة نسخة التصميم اللي جوّه البرنامج (حل 5). */
  designImageHash: z.string().max(80).optional(),
  designImageBytes: z.number().int().min(0).optional(),
  artworkFilePath: z.string().max(300).optional(),
  designVersion: z.string().max(20).default('v1'),
  customerApproved: z.boolean().default(false),
  curingTempC: z.number().int().min(50).max(300).optional(),
  curingTimeSec: z.number().int().min(5).max(600).optional(),
  squeegeeNotes: z.string().max(200).optional(),
  isRush: z.boolean().default(false),
  sellingPricePerPiece: z.number().min(0),
  approveImmediately: z.boolean().default(false),
  matrix: z
    .array(
      z.object({
        size: z.string().min(1),
        garmentColor: z.string().min(1),
        garmentHex: z.string().max(20).optional(),
        rollBoxRef: z.string().max(80).optional(),
        qty: z.number().int().positive(),
        blanksSource: z.enum(['own', 'customer']),
        blankItemId: z.number().int().positive().nullable().optional()
      })
    )
    .min(1),
  positions: z
    .array(
      z.object({
        positionType: z.enum(['front', 'back', 'sleeve', 'pocket', 'hem']),
        widthCm: z.number().positive(),
        heightCm: z.number().positive(),
        offsetFromCollarCm: z.number().min(0),
        offsetFromCenterCm: z.number(),
        referencePoint: z.string().max(40).default('collar'),
        perSizeOverridesJson: z.string().max(1000).optional(),
        rotationDeg: z.number().int().min(-180).max(180).optional(),
        notes: z.string().max(200).optional()
      })
    )
    .optional(),
  colors: z
    .array(
      z.object({
        colorName: z.string().min(1),
        hexCode: z.string().max(20).optional(),
        pantoneCode: z.string().max(40).optional(),
        isUnderbase: z.boolean().default(false),
        inkTypeId: z.number().int().positive().nullable().optional(),
        recipeId: z.number().int().positive().nullable().optional(),
        meshCount: z.number().int().positive(),
        areaCm2: z.number().positive(),
        coveragePct: z.number().min(0).max(100),
        screenId: z.number().int().positive().nullable().optional(),
        screenMode: z.enum(['new', 'reuse']),
        flashAfter: z.boolean().optional(),
        notes: z.string().max(200).optional(),
        /** لون الخامة اللي اللون ده بيتطبع عليه */
        garmentColor: z.string().max(40).optional(),
        garmentHex: z.string().max(20).optional()
      })
    )
    .min(1)
})

export const TransitionSilkOrderSchema = z.object({
  orderId: z.number().int().positive(),
  nextStatus: z.enum(['draft', 'approved', 'in_progress', 'completed', 'delivered', 'cancelled']),
  reason: z.string().max(300).default('')
})

export const CreateSilkQuotationSchema = z.object({
  customerId: z.number().int().positive(),
  quoteDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  designName: z.string().min(1).max(120),
  productName: z.string().max(120).optional(),
  colorCount: z.number().int().min(0).max(20).optional(),
  qty: z.number().int().positive(),
  unitPriceEgp: z.number().positive(),
  notes: z.string().max(500).optional(),
  vatRatePct: z.number().min(0).max(100).optional(),
  orderPayload: z.unknown().optional()
})

export const SetSilkQuotationStatusSchema = z.object({
  quotationId: z.number().int().positive(),
  status: z.enum(['draft', 'sent', 'accepted', 'rejected']),
  reason: z.string().max(300).optional()
})

export const SilkQuotationIdSchema = z.object({ quotationId: z.number().int().positive() })

export const IssueSilkInvoiceSchema = z.object({
  productionOrderId: z.number().int().positive(),
  vatRatePct: z.number().min(0).max(100).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
})

export const QuoteConversionStatsSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
})

/** بحث وفلترة وصفحات في أوامر السلك سكرين (حل 13). */
export const SearchSilkOrdersSchema = z.object({
  search: z.string().max(120).optional(),
  status: z
    .enum(['draft', 'approved', 'in_progress', 'completed', 'delivered', 'cancelled', 'all'])
    .optional(),
  customerId: z.number().int().positive().nullable().optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  page: z.number().int().min(1).max(100000).optional(),
  pageSize: z.number().int().min(1).max(200).optional()
})

/** تكرار أمر من أمر قديم (حل 19). */
export const DuplicateSilkOrderSchema = z.object({
  sourceOrderId: z.number().int().positive(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  approveImmediately: z.boolean().optional()
})

/** سجل صيانة ماكينات السلك سكرين (حل 23). */
export const SILK_MACHINE_TYPE_VALUES = ['squeegee', 'press', 'flash_dryer', 'other'] as const
export const SILK_MAINT_TYPE_VALUES = [
  'clean',
  'lubricate',
  'blade_replace',
  'screen_repair',
  'heating_check',
  'other'
] as const

export const RecordSilkMaintenanceSchema = z.object({
  machineType: z.enum(SILK_MACHINE_TYPE_VALUES),
  machineName: z.string().max(80).optional(),
  maintType: z.enum(SILK_MAINT_TYPE_VALUES),
  maintDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  costEgp: z.number().min(0).max(10_000_000),
  notes: z.string().max(300).optional()
})

export const SilkMaintenanceFilterSchema = z.object({
  machineType: z.enum(SILK_MACHINE_TYPE_VALUES).optional()
})

/** مشاركة أمر/عرض سعر السلك سكرين على واتساب (حل 30). */
export const ShareSilkOrderSchema = z.object({
  orderId: z.number().int().positive(),
  /** pdf: يصدّر أمر التشغيل PDF الأول وبعدين يفتح واتساب. */
  mode: z.enum(['message', 'pdf']).default('message'),
  /** نص معدّل من المستخدم قبل الإرسال — لو فاضي بيتبني من الأمر. */
  text: z.string().max(2000).optional()
})

export const IssueSilkMaterialSchema = z.object({
  orderId: z.number().int().positive(),
  matrixId: z.number().int().positive().nullable().optional(),
  itemId: z.number().int().positive(),
  ownerType: z.enum(['own', 'customer']),
  qty: z.number().positive(),
  reason: z.string().max(300).default('')
})

export const RecordSilkStageLogSchema = z.object({
  productionOrderId: z.number().int().positive(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shiftName: z.string().max(30).default('صباحي'),
  /** الماكينة (ساقية/مكبس) — فاضية = غير مسجل. */
  machineName: z.string().max(60).optional(),
  employeeId: z.number().int().positive(),
  goodQty: z.number().int().min(0),
  defectQty: z.number().int().min(0).default(0),
  setupMinutes: z.number().int().min(0).default(0),
  printMinutes: z.number().int().min(0).default(0),
  cureMinutes: z.number().int().min(0).default(0),
  finishingMinutes: z.number().int().min(0).default(0),
  orderColorId: z.number().int().positive().nullable().optional(),
  inkOutG: z.number().int().min(0).default(0),
  inkReturnedG: z.number().int().min(0).default(0),
  spoiledOwnQty: z.number().int().min(0).default(0),
  spoiledCustomerQty: z.number().int().min(0).default(0),
  /** سبب العيب من القائمة الثابتة (حل 16) — إلزامي لو فيه عيوب. */
  defectReasonId: z.number().int().positive().nullable().optional(),
  defectReason: z.string().max(250).default(''),
  /** أجر القطعة المسجّل على السطر (حل 17) — بيتبعت كعدد صحيح مُقاس ×10000. */
  pieceRateInt: z.number().int().min(0).default(0)
})

/** سبب عيب سلك سكرين (حل 16). */
export const SaveSilkDefectReasonSchema = z.object({
  id: z.number().int().positive().nullable().optional(),
  code: z.string().min(2).max(12),
  nameAr: z.string().min(2).max(120),
  isActive: z.boolean().optional()
})

/** مسح كارت الأمر (حل 20). */
export const ScanOrderCodeSchema = z.object({ code: z.string().min(1).max(60) })

/** ربط نسخة تصميم بأمر (حل 5). */
export const SilkOrderIdOnlySchema = z.object({ orderId: z.number().int().positive() })

/** مسودة فورم (حل 2). */
export const SaveFormDraftSchema = z.object({
  scope: z.string().min(1).max(64),
  payload: z.unknown()
})
export const FormDraftScopeSchema = z.object({ scope: z.string().min(1).max(64) })

export const RecordSilkInkBatchSchema = z.object({
  productionOrderId: z.number().int().positive(),
  recipeId: z.number().int().positive().nullable().optional(),
  inkTypeId: z.number().int().positive().nullable().optional(),
  mixDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  batchWeightG: z.number().int().positive(),
  notes: z.string().max(250).default('')
})

export const CloseSilkInkBatchSchema = z.object({
  batchId: z.number().int().positive(),
  leftoverG: z.number().int().min(0),
  leftoverAction: z.enum(['return_to_stock', 'scrapped'])
})

export const ApplySilkCalibrationSchema = z.object({
  inkTypeId: z.number().int().positive(),
  meshCount: z.number().int().positive(),
  fabricType: z.string().min(1),
  suggestedDepositGPerCm2: z.number().positive(),
  suggestedDefectPct: z.number().min(0).max(100),
  suggestedPiecesPerHour: z.number().int().positive(),
  sampleSize: z.number().int().positive()
})

export interface SilkOrderSummaryDto {
  id: number
  orderNumber: string
  customerId: number
  customerName: string
  status: string
  startDate: string
  dueDate: string
  qty: number
  estimatedCostInt: number | null
  actualCostInt: number | null
  sellingPriceInt: number | null
  profitInt: number | null
  profitMarginPctInt: number | null
  designName: string
  sourceType: 'internal_sewing' | 'external'
  priority: 'normal' | 'urgent' | 'critical'
  hasActualData: boolean
  /** الكمية اللي بتتحاسب عليها الفاتورة (المطبوع لو > 0 وإلا المطلوب). */
  billableQty?: number
  totalDueInt?: number
  paidInt?: number
  remainingInt?: number
  /** حالة السداد الثلاثية على أمر الطباعة. */
  paymentStatus?: 'unpaid' | 'partial' | 'paid'
}

export interface SilkOrderDetailV2Dto extends SilkOrderSummaryDto {
  sewingOrderId: number | null
  productName: string
  positionsText: string
  pressType: 'manual_carousel' | 'automatic'
  fabricType: string
  designImagePath: string
  designVersion: string
  customerApproved: boolean
  approvalLocked: boolean
  estimatedSnapshotJson: string
  cancelReason: string
  matrix: Array<{
    id: number
    size: string
    garmentColor: string
    qty: number
    blanksSource: 'own' | 'customer'
    blankItemId: number | null
    issuedQty: number
  }>
  colors: Array<{
    id: number
    sortOrder: number
    colorName: string
    isUnderbase: boolean
    inkTypeId: number | null
    recipeId: number | null
    meshCount: number
    areaCm2: number
    coveragePct: number
    screenId: number | null
    screenMode: string
    plannedInkG: number
  }>
  notes: Array<{ id: number; noteText: string; createdAt: string }>
}

export interface SilkShopFloorSnapshotDto {
  orderId: number
  orderNumber: string
  blanksIn: number
  goodQty: number
  defectQty: number
  remainingQty: number
  totalMinutes: number
  netInkG: number
  colorConsumption: Array<{
    id: number
    colorName: string
    plannedInkG: number
    actualInkG: number
  }>
  batches: Array<{
    id: number
    recipeId: number | null
    inkTypeId: number | null
    mixDate: string
    batchWeightG: number
    leftoverG: number
    leftoverAction: string
    notes: string
  }>
  /** توزيع العيوب على أسبابها (حل 16). */
  defectsByReason: import('@main/modules/silkscreen/defects').SilkDefectBreakdownRow[]
}

export interface SilkVarianceRowDto {
  metric: 'ink_g' | 'minutes' | 'blanks' | 'waste_pcs'
  label: string
  estimated: number
  actual: number
  variancePct: number
  status: 'green' | 'orange' | 'red'
}

export interface SilkCalibrationSuggestionDto {
  inkTypeId: number
  inkName: string
  meshCount: number
  fabricType: string
  sampleSize: number
  currentDepositGPerCm2: number
  suggestedDepositGPerCm2: number
  suggestedDefectPct: number
  suggestedPiecesPerHour: number
}

export interface SilkTechnicianPrintSheetDto {
  orderId: number
  orderNumber: string
  orderDate: string
  dueDate: string
  priority: 'normal' | 'urgent' | 'critical'
  sourceType: 'internal_sewing' | 'external'
  customerName: string
  showCustomerName: boolean
  pressType: string
  productName: string
  fabricType: string
  designName: string
  designVersion: string
  designImagePath: string
  artworkFilePath: string
  designThumbnailDataUrl: string | null
  customerApproved: boolean
  customerApprovedAt: string
  goodQty: number
  grossQty: number
  curingTempC: number
  curingTimeSec: number
  squeegeeNotes: string
  copies: number
  printCount: number
  code128Svg: string
  missingWarnings: string[]
  matrix: Array<{
    size: string
    garmentColor: string
    garmentHex: string
    qty: number
    blanksSource: 'own' | 'customer'
    rollBoxRef: string
  }>
  positions: Array<{
    id: number
    positionType: string
    widthCm: number
    heightCm: number
    offsetFromCollarCm: number
    offsetFromCenterCm: number
    referencePoint: string
    perSizeOverrides: Record<string, { widthCm?: number; heightCm?: number; offsetFromCollarCm?: number }>
    rotationDeg: number
    notes: string
    diagramSvg: string
  }>
  colors: Array<{
    id: number
    positionId: number | null
    sequence: number
    colorName: string
    hexCode: string
    pantoneCode: string
    isUnderbase: boolean
    inkTypeName: string
    recipeName: string
    meshCount: number
    screenCode: string
    screenMode: string
    coveragePct: number
    flashAfter: boolean
    notes: string
  }>
  technicianNotes: string[]
}

export const SaveDtfPrinterSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(100),
  printableWidthCm: z.number().int().positive(),
  speedDraftM2Hr: z.number().positive(),
  speedNormalM2Hr: z.number().positive(),
  speedHighM2Hr: z.number().positive(),
  whiteInkMode: z.boolean().default(true),
  electricityKw: z.number().min(0),
  electricityTariff: z.number().min(0),
  purchaseCost: z.number().min(0),
  lifeHours: z.number().int().positive(),
  headCost: z.number().min(0),
  headLifeM2: z.number().int().positive(),
  monthlyMaint: z.number().min(0),
  monthlyHours: z.number().int().positive(),
  wasteInkMlPerJob: z.number().int().min(0)
})

export const SaveDtfConsumptionRateSchema = z.object({
  qualityMode: z.enum(['draft', 'normal', 'high']),
  cmykMlPerM2: z.number().positive(),
  whiteMlPerM2: z.number().min(0),
  powderGPerM2: z.number().positive(),
  defaultWhiteCoveragePct: z.number().min(0).max(100),
  inkLossPct: z.number().min(0).max(100),
  powderLossPct: z.number().min(0).max(100),
  source: z.string().min(1).max(60).default('calibration'),
  calibratedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(250).default('')
})

export const DtfPreviewV2Schema = z.object({
  printerId: z.number().int().positive().nullable().optional(),
  qualityMode: z.enum(['draft', 'normal', 'high']),
  whiteCoveragePct: z.number().min(0).max(100).nullable().optional(),
  includePressing: z.boolean().default(false),
  blanksSource: z.enum(['own', 'customer']).default('customer'),
  blankItemId: z.number().int().positive().nullable().optional(),
  isRush: z.boolean().default(false),
  isSpecialFilm: z.boolean().default(false),
  sellingPriceTotal: z.number().min(0),
  designs: z
    .array(
      z.object({
        designKey: z.string().min(1),
        orderRef: z.string().min(1),
        name: z.string().min(1),
        widthCm: z.number().positive(),
        heightCm: z.number().positive(),
        qty: z.number().int().positive(),
        allowRotation: z.boolean().default(true)
      })
    )
    .min(1)
})

export interface DtfPreviewV2Dto {
  totalTransfers: number
  netFilmLengthM: number
  grossFilmLengthM: number
  printedAreaM2: number
  overallEfficiencyPct: number
  svgMarkup: string
  sheetsCount: number
  fixedCostInt: number | null
  variableCostInt: number | null
  estimatedCostInt: number | null
  costPerMeterInt: number | null
  costPerTransferInt: number | null
  costPerPressedPieceInt: number | null
  costPerCm2Int: number | null
  efficiencyWhatIfAt85PctTransferInt: number | null
  customerBlankClaimQty: number
  sellingPriceInt: number
  profitInt: number | null
  profitMarginPctInt: number | null
  orderAllocations: Array<{
    orderRef: string
    shareFraction: number
    allocatedCostInt: number | null
  }>
  detailedLines: Array<{
    category: string
    description: string
    isFixed: boolean
    estimatedInt: number | null
    formulaExplanation: string
  }>
  costCurve: Array<{
    meters: number
    totalCostInt: number | null
    costPerMeterInt: number | null
  }>
}

export const CreateDtfOrderV2Schema = z.object({
  serviceType: z.enum(['film_only', 'pressing']),
  sourceType: z.enum(['internal_sewing', 'external']),
  sewingOrderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive(),
  jobName: z.string().min(1).max(120),
  printerId: z.number().int().positive().nullable().optional(),
  qualityMode: z.enum(['draft', 'normal', 'high']),
  whiteInkMode: z.boolean().default(true),
  priority: z.enum(['normal', 'urgent', 'critical']).default('normal'),
  shiftName: z.string().max(30).default('صباحي'),
  supervisorName: z.string().max(80).default(''),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isRush: z.boolean().default(false),
  isSpecialFilm: z.boolean().default(false),
  sellingPriceTotal: z.number().min(0),
  approveImmediately: z.boolean().default(false),
  pressTempC: z.number().int().optional(),
  pressSeconds: z.number().int().optional(),
  pressPressure: z.string().optional(),
  designs: z
    .array(
      z.object({
        designName: z.string().min(1),
        imagePath: z.string().default(''),
        widthCm: z.number().positive(),
        heightCm: z.number().positive(),
        qty: z.number().int().positive(),
        allowRotation: z.boolean().default(true),
        customerApproved: z.boolean().default(false),
        notes: z.string().default('')
      })
    )
    .min(1),
  garments: z
    .array(
      z.object({
        garmentType: z.string().min(1),
        fabricType: z.string().min(1),
        size: z.string().min(1),
        garmentColor: z.string().min(1),
        garmentHex: z.string().optional(),
        qty: z.number().int().positive(),
        blanksSource: z.enum(['own', 'customer']),
        blankItemId: z.number().int().positive().nullable().optional()
      })
    )
    .optional()
})

export const TransitionDtfOrderSchema = z.object({
  orderId: z.number().int().positive(),
  nextStatus: z.enum(['draft', 'approved', 'in_progress', 'completed', 'delivered', 'cancelled']),
  reason: z.string().max(300).default('')
})

export const CreateDtfSheetSchema = z.object({
  orderIds: z.array(z.number().int().positive()).min(1),
  rollItemId: z.number().int().positive().nullable().optional(),
  rollId: z.number().int().positive().nullable().optional(),
  printerId: z.number().int().positive().nullable().optional(),
  qualityMode: z.enum(['draft', 'normal', 'high']).default('normal')
})

export const RecordDtfSheetLogSchema = z.object({
  sheetId: z.number().int().positive(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** وردية سطر التشغيل — فاضية = بتتحسب من وقت التسجيل. */
  shiftName: z.string().max(30).optional(),
  employeeId: z.number().int().positive(),
  startTime: z.string().max(10).default(''),
  endTime: z.string().max(10).default(''),
  metersPrinted: z.number().min(0),
  metersSpoiled: z.number().min(0).default(0),
  spoilReason: z.string().max(250).default(''),
  cmykInkMl: z.number().int().min(0).default(0),
  whiteInkMl: z.number().int().min(0).default(0),
  powderOutG: z.number().int().min(0).default(0),
  powderReturnedG: z.number().int().min(0).default(0),
  curingMinutes: z.number().int().min(0).default(0),
  pressedGoodQty: z.number().int().min(0).default(0),
  pressedDefectQty: z.number().int().min(0).default(0),
  spoiledOwnGarments: z.number().int().min(0).default(0),
  spoiledCustGarments: z.number().int().min(0).default(0)
})

export const RecordDtfMaintenanceSchema = z.object({
  printerId: z.number().int().positive(),
  maintType: z.enum(['head_clean', 'head_replace', 'white_ink_maint']),
  maintDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cost: z.number().min(0).default(0),
  metersSinceLast: z.number().min(0).default(0),
  notes: z.string().max(250).default('')
})

export const ApplyDtfCalibrationSchema = z.object({
  qualityMode: z.enum(['draft', 'normal', 'high']),
  sampleSize: z.number().int().positive(),
  suggestedCmykMlPerM2: z.number().positive(),
  suggestedWhiteMlPerM2: z.number().min(0),
  suggestedPowderGPerM2: z.number().positive(),
  suggestedSpeedM2Hr: z.number().positive(),
  suggestedDefectPct: z.number().min(0).max(100)
})

export interface DtfTechnicianSheetDto {
  orderId: number
  orderNumber: string
  orderDate: string
  dueDate: string
  priority: 'normal' | 'urgent' | 'critical'
  serviceType: 'film_only' | 'pressing'
  sourceType: 'internal_sewing' | 'external'
  customerName: string
  jobName: string
  printerName: string
  qualityMode: string
  whiteInkMode: boolean
  shiftName: string
  supervisorName: string
  sheetNumber: string
  rollWidthCm: number
  plannedLengthM: number
  pressTempC: number
  pressSeconds: number
  pressPressure: string
  printCount: number
  code128Svg: string
  layoutSvg: string
  missingWarnings: string[]
  designs: Array<{
    designName: string
    imagePath: string
    thumbnailDataUrl: string | null
    widthCm: number
    heightCm: number
    qty: number
    orderRef: string
    customerApproved: boolean
    notes: string
  }>
  garments: Array<{
    garmentType: string
    fabricType: string
    size: string
    garmentColor: string
    garmentHex: string
    qty: number
    blanksSource: 'own' | 'customer'
  }>
}

export const SaveDtfPricingTierSchema = z.object({
  id: z.number().int().positive().optional(),
  tierKind: z.enum(['by_meter', 'by_transfer_band', 'by_pressed_piece']),
  name: z.string().min(2).max(100),
  rollWidthCm: z.number().int().positive(),
  minQtyOrCm2: z.number().int().min(0),
  maxQtyOrCm2: z.number().int().positive(),
  unitPrice: z.number().min(0)
})

export const DtfCommercialPriceSchema = z.object({
  customerId: z.number().int().positive().nullable().optional(),
  pricingMode: z.enum(['by_meter', 'by_transfer_band', 'by_pressed_piece']),
  qualityMode: z.enum(['draft', 'normal', 'high']),
  rollWidthCm: z.number().int().positive().default(60),
  isRush: z.boolean().default(false),
  isSpecialFilm: z.boolean().default(false),
  includeSetupFee: z.boolean().default(true),
  manualTotalPrice: z.number().min(0).nullable().optional(),
  designs: z
    .array(
      z.object({
        designName: z.string().min(1),
        widthCm: z.number().positive(),
        heightCm: z.number().positive(),
        qty: z.number().int().positive()
      })
    )
    .min(1)
})

export const CreateDtfQuotationSchema = z.object({
  customerId: z.number().int().positive(),
  quoteDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().max(300).default(''),
  lines: z
    .array(
      z.object({
        description: z.string().min(1),
        pricingRequest: DtfCommercialPriceSchema
      })
    )
    .min(1)
})

export const DtfReportKindSchema = z.enum([
  'order_profit',
  'profit_per_meter_customer',
  'packing_efficiency',
  'ink_powder_consumption',
  'spoiled_by_reason',
  'printer_cost_trend',
  'film_roll_usage',
  'customer_garment_reconciliation',
  'internal_vs_external_revenue'
])

export const LcPreviewSchema = z.object({
  machineId: z.number().int().positive(),
  materialId: z.number().int().positive(),
  processType: z.enum([
    'laser_cut',
    'laser_engrave',
    'laser_cut_engrave',
    'plotter_cut',
    'plotter_cut_weed_tape',
    'htv_press'
  ]),
  materialSource: z.enum(['own', 'customer', 'offcut']).default('own'),
  isRush: z.boolean().default(false),
  sellingPriceTotal: z.number().min(0),
  manualMinutesOverride: z.number().min(0).nullable().optional(),
  managerOverrideReason: z.string().max(300).optional(),
  finishingStepCodes: z.array(z.string()).default([]),
  designs: z
    .array(
      z.object({
        orderRef: z.string().min(1),
        name: z.string().min(1),
        widthMm: z.number().positive(),
        heightMm: z.number().positive(),
        qty: z.number().int().positive(),
        cutLengthMm: z.number().min(0),
        engraveAreaCm2: z.number().min(0),
        pierceCount: z.number().int().min(0),
        allowRotation: z.boolean().default(true)
      })
    )
    .min(1)
})

export const SaveLcCompatibilitySchema = z.object({
  id: z.number().int().positive().optional(),
  materialCategory: z.string().min(1),
  machineType: z.enum(['co2_laser', 'cutter_plotter']),
  status: z.enum(['allowed', 'allowed_with_warning', 'forbidden']),
  safetyNote: z.string().max(300).default('')
})

export const AddLcRemnantSchema = z.object({
  materialId: z.number().int().positive(),
  widthMm: z.number().int().positive(),
  lengthMm: z.number().int().positive(),
  isIrregular: z.boolean().default(false),
  ownerType: z.enum(['own', 'customer']).default('own'),
  ownerCustomerId: z.number().int().positive().nullable().optional()
})

export interface LcPreviewDto {
  totalQty: number
  grossQty: number
  totalCutMeters: number
  totalEngraveCm2: number
  totalMachineMinutes: number
  timeSource: 'params' | 'manual_software'
  packingEfficiencyPct: number
  svgMarkup: string
  fixedCostInt: number | null
  variableCostInt: number | null
  estimatedCostInt: number | null
  costPerPieceInt: number | null
  costPerMeterCutInt: number | null
  costPerCm2EngravedInt: number | null
  costPerMachineHourInt: number | null
  remnantCreditInt: number | null
  compatibilityStatus: 'allowed' | 'allowed_with_warning' | 'forbidden'
  compatibilityNote: string
  sellingPriceInt: number
  profitInt: number | null
  profitMarginPctInt: number | null
  detailedLines: Array<{
    category: string
    description: string
    isFixed: boolean
    estimatedInt: number | null
    formulaExplanation: string
  }>
  costCurve: Array<{
    qty: number
    totalCostInt: number | null
    costPerPieceInt: number | null
  }>
}

export const CreateLcOrderSchema = z.object({
  sourceType: z.enum(['internal', 'external']).default('external'),
  sewingOrderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive(),
  jobName: z.string().min(1).max(200),
  machineId: z.number().int().positive(),
  priority: z.enum(['normal', 'urgent', 'critical']).default('normal'),
  dueDate: z.string().min(8),
  shiftName: z.string().max(60).optional(),
  supervisorName: z.string().max(120).optional(),
  designApproved: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        designName: z.string().min(1).max(160),
        previewImagePath: z.string().max(500).default(''),
        originalFilePath: z.string().max(500).optional(),
        operation: z.enum(['cut', 'engrave', 'plotter_cut']).default('cut'),
        materialId: z.number().int().positive(),
        ownerType: z.enum(['own', 'customer', 'remnant']).default('own'),
        remnantId: z.number().int().positive().nullable().optional(),
        widthMm: z.number().int().positive(),
        heightMm: z.number().int().positive(),
        qty: z.number().int().positive(),
        cutLengthMm: z.number().int().nonnegative().default(0),
        engraveAreaCm2: z.number().int().nonnegative().default(0),
        pierceCount: z.number().int().nonnegative().default(1),
        allowRotation: z.boolean().default(true),
        finishingSteps: z.array(z.string()).optional(),
        garmentOwnerType: z.enum(['own', 'customer']).optional(),
        notes: z.string().max(500).optional()
      })
    )
    .min(1)
})

/**
 * إنشاء أمر إنتاج من شاشة القسم بعد موافقة صريحة على التكلفة المعروضة.
 * approved لازم تكون true؛ غير كده مفيش أمر بيتعمل.
 */
export const CreateApprovedOrderSchema = z.discriminatedUnion('department', [
  z.object({
    department: z.literal('silk_screen'),
    approved: z.boolean(),
    payload: CreateSilkOrderV2Schema
  }),
  z.object({ department: z.literal('dtf'), approved: z.boolean(), payload: CreateDtfOrderV2Schema }),
  z.object({ department: z.literal('lc'), approved: z.boolean(), payload: CreateLcOrderSchema }),
  z.object({
    department: z.literal('sewing'),
    approved: z.boolean(),
    payload: CreateMatrixSewingOrderSchema
  })
])
export type CreateApprovedOrderInput = z.infer<typeof CreateApprovedOrderSchema>

export const TransitionLcOrderSchema = z.object({
  orderId: z.number().int().positive(),
  nextStatus: z.enum(['draft', 'approved', 'in_progress', 'completed', 'delivered', 'cancelled']),
  overrideReason: z.string().max(500).optional(),
  cancelReason: z.string().max(500).optional()
})

export const CreateLcSheetSchema = z.object({
  orderIds: z.array(z.number().int().positive()).min(1),
  machineId: z.number().int().positive(),
  materialId: z.number().int().positive(),
  ownerType: z.enum(['own', 'customer', 'remnant']).default('own'),
  remnantId: z.number().int().positive().nullable().optional(),
  issuedQty: z.number().nonnegative().optional(),
  overIssueReason: z.string().max(500).optional()
})

export const RecordLcShopfloorSchema = z.object({
  sheetId: z.number().int().positive(),
  /** وردية سطر التشغيل — فاضية = بتتحسب من وقت التسجيل. */
  shiftName: z.string().max(30).optional(),
  productionOrderId: z.number().int().positive().nullable().optional(),
  operatorName: z.string().min(1).max(120),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  actualMinutes: z.number().nonnegative(),
  finishingMinutes: z.number().nonnegative().optional(),
  goodPieces: z.number().int().nonnegative(),
  defectPieces: z.number().int().nonnegative(),
  spoiledPieces: z.number().int().nonnegative(),
  spoilReason: z.string().max(300).optional(),
  usedQty: z.number().nonnegative(),
  spoiledQty: z.number().nonnegative(),
  remnantWidthMm: z.number().int().nonnegative().optional(),
  remnantLengthMm: z.number().int().nonnegative().optional(),
  actualSpeedMmS: z.number().int().positive().nullable().optional(),
  actualPowerPct: z.number().int().min(1).max(100).nullable().optional(),
  actualCutMeters: z.number().nonnegative().optional()
})

export const RecordLcMaintenanceSchema = z.object({
  machineId: z.number().int().positive(),
  eventType: z.enum(['tube_replacement', 'lens_cleaning', 'blade_change', 'general']),
  costEgp: z.number().nonnegative(),
  notes: z.string().max(500).optional()
})

export const LcCommercialPriceSchema = z.object({
  customerId: z.number().int().positive().nullable().optional(),
  machineId: z.number().int().positive(),
  materialId: z.number().int().positive(),
  processType: z.enum([
    'laser_cut',
    'laser_engrave',
    'laser_cut_engrave',
    'plotter_cut',
    'plotter_cut_weed_tape',
    'htv_press'
  ]),
  pricingBasis: z.enum(['per_minute', 'per_area_cm2', 'per_piece', 'per_cut_meter']),
  widthMm: z.number().int().positive(),
  heightMm: z.number().int().positive(),
  qty: z.number().int().positive(),
  cutLengthMm: z.number().int().nonnegative().default(0),
  engraveAreaCm2: z.number().int().nonnegative().default(0),
  pierceCount: z.number().int().nonnegative().default(1),
  isRush: z.boolean().default(false),
  isSpecialMaterial: z.boolean().default(false),
  includeSetupFee: z.boolean().default(true),
  manualUnitPriceEgp: z.number().nonnegative().nullable().optional(),
  manualTotalPriceEgp: z.number().nonnegative().nullable().optional()
})

export const CreateLcQuotationSchema = z.object({
  customerId: z.number().int().positive(),
  validUntil: z.string().min(8),
  notes: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        designName: z.string().min(1),
        machineId: z.number().int().positive(),
        materialId: z.number().int().positive(),
        operation: z.enum(['cut', 'engrave', 'plotter_cut']).default('cut'),
        pricingBasis: z.enum(['per_minute', 'per_area_cm2', 'per_piece', 'per_cut_meter']),
        widthMm: z.number().int().positive(),
        heightMm: z.number().int().positive(),
        qty: z.number().int().positive(),
        cutLengthMm: z.number().int().nonnegative().default(0),
        engraveAreaCm2: z.number().int().nonnegative().default(0),
        pierceCount: z.number().int().nonnegative().default(1),
        isRush: z.boolean().optional(),
        isSpecialMaterial: z.boolean().optional(),
        manualTotalPriceEgp: z.number().nonnegative().nullable().optional()
      })
    )
    .min(1)
})

export const LcReportKindSchema = z.enum([
  'job_profitability',
  'profit_per_machine_hour_customer',
  'nesting_efficiency',
  'remnant_stock_value',
  'material_consumption_sku',
  'spoilage_by_reason',
  'machine_utilization_life',
  'customer_custody_reconciliation',
  'internal_vs_external_revenue'
])

export interface SmartAlertDto {
  id: string
  type: 'overdue_order' | 'low_stock' | 'unpaid_invoice' | 'cheque_due' | 'collection_due' | 'maintenance_due'
  severity: 'danger' | 'warning' | 'info'
  title: string
  subtitle: string
  route: string
}

export interface IpcApi {
  getSession: () => Promise<AppSessionInfo | null>
  login: (username: string, password: string) => Promise<AppSessionInfo>
  logout: () => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<AppSessionInfo>
  switchRole: (role: UserRole) => Promise<AppSessionInfo>
  listUsers: () => Promise<UserDto[]>
  createUser: (input: z.infer<typeof CreateUserSchema>) => Promise<UserDto>
  softDeleteUser: (userId: number) => Promise<void>
  listSettings: () => Promise<AppSettingDto[]>
  updateSetting: (key: string, value: string) => Promise<AppSettingDto>
  setCompanyLogo: (input: z.infer<typeof SetCompanyLogoSchema>) => Promise<CompanyLogoResultDto>
  listWorkCenters: () => Promise<import('@main/modules/workCenters/service').WorkCenterDto[]>
  saveWorkCenter: (
    input: import('@main/modules/workCenters/service').WorkCenterSaveInput
  ) => Promise<import('@main/modules/workCenters/service').WorkCenterDto>
  workCenterRateHistory: (input: {
    workCenterId: number
  }) => Promise<import('@main/modules/workCenters/service').WorkCenterRateHistoryRow[]>
  listUnitConversions: () => Promise<import('@main/modules/costing/units').UnitConversionRow[]>
  listMissingConversions: () => Promise<
    Array<{ materialUnit: string; recipeUnit: string; lines: number }>
  >
  saveUnitConversion: (
    input: import('@main/modules/costing/units').UnitConversionSaveInput
  ) => Promise<import('@main/modules/costing/units').UnitConversionRow>
  deleteUnitConversion: (id: number) => Promise<{ deleted: boolean }>
  listQuotesForFollowUp: (
    today?: string
  ) => Promise<import('@main/modules/costing/quoteValidity').FollowUpQuoteRow[]>
  repriceLcQuotation: (quotationId: number) => Promise<{
    quotationId: number
    oldTotalInt: number
    newTotalInt: number
    validUntil: string
  }>
  listPriceLevels: () => Promise<import('@main/modules/costing/priceLevels').PriceLevelRow[]>
  savePriceLevel: (
    input: import('@main/modules/costing/priceLevels').PriceLevelSaveInput
  ) => Promise<import('@main/modules/costing/priceLevels').PriceLevelRow>
  deletePriceLevel: (id: number) => Promise<{ deleted: boolean }>
  listPartyLevels: () => Promise<
    Array<{ partyId: number; name: string; code: string; priceLevelId: number | null }>
  >
  assignPartyLevel: (input: {
    partyId: number
    priceLevelId: number | null
  }) => Promise<{ partyId: number; priceLevelId: number | null }>
  priceMatrix: (
    input: import('@main/modules/costing/priceMatrix').PriceMatrixQueryInput
  ) => Promise<import('@main/modules/costing/priceMatrix').PriceMatrixViewDto>
  listRecipeOperations: (
    recipeId: number,
    qty?: number
  ) => Promise<import('@main/modules/costing/recipeOperations').RecipeOperationsViewDto>
  saveRecipeOperation: (
    input: import('@main/modules/costing/recipeOperations').RecipeOperationSaveInput
  ) => Promise<{ id: number }>
  deleteRecipeOperation: (id: number) => Promise<{ deleted: boolean }>
  pickBackupFolder: () => Promise<string | null>
  listBackups: () => Promise<BackupLogDto[]>
  createBackupNow: () => Promise<BackupLogDto>
  restoreBackup: (backupId: number) => Promise<{ success: boolean; safetyBackupPath: string }>
  listParties: (partyType: PartyType) => Promise<PartyDto[]>
  saveParty: (input: z.infer<typeof SavePartySchema>) => Promise<PartyDto>
  softDeleteParty: (partyType: PartyType, id: number) => Promise<void>
  listItems: () => Promise<ItemDto[]>
  saveItem: (input: z.infer<typeof SaveItemSchema>) => Promise<ItemDto>
  softDeleteItem: (id: number) => Promise<void>
  listStockMovements: (itemId?: number) => Promise<StockMovementDto[]>
  recordStockMovement: (input: z.infer<typeof StockMovementInputSchema>) => Promise<StockMovementDto>
  listStockLocations: () => Promise<StockLocationDto[]>
  listStockBalances: (filters?: {
    locationCode?: string
    ownerType?: OwnerType
    ownerCustomerId?: number
  }) => Promise<StockBalanceRowDto[]>
  getItemDetail: (itemId: number) => Promise<ItemDetailDto>
  executeInventoryOperation: (input: InventoryOperationInput) => Promise<StockMovementDto>
  listCustomerCustody: (customerId?: number) => Promise<CustomerCustodyRowDto[]>
  getCustodyReconciliation: (customerId?: number) => Promise<CustodyReconciliationRowDto[]>
  exportInventoryReport: (req: z.infer<typeof ExportInventoryReportSchema>) => Promise<ExportResult>
  previewSewingCost: (input: SewingCostingInput) => Promise<CostingPreviewDto>
  createSewingOrder: (input: z.infer<typeof CreateSewingOrderSchema>) => Promise<ProductionOrderDto>
  listStyles: () => Promise<StyleDto[]>
  saveStyle: (input: z.infer<typeof SaveStyleSchema>) => Promise<StyleDto>
  pickStyleAttachments: () => Promise<string[]>
  listSewingOperations: () => Promise<SewingOperationDto[]>
  saveSewingOperation: (input: z.infer<typeof SaveOperationSchema>) => Promise<SewingOperationDto>
  previewMatrixSewingOrder: (
    input: z.infer<typeof CreateMatrixSewingOrderSchema>
  ) => Promise<SewingMatrixCostPreviewDto>
  createMatrixSewingOrder: (
    input: z.infer<typeof CreateMatrixSewingOrderSchema>
  ) => Promise<ProductionOrderDto>
  getSewingOrderFullDetail: (orderId: number) => Promise<SewingOrderDetailDto>
  issueSewingMaterial: (input: z.infer<typeof IssueSewingMaterialSchema>) => Promise<void>
  transitionSewingOrderStatus: (
    input: z.infer<typeof TransitionSewingOrderSchema>
  ) => Promise<ProductionOrderDto>
  deleteSewingOrder: (orderId: number) => Promise<void>
  listDefectReasons: () => Promise<SewingDefectReasonDto[]>
  saveDefectReason: (input: z.infer<typeof SaveDefectReasonSchema>) => Promise<SewingDefectReasonDto>
  getSewingShopFloorSnapshot: (orderId: number) => Promise<SewingShopFloorSnapshotDto>
  recordCuttingLog: (input: z.infer<typeof RecordCuttingLogSchema>) => Promise<{ id: number; totalCutQty: number }>
  recordStageEntry: (input: z.infer<typeof RecordStageEntrySchema>) => Promise<SewingStageEntryResultDto>
  addPackingCarton: (input: z.infer<typeof SavePackingCartonSchema>) => Promise<SewingPackingCartonDto>
  recordSewingDelivery: (input: z.infer<typeof RecordSewingDeliverySchema>) => Promise<{ deliveryNumber: string }>
  printSewingPdf: (req: z.infer<typeof SewingPdfPrintSchema>) => Promise<ExportResult>
  exportSewingReport: (req: z.infer<typeof SewingReportExportSchema>) => Promise<ExportResult>
  listProductionOrders: (department?: Department) => Promise<ProductionOrderDto[]>
  getProductionOrderDetails: (orderId: number) => Promise<ProductionOrderDetailsDto>
  updateProductionOrderActualCost: (input: z.infer<typeof UpdateActualCostSchema>) => Promise<ProductionOrderDto>
  printProductionJobCard: (orderId: number) => Promise<ExportResult>
  /** مسح كارت الأمر (حل 20): بيرجع الأمر وحالته والخطوة الجاية. */
  scanProductionOrder: (code: string) => Promise<import('@main/modules/production/orderScan').ScannedOrderDto | null>
  transitionProductionOrderStatus: (orderId: number, nextStatus: ProductionStatus) => Promise<ProductionOrderDto>
  /** تسجيل إنتاج على أمر من لوحة الإنتاج (بيغذي أجر القطعة وتقرير الإنتاجية). */
  logProductionOutput: (input: ProductionLogInput) => Promise<ProductionLogDto>
  listProductionLogs: (orderId: number) => Promise<ProductionLogDto[]>
  getSilkDeliverySummary: (orderId: number) => Promise<SilkDeliverySummaryDto>
  createSilkDelivery: (
    input: z.infer<typeof SilkDeliveryInput>
  ) => Promise<SilkDeliverySummaryDto & { deliveryNumber: string }>
  listSilkMachineStops: (input: z.infer<typeof SilkStopsQuery>) => Promise<SilkMachineStopDto[]>
  getSilkDowntimeSummary: (
    input: z.infer<typeof SilkStopsQuery>
  ) => Promise<SilkDowntimeSummaryDto>
  startSilkMachineStop: (input: z.infer<typeof SilkStartStopInput>) => Promise<SilkMachineStopDto>
  endSilkMachineStop: (input: z.infer<typeof SilkEndStopInput>) => Promise<SilkMachineStopDto>
  getProfitabilityReport: (
    input: z.infer<typeof ProfitabilityQueryInput>
  ) => Promise<ProfitabilityReportDto>
  getFloorBoard: () => Promise<FloorBoardDto>
  getFloorOrderDetail: (orderId: number) => Promise<OrderFloorDetailDto>
  transitionFloorStatus: (input: z.infer<typeof FloorTransitionInput>) => Promise<OrderFloorDetailDto>
  recordFloorApproval: (input: z.infer<typeof RecordOrderApprovalInput>) => Promise<OrderFloorDetailDto>
  revokeFloorApproval: (input: z.infer<typeof RevokeOrderApprovalInput>) => Promise<{ revoked: boolean }>
  listFloorIssues: (orderId: number) => Promise<MaterialIssueDto[]>
  createFloorIssue: (input: z.infer<typeof CreateMaterialIssueInput>) => Promise<MaterialIssueDto>
  postFloorIssue: (issueId: number) => Promise<MaterialIssueDto>
  cancelFloorIssue: (issueId: number) => Promise<MaterialIssueDto>
  listFloorTickets: (orderId: number) => Promise<TimeTicketDto[]>
  createFloorTicket: (input: z.infer<typeof CreateTimeTicketInput>) => Promise<TimeTicketDto>
  deleteFloorTicket: (ticketId: number) => Promise<{ deleted: boolean; orderId: number }>
  getFloorVariance: (orderId: number) => Promise<OrderVarianceDto>
  closeFloorOrder: (input: z.infer<typeof CloseOrderInput>) => Promise<OrderVarianceDto>
  printFloorVariance: (orderId: number) => Promise<ExportResult>
  exportFloorVarianceXlsx: (orderId: number) => Promise<ExportResult>
  listFloorApprovals: (orderId: number) => Promise<ProductionApprovalDto[]>
  listExpenses: (month?: string) => Promise<ExpenseDto[]>
  createExpense: (input: z.infer<typeof CreateExpenseSchema>) => Promise<ExpenseDto>
  softDeleteExpense: (id: number) => Promise<void>
  listHrAdjustments: (month: string) => Promise<HrAdjustmentDto[]>
  saveHrAdjustment: (input: z.infer<typeof SaveHrAdjustmentSchema>) => Promise<HrAdjustmentDto>
  previewSilkScreenCost: (input: SilkScreenCostingInput) => Promise<CostingPreviewDto>
  createSilkScreenOrder: (input: z.infer<typeof CreateSilkScreenOrderSchema>) => Promise<ProductionOrderDto>
  listSilkInkTypes: () => Promise<SilkInkTypeDto[]>
  saveSilkInkType: (input: z.infer<typeof SaveSilkInkTypeSchema>) => Promise<SilkInkTypeDto>
  listSilkInkDeposits: () => Promise<SilkInkDepositDto[]>
  saveSilkInkDeposit: (input: z.infer<typeof SaveSilkInkDepositSchema>) => Promise<SilkInkDepositDto>
  listSilkPressRates: () => Promise<SilkPressRateDto[]>
  saveSilkPressRate: (input: z.infer<typeof SaveSilkPressRateSchema>) => Promise<SilkPressRateDto>
  listSilkScreens: () => Promise<SilkScreenDto[]>
  saveSilkScreen: (input: z.infer<typeof SaveSilkScreenSchema>) => Promise<SilkScreenDto>
  listSilkColorRecipes: () => Promise<SilkColorRecipeDto[]>
  saveSilkColorRecipe: (input: z.infer<typeof SaveSilkColorRecipeSchema>) => Promise<SilkColorRecipeDto>
  previewSilkScreenV2: (input: z.infer<typeof SilkCalculatorPreviewSchema>) => Promise<SilkCalculatorPreviewDto>
  listSilkOrdersV2: () => Promise<SilkOrderSummaryDto[]>
  listLaborStandards: () => Promise<import('@main/modules/production/efficiency').LaborStandardDto[]>
  saveLaborStandard: (
    input: z.infer<typeof SaveLaborStandardSchema>
  ) => Promise<import('@main/modules/production/efficiency').LaborStandardDto>
  getLaborEfficiency: (
    range: z.infer<typeof LaborEfficiencyRangeSchema>
  ) => Promise<import('@main/modules/production/efficiency').LaborEfficiencyReportDto>
  listPriceHistory: (
    filters?: z.infer<typeof PriceHistoryFilterSchema>
  ) => Promise<import('@main/modules/costing/priceHistory').PriceHistoryRowDto[]>
  listSilkQuotationVersions: (
    quotationId: number
  ) => Promise<import('@main/modules/costing/priceHistory').QuotationVersionDto[]>
  searchSilkOrdersV2: (
    filters?: z.infer<typeof SearchSilkOrdersSchema>
  ) => Promise<import('@main/modules/silkscreen/orders').SilkOrderSearchResult>
  duplicateSilkOrder: (
    input: z.infer<typeof DuplicateSilkOrderSchema>
  ) => Promise<SilkOrderDetailV2Dto>
  listSilkMaintenance: (filters?: z.infer<typeof SilkMaintenanceFilterSchema>) => Promise<{
    rows: import('@main/modules/silkscreen/maintenance').SilkMaintenanceRow[]
    status: import('@main/modules/silkscreen/maintenance').SilkMaintenanceStatus[]
    costByMachine: import('@main/modules/silkscreen/maintenance').SilkMaintenanceCostRow[]
  }>
  recordSilkMaintenance: (
    input: z.infer<typeof RecordSilkMaintenanceSchema>
  ) => Promise<import('@main/modules/silkscreen/maintenance').SilkMaintenanceRow>
  buildSilkOrderShareMessage: (
    orderId: number
  ) => Promise<import('@main/modules/silkscreen/share').SilkOrderShareDto>
  shareSilkOrderWhatsApp: (input: z.infer<typeof ShareSilkOrderSchema>) => Promise<{
    opened: boolean
    canceled?: boolean
    filePath?: string
    phone: string
  }>
  getSilkOrderDetailV2: (orderId: number) => Promise<SilkOrderDetailV2Dto>
  createSilkOrderV2: (input: z.infer<typeof CreateSilkOrderV2Schema>) => Promise<SilkOrderDetailV2Dto>
  listSilkQuotations: () => Promise<import('@main/modules/silkscreen/quotes').SilkQuotationDto[]>
  createSilkQuotation: (
    input: z.infer<typeof CreateSilkQuotationSchema>
  ) => Promise<import('@main/modules/silkscreen/quotes').SilkQuotationDto>
  setSilkQuotationStatus: (
    input: z.infer<typeof SetSilkQuotationStatusSchema>
  ) => Promise<import('@main/modules/silkscreen/quotes').SilkQuotationDto>
  convertSilkQuotationToOrder: (quotationId: number) => Promise<SilkOrderDetailV2Dto>
  issueSilkOrderInvoice: (
    input: z.infer<typeof IssueSilkInvoiceSchema>
  ) => Promise<import('@main/modules/silkscreen/postings').SilkInvoiceDto>
  getQuoteConversionStats: (
    input: z.infer<typeof QuoteConversionStatsSchema>
  ) => Promise<import('@main/modules/costing/quoteValidity').QuoteConversionStats>
  transitionSilkOrderStatus: (
    input: z.infer<typeof TransitionSilkOrderSchema>
  ) => Promise<SilkOrderDetailV2Dto>
  deleteSilkOrder: (orderId: number) => Promise<void>
  addSilkOrderNote: (
    orderId: number,
    noteText: string
  ) => Promise<{ id: number; noteText: string; createdAt: string }>
  issueSilkMaterial: (input: z.infer<typeof IssueSilkMaterialSchema>) => Promise<void>
  getSilkOrderVariance: (orderId: number) => Promise<SilkVarianceRowDto[]>
  getSilkShopFloorSnapshot: (orderId: number) => Promise<SilkShopFloorSnapshotDto>
  getSilkDailyPlan: (input: {
    workDate: string
  }) => Promise<import('@main/modules/silkscreen/dailyPlan').SilkDailyPlanDto>
  printSilkDailyPlan: (input: {
    workDate: string
  }) => Promise<{ canceled: boolean; filePath?: string; orders?: number }>
  recordSilkQualityIssue: (input: {
    productionOrderId: number
    kind: 'rework' | 'complaint'
    issueDate: string
    reason?: string
    qty: number
    costInt: number
    chargedTo: 'shop' | 'customer'
    note?: string
  }) => Promise<{ id: number; orderActualCostInt: number }>
  listSilkQualityIssues: (
    orderId: number
  ) => Promise<import('@main/modules/silkscreen/quality').SilkQualityIssueDto[]>
  getSilkQualitySummary: (input: {
    fromDate: string
    toDate: string
  }) => Promise<import('@main/modules/silkscreen/quality').SilkQualitySummaryDto>
  recordSilkStageLog: (
    input: z.infer<typeof RecordSilkStageLogSchema>
  ) => Promise<{ id: number; shiftWarning: string | null }>
  recordSilkInkBatch: (input: z.infer<typeof RecordSilkInkBatchSchema>) => Promise<{ id: number }>
  closeSilkInkBatch: (input: z.infer<typeof CloseSilkInkBatchSchema>) => Promise<void>
  getSilkCalibrationSuggestions: () => Promise<SilkCalibrationSuggestionDto[]>
  applySilkCalibration: (input: z.infer<typeof ApplySilkCalibrationSchema>) => Promise<void>
  previewSilkTechSheet: (
    orderId: number,
    includeTechnical?: boolean
  ) => Promise<{ data: SilkTechnicianPrintSheetDto; html: string }>
  printSilkTechSheetPdf: (
    orderId: number,
    copies?: number,
    includeTechnical?: boolean
  ) => Promise<ExportResult>
  getSilkPaymentReceipt: (paymentId: number) => Promise<import('@main/modules/silkscreen/receipt').PaymentReceiptDto>
  printSilkPaymentReceiptPdf: (
    paymentId: number
  ) => Promise<{ canceled: boolean; filePath?: string; receiptNumber?: string }>
  pickSilkDesignImage: () => Promise<string | null>
  /** اختيار ملف تصميم ونسخه جوّه البرنامج + بصمته (حل 5). */
  pickSilkDesignFile: () => Promise<import('@main/modules/silkscreen/designCopy').DesignCopyDto | null>
  /** ربط نسخة تصميم بأمر موجود (للأوامر القديمة اللي لسه على مسار خارجي). */
  attachSilkDesignCopy: (
    orderId: number
  ) => Promise<{ canceled: boolean; copy?: import('@main/modules/silkscreen/designCopy').DesignCopyDto }>
  /** فحص نسخة التصميم: موجودة؟ بنفس البصمة؟ */
  verifySilkDesignCopy: (
    orderId: number
  ) => Promise<import('@main/modules/silkscreen/designCopy').DesignCopyCheckDto>
  /** أسباب عيوب السلك سكرين (حل 16). */
  listSilkDefectReasons: (
    activeOnly?: boolean
  ) => Promise<import('@main/modules/silkscreen/defects').SilkDefectReasonDto[]>
  saveSilkDefectReason: (
    input: z.infer<typeof SaveSilkDefectReasonSchema>
  ) => Promise<import('@main/modules/silkscreen/defects').SilkDefectReasonDto>
  getSilkDefectBreakdown: (
    orderId?: number
  ) => Promise<import('@main/modules/silkscreen/defects').SilkDefectBreakdownRow[]>
  /** مسودات الفورم (حل 2): حفظ تلقائي قبل ما الأمر يتعمل. */
  saveFormDraft: (input: z.infer<typeof SaveFormDraftSchema>) => Promise<{
    savedAt: string
    cleared: boolean
    bytes: number
  }>
  getFormDraft: (
    scope: string
  ) => Promise<{ scope: string; payload: unknown; savedAt: string; version: number } | null>
  listFormDrafts: () => Promise<Array<{ scope: string; savedAt: string; bytes: number }>>
  deleteFormDraft: (scope: string) => Promise<void>
  previewDtfCost: (input: DtfCostingInput) => Promise<CostingPreviewDto>
  createDtfOrder: (input: z.infer<typeof CreateDtfOrderSchema>) => Promise<ProductionOrderDto>
  listDtfPrinters: () => Promise<import('@main/modules/dtf/master').DtfPrinterDto[]>
  saveDtfPrinter: (input: z.infer<typeof SaveDtfPrinterSchema>) => Promise<import('@main/modules/dtf/master').DtfPrinterDto>
  listDtfConsumables: () => Promise<import('@main/modules/dtf/master').DtfConsumableDto[]>
  listDtfConsumptionRates: () => Promise<import('@main/modules/dtf/master').DtfConsumptionRateDto[]>
  saveDtfConsumptionRate: (input: z.infer<typeof SaveDtfConsumptionRateSchema>) => Promise<import('@main/modules/dtf/master').DtfConsumptionRateDto>
  listDtfPressProfiles: () => Promise<import('@main/modules/dtf/master').DtfPressProfileDto[]>
  previewDtfV2: (input: z.infer<typeof DtfPreviewV2Schema>) => Promise<DtfPreviewV2Dto>
  listDtfOrdersV2: () => Promise<ReturnType<typeof import('@main/modules/dtf/orders').listDtfOrdersV2>>
  createDtfOrderV2: (input: z.infer<typeof CreateDtfOrderV2Schema>) => Promise<ReturnType<typeof import('@main/modules/dtf/orders').getDtfOrderDetailV2>>
  transitionDtfOrderStatus: (input: z.infer<typeof TransitionDtfOrderSchema>) => Promise<ReturnType<typeof import('@main/modules/dtf/orders').getDtfOrderDetailV2>>
  listDtfSheets: () => Promise<ReturnType<typeof import('@main/modules/dtf/shopfloor').listDtfSheets>>
  createDtfSheet: (input: z.infer<typeof CreateDtfSheetSchema>) => Promise<{ id: number; sheetNumber: string; plannedLengthM: number }>
  recordDtfSheetLog: (input: z.infer<typeof RecordDtfSheetLogSchema>) => Promise<{ id: number }>
  listDtfMaintenance: () => Promise<ReturnType<typeof import('@main/modules/dtf/shopfloor').listDtfMaintenance>>
  recordDtfMaintenance: (input: z.infer<typeof RecordDtfMaintenanceSchema>) => Promise<{ id: number }>
  getDtfCalibrationSuggestions: () => Promise<ReturnType<typeof import('@main/modules/dtf/shopfloor').getDtfCalibrationSuggestions>>
  applyDtfCalibration: (input: z.infer<typeof ApplyDtfCalibrationSchema>) => Promise<void>
  previewDtfTechSheet: (orderId: number) => Promise<{ data: DtfTechnicianSheetDto; html: string }>
  printDtfTechSheetPdf: (orderId: number, copies?: number) => Promise<ExportResult>
  listDtfPricingTiers: () => Promise<ReturnType<typeof import('@main/modules/dtf/pricing').listDtfPricingTiers>>
  saveDtfPricingTier: (input: z.infer<typeof SaveDtfPricingTierSchema>) => Promise<ReturnType<typeof import('@main/modules/dtf/pricing').saveDtfPricingTier>>
  previewDtfCommercialPrice: (input: z.infer<typeof DtfCommercialPriceSchema>) => Promise<ReturnType<typeof import('@main/modules/dtf/pricing').calculateDtfCommercialPrice>>
  listDtfQuotations: () => Promise<ReturnType<typeof import('@main/modules/dtf/pricing').listDtfQuotations>>
  createDtfQuotation: (input: z.infer<typeof CreateDtfQuotationSchema>) => Promise<ReturnType<typeof import('@main/modules/dtf/pricing').getDtfQuotationDetail>>
  convertDtfQuotation: (quotationId: number) => Promise<ReturnType<typeof import('@main/modules/dtf/orders').getDtfOrderDetailV2>>
  printDtfQuotationPdf: (quotationId: number) => Promise<ExportResult>
  getDtfReportData: (kind: z.infer<typeof DtfReportKindSchema>) => Promise<import('@main/modules/dtf/reports').DtfReportPayload>
  exportDtfReport: (kind: z.infer<typeof DtfReportKindSchema>, format: 'excel' | 'pdf' | 'word') => Promise<ExportResult>
  listLcMachines: () => Promise<import('@main/modules/lc/master').LcMachineDto[]>
  listLcMaterials: () => Promise<import('@main/modules/lc/master').LcMaterialDto[]>
  listLcCompatibility: () => Promise<import('@main/modules/lc/master').LcCompatibilityDto[]>
  saveLcCompatibility: (input: z.infer<typeof SaveLcCompatibilitySchema>) => Promise<import('@main/modules/lc/master').LcCompatibilityDto>
  listLcProcessParams: () => Promise<import('@main/modules/lc/master').LcProcessParamDto[]>
  listLcRemnants: () => Promise<import('@main/modules/lc/master').LcRemnantDto[]>
  addLcRemnant: (input: z.infer<typeof AddLcRemnantSchema>) => Promise<import('@main/modules/lc/master').LcRemnantDto>
  listLcFinishingRates: () => Promise<import('@main/modules/lc/master').LcFinishingRateDto[]>
  previewLcCost: (input: z.infer<typeof LcPreviewSchema>) => Promise<LcPreviewDto>
  listLcOrders: () => Promise<import('@main/modules/lc/orders').LcOrderSummaryDto[]>
  getLcOrderDetail: (orderId: number) => Promise<ReturnType<typeof import('@main/modules/lc/orders').getLcOrderDetail>>
  createLcOrder: (input: z.infer<typeof CreateLcOrderSchema>) => Promise<{ orderId: number; orderNumber: string }>
  transitionLcOrder: (input: z.infer<typeof TransitionLcOrderSchema>) => Promise<void>
  deleteLcOrder: (orderId: number) => Promise<void>
  setLcDesignApproval: (orderId: number, approved: boolean) => Promise<void>
  issueLcMaterial: (orderId: number, issuedQty?: number, overIssueReason?: string) => Promise<void>
  listLcSheets: () => Promise<Array<Record<string, unknown>>>
  createLcSheet: (input: z.infer<typeof CreateLcSheetSchema>) => Promise<{ sheetId: number; sheetNumber: string; plannedQty: number; efficiencyPct: number }>
  recordLcShopfloor: (input: z.infer<typeof RecordLcShopfloorSchema>) => Promise<ReturnType<typeof import('@main/modules/lc/shopfloor').recordLcShopfloorLog>>
  getLcMaintenanceStatus: () => Promise<ReturnType<typeof import('@main/modules/lc/shopfloor').getLcMaintenanceStatus>>
  recordLcMaintenance: (input: z.infer<typeof RecordLcMaintenanceSchema>) => Promise<{ id: number }>
  suggestLcCalibration: (machineId: number, materialId: number, operation: 'cut' | 'engrave' | 'plotter_cut') => Promise<ReturnType<typeof import('@main/modules/lc/shopfloor').suggestLcCalibration>>
  approveLcCalibration: (calibrationId: number) => Promise<void>
  previewLcTechSheet: (orderId: number) => Promise<{ data: import('@main/modules/lc/printSheet').LcTechnicianSheetDto; html: string }>
  printLcTechSheet: (orderId: number, copies?: number) => Promise<{ canceled: boolean; filePath?: string }>
  listLcPricingTiers: () => Promise<import('@main/modules/lc/pricing').LcPricingTierDto[]>
  calculateLcCommercialPrice: (input: z.infer<typeof LcCommercialPriceSchema>) => Promise<ReturnType<typeof import('@main/modules/lc/pricing').calculateLcCommercialPrice>>
  createLcQuotation: (input: z.infer<typeof CreateLcQuotationSchema>) => Promise<ReturnType<typeof import('@main/modules/lc/pricing').createLcQuotation>>
  listLcQuotations: () => Promise<ReturnType<typeof import('@main/modules/lc/pricing').listLcQuotations>>
  convertLcQuotationToOrder: (quotationId: number) => Promise<{ orderId: number; orderNumber: string }>
  exportLcQuotationPdf: (quotationId: number) => Promise<{ canceled: boolean; filePath?: string }>
  getLcReport: (kind: z.infer<typeof LcReportKindSchema>) => Promise<import('@main/modules/lc/reports').LcReportPayload>
  exportLcReport: (kind: z.infer<typeof LcReportKindSchema>, format: 'xlsx' | 'pdf' | 'word') => Promise<{ canceled: boolean; filePath?: string }>
  listAccounts: () => Promise<AccountDto[]>
  listInvoices: () => Promise<InvoiceDto[]>
  createAndIssueInvoice: (input: z.infer<typeof CreateInvoiceSchema>) => Promise<InvoiceDto>
  getEtaConfig: () => Promise<EtaConfigDto>
  saveEtaConfig: (input: z.infer<typeof EtaConfigInputSchema>) => Promise<EtaConfigDto>
  testEtaConnection: () => Promise<EtaConnectionTestDto>
  recordInvoicePayment: (input: z.infer<typeof RecordInvoicePaymentSchema>) => Promise<InvoiceDto>
  reverseInvoice: (invoiceId: number) => Promise<InvoiceDto>
  listCreditNotes: () => Promise<CreditNoteDto[]>
  createCreditNote: (input: {
    invoiceId: number
    issueDate: string
    reason: string
    amount?: number
  }) => Promise<CreditNoteDto>
  printCreditNotePdf: (creditNoteId: number) => Promise<{ canceled: boolean; filePath?: string }>
  printInvoicePdf: (invoiceId: number) => Promise<ExportResult>
  listJournalEntries: () => Promise<JournalEntryDto[]>
  listJournalEntryLines: (journalEntryId: number) => Promise<JournalLineDto[]>
  createManualJournal: (input: z.infer<typeof CreateManualJournalSchema>) => Promise<JournalEntryDto>
  getAccountLedger: (accountId: number) => Promise<AccountLedgerDto>
  getTrialBalance: () => Promise<TrialBalanceRowDto[]>
  getAccountingSummary: () => Promise<AccountingSummaryDto>
  listEmployees: () => Promise<EmployeeDto[]>
  saveEmployee: (input: z.infer<typeof SaveEmployeeSchema>) => Promise<EmployeeDto>
  softDeleteEmployee: (id: number) => Promise<void>
  listPayrollRuns: (month?: string) => Promise<PayrollRunDto[]>
  generatePayrollRun: (input: z.infer<typeof GeneratePayrollSchema>) => Promise<PayrollRunDto[]>
  listDailyAttendance: (workDate: string) => Promise<HrDailyAttendanceDto[]>
  saveDailyAttendanceBatch: (
    input: z.infer<typeof BatchSaveDailyAttendanceSchema>
  ) => Promise<HrDailyAttendanceDto[]>
  getMonthlyAttendanceSummary: (month: string) => Promise<HrMonthlyAttendanceSummaryDto[]>
  exportHrAttendance: (req: z.infer<typeof ExportHrMonthSchema>) => Promise<ExportResult>
  exportHrPayroll: (req: z.infer<typeof ExportHrMonthSchema>) => Promise<ExportResult>
  printPaySlip: (req: z.infer<typeof PrintPaySlipSchema>) => Promise<ExportResult>
  getDashboard: (months?: number) => Promise<DashboardData>
  getSmartAlerts: () => Promise<SmartAlertDto[]>
  /** توقع احتياج الحبر والشبلونات والفيلم مقابل الرصيد (حل 24). */
  getSilkMaterialForecast: (input?: {
    fromDate?: string
    days?: number
  }) => Promise<import('@main/modules/silkscreen/materialForecast').SilkMaterialForecast>
  /** الموجز اليومي (حل 25). */
  getDailyBrief: (input?: {
    date?: string
  }) => Promise<import('@main/modules/reports/dailyBrief').DailyBrief>
  exportDailyBrief: (input: {
    date?: string
    format: 'pdf' | 'png'
  }) => Promise<{ canceled: boolean; filePath?: string }>
  /** إعدادات الشبكة وحالة الجهاز (حل 29). */
  getNetworkStatus: () => Promise<{
    config: import('@main/network/config').NetworkConfig
    configPath: string
    server: import('@main/network/server').NetworkServerStats | null
    localAddress: string | null
  }>
  saveNetworkConfig: (
    input: import('@main/network/config').NetworkConfig
  ) => Promise<{
    config: import('@main/network/config').NetworkConfig
    restartRequired: boolean
  }>
  testNetworkConnection: (input: {
    serverUrl: string
    token: string
  }) => Promise<{ ok: boolean; version?: string; error?: string }>
  getReport: (req: ReportRequest) => Promise<ReportResult>
  exportReport: (req: ExportReportRequest) => Promise<ExportResult>
  /** تقرير الهالك الموحّد لكل ماكينة ووردية (بند 8). */
  getWasteReport: (
    input: import('@shared/wasteReport').WasteReportInput
  ) => Promise<import('@shared/wasteReport').WasteReportResult>
  /** الماكينة والوردية المقترحين لشاشة تسجيل الإنتاج. */
  getProductionEntryDefaults: (
    input: z.infer<typeof ProductionEntryDefaultsSchema>
  ) => Promise<import('@main/modules/production/shiftDefaults').EntryDefaults>
  exportWasteReport: (
    input: import('@shared/wasteReport').WasteReportInput,
    format: 'excel' | 'pdf'
  ) => Promise<ExportResult>
  getLicenseStatus: () => Promise<LicenseStatus>
  getLicenseDiagnostics: () => Promise<LicenseDiagnostics | null>
  activateLicense: (licenseJson: string) => Promise<LicenseStatus>
  activateLicenseCode: (code: string) => Promise<LicenseActivationResult>
  /** أسعار الخطط من السيرفر — null يعني استخدم الأرقام المحفوظة في الواجهة. */
  getLicensePlans: () => Promise<LicensePlansInfo | null>
  selectLicenseFile: () => Promise<LicenseStatus | null>
  runOfflineUpdate: (packagePath?: string) => Promise<UpdateResult>
  listPartyMaster: () => Promise<Array<Record<string, unknown>>>
  savePartyMaster: (input: import('@main/modules/customers/master').SavePartyMasterInput) => Promise<{ id: number }>
  findDuplicateParties: (input: { name: string; phone?: string; taxRegNo?: string; excludeId?: number }) => Promise<import('@main/modules/customers/master').DuplicateMatchDto[]>
  checkPartyCreditLimit: (partyId: number, additionalAmountInt: number, overrideReason?: string) => Promise<ReturnType<typeof import('@main/modules/customers/master').checkPartyCreditLimit>>
  archiveParty: (partyId: number) => Promise<void>
  mergeParties: (input: { sourcePartyId: number; targetPartyId: number; confirmDifferentRoleOrStatus?: boolean }) => Promise<void>
  listPartySpecs: (partyId: number) => Promise<ReturnType<typeof import('@main/modules/customers/master').listPartySpecs>>
  savePartySpec: (input: { partyId: number; department: 'sewing' | 'silkscreen' | 'dtf_lc' | 'general'; specKey: string; specValue: string }) => Promise<void>
  savePartyPriceOverride: (input: { partyId: number; department: string; serviceOrItemCode: string; overrideMode: 'fixed' | 'discount_pct'; value: number; validFrom?: string; validTo?: string; notes?: string }) => Promise<{ id: number }>
  lookupPartyPriceOverride: (input: { partyId?: number; customerId?: number; department: string; serviceOrItemCode: string; asOfDate?: string }) => Promise<ReturnType<typeof import('@main/modules/customers/master').lookupPartyPriceOverride>>
  previewAndImportParties: (rows: import('@main/modules/customers/master').PartyImportRow[], commit: boolean) => Promise<ReturnType<typeof import('@main/modules/customers/master').previewAndImportParties>>
  exportPartiesToExcel: () => Promise<{ canceled: boolean; filePath?: string }>
  searchCustomerDirectory: (filters?: import('@main/modules/customers/customer360').CustomerSearchFilters) => Promise<ReturnType<typeof import('@main/modules/customers/customer360').searchCustomerDirectory>>
  getCustomer360: (partyId: number, opts?: { fromDate?: string; toDate?: string }) => Promise<ReturnType<typeof import('@main/modules/customers/customer360').getCustomer360>>
  addPartyActivityLog: (input: { partyId: number; activityType: 'call' | 'visit' | 'complaint' | 'note'; summary: string; followUpDate?: string; status?: 'open' | 'done' }) => Promise<{ id: number }>
  addPartyDocument: (input: { partyId: number; title: string; filePath: string }) => Promise<{ id: number }>
  getCustomerReminders: () => Promise<ReturnType<typeof import('@main/modules/customers/customer360').getCustomerReminders>>
  getCustomerReport: (kind: import('@main/modules/customers/reports').CustomerReportKind) => Promise<import('@main/modules/customers/reports').CustomerReportPayload>
  exportCustomerReport: (kind: import('@main/modules/customers/reports').CustomerReportKind, format: 'xlsx' | 'pdf') => Promise<{ canceled: boolean; filePath?: string }>
  exportCustomerStatementPdf: (partyId: number, opts?: { fromDate?: string; toDate?: string }, format?: 'pdf' | 'word' | 'xlsx') => Promise<{ canceled: boolean; filePath?: string }>
  listInvCategories: () => Promise<ReturnType<typeof import('@main/modules/inventory/inv2').listInvCategories>>
  saveInvCategory: (input: { id?: number; name: string; parentId?: number | null }) => Promise<{ id: number }>
  listItemMaster: () => Promise<ReturnType<typeof import('@main/modules/inventory/inv2').listItemMaster>>
  listPurchaseOrders: () => Promise<ReturnType<typeof import('@main/modules/inventory/inv2').listPurchaseOrders>>
  updatePurchaseOrder: (input: {
    id: number
    supplierId?: number | null
    orderedQtyBase?: number
    unitPriceEgp?: number
    expectedDate?: string
    notes?: string
  }) => Promise<{ id: number }>
  approvePurchaseOrder: (id: number) => Promise<{ id: number; status: string }>
  cancelPurchaseOrder: (id: number) => Promise<{ id: number; status: string }>
  saveItemMaster: (input: import('@main/modules/inventory/inv2').SaveItemMasterInput) => Promise<{ id: number }>
  archiveItem: (itemId: number) => Promise<void>
  generateItemVariants: (input: { parentItemId: number; colors: string[]; sizes: string[] }) => Promise<{ createdIds: number[] }>
  createAndInspectReceipt: (input: import('@main/modules/inventory/inv2').CreateReceiptInput) => Promise<{ receiptId: number; receiptNumber: string; allocatedLandedCostsInt: number[] }>
  postReceipt: (receiptId: number) => Promise<{ receiptId: number; totalOwnStockValueInt: number; supplierReturns: number[] }>
  getItemAvailability: (itemId: number, locationId?: number, ownerType?: 'own' | 'customer') => Promise<{ onHand: number; reserved: number; available: number }>
  getReorderSuggestions: () => Promise<ReturnType<typeof import('@main/modules/inventory/inv2').getReorderSuggestions>>
  createManualPurchaseOrder: (input: {
    supplierId?: number | null
    itemId: number
    orderedQtyBase: number
    unitPriceEgp?: number
    expectedDate?: string
    notes?: string
  }) => Promise<{ id: number; poNumber: string }>
  exportReorderSuggestionsExcel: () => Promise<{ canceled: boolean; filePath?: string }>
  listInvBins: (locationId?: number) => Promise<unknown[]>
  saveInvBin: (input: { locationCode: string; binCode: string; description?: string }) => Promise<{ id: number }>
  createCountSession: (input: { locationCode: string; ownerType?: 'own' | 'customer'; binId?: number | null; isBlind: boolean }) => Promise<{ sessionId: number; sessionNumber: string }>
  getCountSession: (sessionId: number) => Promise<ReturnType<typeof import('@main/modules/inventory/inv2PartB').getCountSession>>
  recordCountEntry: (sessionId: number, itemId: number, countedQty: number, varianceReason?: string) => Promise<void>
  approveCountSession: (sessionId: number) => Promise<void>
  resolveScanBarcode: (code: string) => Promise<ReturnType<typeof import('@main/modules/inventory/inv2PartB').resolveScanBarcode>>
  getStockCard: (input: { itemId: number; ownerType?: 'own' | 'customer' | 'all'; fromDate?: string; toDate?: string }) => Promise<ReturnType<typeof import('@main/modules/inventory/inv2Reports').getStockCard>>
  getInv2Report: (kind: import('@main/modules/inventory/inv2Reports').Inv2ReportKind) => Promise<ReturnType<typeof import('@main/modules/inventory/inv2Reports').getInv2ReportData>>
  exportInv2Report: (kind: import('@main/modules/inventory/inv2Reports').Inv2ReportKind, format: 'xlsx' | 'pdf' | 'word') => Promise<{ canceled: boolean; filePath?: string }>
  exportBarcodeLabelsPdf: (labels: Array<{ code: string; title: string; subtitle?: string }>, layout: 'a4_grid' | 'thermal') => Promise<{ canceled: boolean; filePath?: string }>
  getInvDashboardWidgets: () => Promise<ReturnType<typeof import('@main/modules/inventory/inv2Reports').getInvDashboardWidgets>>
  listAccountTree: () => Promise<ReturnType<typeof import('@main/modules/accounting/accCore').listAccountTree>>
  listAccountMapping: () => Promise<unknown[]>
  listFiscalPeriods: () => Promise<unknown[]>
  setFiscalPeriodStatus: (periodId: number, nextStatus: 'open' | 'closed' | 'locked', reason?: string) => Promise<void>
  reverseJournalEntryHardened: (entryId: number, entryDate: string, reason: string) => Promise<{ entryId: number; entryNumber: string }>
  listCashBoxes: () => Promise<ReturnType<typeof import('@main/modules/accounting/accTreasury').listCashBoxes>>
  createVoucher: (input: Parameters<typeof import('@main/modules/accounting/accTreasury').createVoucher>[3]) => Promise<{ voucherId: number; voucherNumber: string }>
  createCheque: (input: Parameters<typeof import('@main/modules/accounting/accTreasury').createCheque>[3]) => Promise<{ chequeId: number; status: string }>
  transitionChequeStatus: (input: Parameters<typeof import('@main/modules/accounting/accTreasury').transitionChequeStatus>[3]) => Promise<void>
  getPeriodTaxSummary: (fromDate: string, toDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/accAssetsTax').getPeriodTaxSummary>>
  registerFixedAsset: (input: Parameters<typeof import('@main/modules/accounting/accAssetsTax').registerFixedAsset>[3]) => Promise<{ id: number; assetCode: string }>
  runMonthlyDepreciation: (entryDate: string) => Promise<{ totalDeprInt: number }>
  getMonthEndCloseChecklist: (periodId: number) => Promise<ReturnType<typeof import('@main/modules/accounting/accClosing').getMonthEndCloseChecklist>>
  lockPeriodWithChecklist: (periodId: number) => Promise<void>
  runYearEndClose: (yearCode: number) => Promise<ReturnType<typeof import('@main/modules/accounting/accClosing').runYearEndClose>>
  getCashFlowStatement: (fromDate: string, toDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/cashFlow').getCashFlowStatement>>
  getGeneralLedger: (
    fromDate: string,
    toDate: string,
    opts?: { accountCode?: string; department?: string }
  ) => Promise<ReturnType<typeof import('@main/modules/accounting/accStatements').getGeneralLedger>>
  listCostCenters: () => Promise<ReturnType<typeof import('@main/modules/accounting/costCenters').listCostCenters>>
  saveCostCenter: (input: {
    id?: number
    code: string
    name: string
    isActive?: boolean
    notes?: string
  }) => Promise<{ id: number }>
  archiveCostCenter: (id: number) => Promise<{ archived: boolean; deleted: boolean }>
  getCostCenterReport: (fromDate: string, toDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/costCenters').getCostCenterReport>>
  getCostCenterLines: (code: string, fromDate: string, toDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/costCenters').getCostCenterLines>>
  pickBankStatementFile: () => Promise<{
    filePath: string
    fileName: string
    rows: Array<{ txDate: string; description: string; reference: string; amountEgp: number }>
    skipped: Array<{ line: number; reason: string }>
  } | null>
  importBankStatement: (input: {
    bankAccountCode: string
    periodFrom: string
    periodTo: string
    statementOpeningEgp: number
    statementClosingEgp: number
    fileName?: string
    rows: Array<{ txDate: string; description: string; reference: string; amountEgp: number }>
  }) => Promise<{ reconciliationId: number; matched: number; remaining: number }>
  listBankReconciliations: () => Promise<ReturnType<typeof import('@main/modules/accounting/bankReconciliation').listReconciliations>>
  getBankReconciliationDetail: (reconciliationId: number) => Promise<{
    summary: ReturnType<typeof import('@main/modules/accounting/bankReconciliation').getReconciliationSummary>
    lines: ReturnType<typeof import('@main/modules/accounting/bankReconciliation').listReconciliationLines>
    candidates: ReturnType<typeof import('@main/modules/accounting/bankReconciliation').listBookCandidates>
  }>
  autoMatchBankReconciliation: (reconciliationId: number) => Promise<{ matched: number; remaining: number }>
  matchBankStatementLine: (lineId: number, journalEntryId: number) => Promise<void>
  unmatchBankStatementLine: (lineId: number) => Promise<void>
  postBankReconciliationAdjustment: (input: {
    lineId: number
    accountCode: string
    description: string
  }) => Promise<{ entryId: number; entryNumber: string }>
  getFullTrialBalance: (fromDate: string, toDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/accStatements').getFullTrialBalance>>
  getIncomeStatement: (fromDate: string, toDate: string, opts?: { department?: string; includeElimination?: boolean }) => Promise<ReturnType<typeof import('@main/modules/accounting/accStatements').getIncomeStatement>>
  getBalanceSheet: (asOfDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/accStatements').getBalanceSheet>>
  runAccountingIntegrityCheck: () => Promise<ReturnType<typeof import('@main/modules/accounting/accStatements').runAccountingIntegrityCheck>>
  getAccountingControlsReport: () => Promise<ReturnType<typeof import('@main/modules/accounting/accStatements').getAccountingControlsReport>>
  exportFinancialStatementsPdf: (fromDate: string, toDate: string) => Promise<{ canceled: boolean; filePath?: string }>
  listExpensesV2: (filters?: { month?: string; department?: string; category?: string }) => Promise<ReturnType<typeof import('@main/modules/expenses/service').listExpensesV2>>
  createExpenseV2: (input: import('@main/modules/expenses/service').CreateExpenseV2Input) => Promise<ReturnType<typeof import('@main/modules/expenses/service').createExpenseV2>>
  reverseExpenseV2: (expenseId: number, reason: string) => Promise<void>
  getExpenseAnalytics: (fromDate: string, toDate: string) => Promise<ReturnType<typeof import('@main/modules/expenses/service').getExpenseAnalytics>>
  getUnifiedExecutiveReport: (input: { fromDate: string; toDate: string; department?: string; includeElimination?: boolean }) => Promise<ReturnType<typeof import('@main/modules/reports/unified').getUnifiedExecutiveReport>>
  exportUnifiedReport: (input: { fromDate: string; toDate: string; department?: string; includeElimination?: boolean }, format: 'xlsx' | 'pdf' | 'word') => Promise<{ canceled: boolean; filePath?: string }>
  listRecurringExpenses: () => Promise<ReturnType<typeof import('@main/modules/expenses/advanced').listRecurringExpenses>>
  saveRecurringExpense: (input: Parameters<typeof import('@main/modules/expenses/advanced').saveRecurringExpense>[1]) => Promise<{ id: number }>
  generateMonthlyRecurringExpenses: (month: string) => Promise<ReturnType<typeof import('@main/modules/expenses/advanced').generateMonthlyRecurringExpenses>>
  getExpenseMoMComparison: (month: string) => Promise<ReturnType<typeof import('@main/modules/expenses/advanced').getExpenseMoMComparison>>
  listExpenseAccruals: () => Promise<ReturnType<typeof import('@main/modules/expenses/advanced').listExpenseAccruals>>
  amortizeAccrualMonth: (accrualId: number, entryDate: string) => Promise<ReturnType<typeof import('@main/modules/accounting/accAssetsTax').amortizeAccrualMonth>>
  exportExpensesFile: (filters: { month?: string; department?: string; category?: string }, format: 'xlsx' | 'pdf') => Promise<{ canceled: boolean; filePath?: string }>
  getDepartmentOrdersDrilldown: (input: { department: string; fromDate: string; toDate: string }) => Promise<ReturnType<typeof import('@main/modules/reports/unified').getDepartmentOrdersDrilldown>>
  exportExecutiveExcelPack: (input: { fromDate: string; toDate: string; department?: string; includeElimination?: boolean }) => Promise<{ canceled: boolean; filePath?: string }>
  listHrShifts: () => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').listShifts>>
  saveHrShift: (input: Parameters<typeof import('@main/modules/hr/hrV2').saveShift>[2]) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').saveShift>>
  listHrLoans: (employeeId?: number) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').listLoans>>
  createHrLoan: (input: Parameters<typeof import('@main/modules/hr/hrV2').createLoan>[3]) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').createLoan>>
  cancelHrLoan: (loanId: number, reason: string) => Promise<void>
  listHrLeaveRequests: (employeeId?: number) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').listLeaveRequests>>
  createHrLeaveRequest: (input: Parameters<typeof import('@main/modules/hr/hrV2').createLeaveRequest>[2]) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').createLeaveRequest>>
  decideHrLeaveRequest: (requestId: number, decision: 'approved' | 'rejected') => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').decideLeaveRequest>>
  listHrBonusesPenalties: (month?: string) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').listBonusesPenalties>>
  createHrBonusPenalty: (input: Parameters<typeof import('@main/modules/hr/hrV2').createBonusPenalty>[2]) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').createBonusPenalty>>
  deleteHrBonusPenalty: (id: number) => Promise<void>
  markAllActivePresent: (workDate: string) => Promise<{ insertedCount: number }>
  disbursePayrollRun: (input: Parameters<typeof import('@main/modules/hr/hrV2').disbursePayrollRun>[3]) => Promise<{ disbursedCount: number; totalDisbursedInt: number }>
  reversePayrollRun: (month: string, reason: string) => Promise<void>
  getHrAnalytics: (month: string) => Promise<ReturnType<typeof import('@main/modules/hr/hrV2').getHrAnalytics>>
  listEmployeeShifts: (employeeId?: number) => Promise<ReturnType<typeof import('@main/modules/hr/shifts').listEmployeeShifts>>
  saveEmployeeShift: (input: Parameters<typeof import('@main/modules/hr/shifts').saveEmployeeShift>[2]) => Promise<ReturnType<typeof import('@main/modules/hr/shifts').saveEmployeeShift>>
  deleteEmployeeShift: (id: number) => Promise<void>
  listHrHolidays: () => Promise<ReturnType<typeof import('@main/modules/hr/holidays').listHolidays>>
  saveHrHoliday: (input: Parameters<typeof import('@main/modules/hr/holidays').saveHoliday>[2]) => Promise<ReturnType<typeof import('@main/modules/hr/holidays').saveHoliday>>
  deleteHrHoliday: (id: number) => Promise<void>
  runHrLeaveAccrual: (throughMonth: string) => Promise<ReturnType<typeof import('@main/modules/hr/leave').runLeaveAccrual>>
  applyHrLeaveCarryover: (year: number) => Promise<ReturnType<typeof import('@main/modules/hr/leave').applyYearEndCarryover>>
  listHrLeaveLedger: (employeeId?: number) => Promise<ReturnType<typeof import('@main/modules/hr/leave').listLeaveLedger>>
  previewHrGratuity: (input: { employeeId: number; lastWorkDate: string }) => Promise<ReturnType<typeof import('@main/modules/hr/gratuityService').previewGratuity>>
  saveHrEndOfService: (input: { employeeId: number; lastWorkDate: string; notes?: string }) => Promise<ReturnType<typeof import('@main/modules/hr/gratuityService').saveEndOfService>>
  listHrAlerts: () => Promise<ReturnType<typeof import('@main/modules/hr/hrAlerts').listHrAlerts>>
  printEmploymentContract: (employeeId: number) => Promise<{ canceled: boolean; filePath?: string }>
  listHrDevices: () => Promise<ReturnType<typeof import('@main/modules/hr/devices/store').listDevices>>
  saveHrDevice: (input: Parameters<typeof import('@main/modules/hr/devices/store').saveDevice>[2]) => Promise<ReturnType<typeof import('@main/modules/hr/devices/store').saveDevice>>
  deleteHrDevice: (id: number) => Promise<void>
  testHrDevice: (id: number) => Promise<{ ok: boolean; message: string }>
  syncHrDevice: (input: { id: number; fromDate: string; toDate: string }) => Promise<Awaited<ReturnType<typeof import('@main/modules/hr/devices/sync').syncDevice>>>
  importHrAttendanceFile: (input: { deviceId?: number | null }) => Promise<
    | { canceled: true }
    | ({ canceled: false; filePath: string } & Awaited<
        ReturnType<typeof import('@main/modules/hr/devices/sync').importAttendanceFromPath>
      >)
  >
  listHrDeviceUsers: (deviceId?: number) => Promise<ReturnType<typeof import('@main/modules/hr/devices/store').listDeviceUsers>>
  mapHrDeviceUser: (input: { id: number; employeeId: number | null }) => Promise<void>
  autoMapHrDeviceUsers: (deviceId?: number) => Promise<{ mapped: number }>
  listHrPunches: (filter?: { employeeId?: number; from?: string; to?: string; limit?: number }) => Promise<ReturnType<typeof import('@main/modules/hr/devices/store').listPunches>>
  proposeHrAttendance: (input: { month: string; employeeId?: number }) => Promise<ReturnType<typeof import('@main/modules/hr/devices/apply').proposeAttendance>>
  applyHrDeviceAttendance: (input: { employeeId: number; workDate: string; overwriteManual?: boolean }) => Promise<{ lateMinutes: number; earlyLeaveMinutes: number }>
  applyHrAttendanceProposal: (input: { month: string; employeeId?: number }) => Promise<ReturnType<typeof import('@main/modules/hr/devices/apply').applyProposal>>
  getHrAdmsStatus: () => Promise<ReturnType<typeof import('@main/modules/hr/devices/admsServer').getAdmsState>>
  startHrAdms: (port?: number) => Promise<Awaited<ReturnType<typeof import('@main/modules/hr/devices/admsServer').startAdmsServer>>>
  stopHrAdms: () => Promise<void>
  testHrAdmsPort: (port: number) => Promise<{ ok: boolean; message: string }>
  updateUser: (input: { id: number; fullName: string; role: UserRole }) => Promise<UserDto>
  resetUserPassword: (userId: number, newPassword: string) => Promise<void>
  unlockUserAccount: (userId: number) => Promise<void>
  listRoles: () => Promise<ReturnType<typeof import('@main/modules/auth/service').listRoles>>
  markAllSettingsReviewed: () => Promise<{ updatedCount: number }>
  queryAuditLogs: (filters?: import('@main/modules/system/service').AuditLogFilter) => Promise<import('@main/modules/system/service').AuditLogRowDto[]>
  exportAuditLogsExcel: (filters?: import('@main/modules/system/service').AuditLogFilter) => Promise<{ canceled: boolean; filePath?: string }>
  getSystemHealth: () => Promise<import('@main/modules/system/service').SystemHealthDto>
  exportBackupTo: () => Promise<{ canceled: boolean; filePath?: string; sizeBytes?: number }>
  listRolePermissions: (roleName?: UserRole) => Promise<import('@main/modules/auth/service').RolePermissionDto[]>
  saveRolePermission: (input: Parameters<typeof import('@main/modules/auth/service').saveRolePermission>[2]) => Promise<import('@main/modules/auth/service').RolePermissionDto>
  runDatabaseMaintenance: () => Promise<{ quickCheckOk: boolean; beforeSizeBytes: number; afterSizeBytes: number }>
  getBackupHealth: () => Promise<BackupHealthDto>
  pickSecondaryBackupFolder: () => Promise<string | null>
  exportBackupKey: () => Promise<{ canceled: boolean; filePath?: string }>
  runIntegrityCheck: () => Promise<IntegrityCheckDto>
  listIntegrityChecks: (limit?: number) => Promise<IntegrityCheckDto[]>
  listRecycleBin: (input?: { table?: string; search?: string }) => Promise<RecycleBinRowDto[]>
  restoreDeletedRecord: (table: string, recordId: number) => Promise<{ restored: boolean }>
  lockSession: () => Promise<{ locked: boolean }>
  unlockSession: (password: string) => Promise<{ locked: boolean; forcedLogout?: boolean }>
  openLogFile: () => Promise<{ path: string; opened: boolean }>
  logRendererError: (input: { message: string; stack?: string }) => Promise<{ logged: boolean }>
  previewArchiveOrders: (months?: number) => Promise<ArchivePreviewDto>
  archiveOrders: (months: number) => Promise<{ archivedCount: number; cutoffDate: string }>
  unarchiveOrder: (orderId: number) => Promise<{ restored: boolean }>
  previewExcelImport: (kind: ExcelImportKind) => Promise<ExcelImportPreviewDto | null>
  commitExcelImport: (
    kind: ExcelImportKind,
    payload: {
      parties?: PartyImportRowDto[]
      items?: ItemImportRowDto[]
      openingBalances?: OpeningBalanceImportRowDto[]
    }
  ) => Promise<ExcelImportCommitResultDto>
  getLoginHistory: (limit?: number) => Promise<import('@main/modules/system/service').AuditLogRowDto[]>
  getCompanyBranding: () => Promise<import('@main/modules/system/service').CompanyBrandingDto>
  getSewingPipelineFlow: () => Promise<import('@main/modules/sewing/shopfloor').SewingPipelineOrderDto[]>
  recordBatchFiveStages: (input: {
    productionOrderId: number
    workDate: string
    entries: import('@main/modules/sewing/shopfloor').BatchFiveStageEntryInput[]
  }) => Promise<import('@main/modules/sewing/shopfloor').BatchSheetResult>
  getSewingWorkerCards: (
    workDate: string
  ) => Promise<import('@main/modules/sewing/shopfloor').SewingWorkerCardDto[]>
  listEmployeeStageRates: () => Promise<import('@main/modules/sewing/stageRates').EmployeeStageRateDto[]>
  saveEmployeeStageRate: (input: {
    employeeId: number
    stage: import('@shared/constants').SewingStage
    pieceRateEgp: number
  }) => Promise<import('@main/modules/sewing/stageRates').EmployeeStageRateDto>
  getSilkOrderSettlementSummary: (productionOrderId: number) => Promise<import('@main/modules/silkscreen/postings').SilkSettlementSummaryDto>
  recordSilkOrderPayment: (input: Parameters<typeof import('@main/modules/silkscreen/postings').recordSilkOrderPayment>[3]) => Promise<import('@main/modules/silkscreen/postings').SilkSettlementSummaryDto>
  listCostMaterials: (department?: CostDepartmentKey) => Promise<CostMaterialDto[]>
  saveCostMaterial: (input: z.infer<typeof SaveCostMaterialSchema>) => Promise<CostMaterialDto>
  deleteCostMaterial: (id: number) => Promise<{ ok: boolean }>
  listCostRecipes: (department?: CostDepartmentKey) => Promise<CostRecipeDto[]>
  saveCostRecipe: (input: z.infer<typeof SaveCostRecipeSchema>) => Promise<CostRecipeDto>
  deleteCostRecipe: (id: number) => Promise<{ ok: boolean }>
  computeCost: (
    input: z.infer<typeof ComputeCostSchema>
  ) => Promise<CostEngineResult & { recipeId: number; recipeName: string; department: string }>
  getCostSnapshot: (refType: 'order' | 'invoice', refId: number) => Promise<CostSnapshotDto | null>
  createApprovedDepartmentOrder: (input: CreateApprovedOrderInput) => Promise<ApprovedOrderResultDto>
  exportTableXlsx: (
    kind: 'invoices' | 'production_orders' | 'cost_materials' | 'customers' | 'cost_sheet',
    id?: number
  ) => Promise<{ canceled: boolean; filePath?: string; rows?: number }>
  listApprovalLimits: () => Promise<
    Array<{
      role: string
      maxDiscountAmountInt: number
      maxDiscountPctBp: number
      maxDiscountAmountEgp: number
      maxDiscountPct: number
      updatedAt: string
    }>
  >
  setApprovalLimit: (input: {
    role: string
    maxDiscountAmountEgp: number
    maxDiscountPct: number
  }) => Promise<{ role: string; maxDiscountAmountEgp: number; maxDiscountPct: number }>
  listTechPackApprovals: (orderId: number) => Promise<
    Array<{
      id: number
      orderId: number
      kind: 'customer' | 'production'
      filePath: string
      fileHash: string
      approvedByName: string
      approvedAt: string
      note: string
    }>
  >
  attachTechPack: (
    orderId: number
  ) => Promise<{ canceled: boolean; filePath?: string; hash?: string }>
  approveTechPack: (
    orderId: number,
    kind: 'customer' | 'production',
    note?: string
  ) => Promise<{ id: number; kind: string; approvedByName: string; approvedAt: string; fileHash: string }>
  checkDiscount: (input: {
    amountInt: number
    pctBp: number
  }) => Promise<{ allowed: boolean; reason: string }>
  exportTableDoc: (
    kind: 'invoices' | 'production_orders' | 'cost_materials' | 'customers' | 'cost_sheet',
    id: number | undefined,
    format: 'pdf' | 'word'
  ) => Promise<{ canceled: boolean; filePath?: string; rows?: number }>
  exportDataset: (input: {
    title: string
    subtitle?: string
    columns: string[]
    rows: Array<Array<string | number>>
    format: 'pdf' | 'xlsx' | 'docx'
  }) => Promise<{ canceled: boolean; filePath?: string; rows?: number }>,
  exportDocument: (
    kind:
      | 'production_order'
      | 'invoice'
      | 'quotation'
      | 'credit_note'
      | 'customer_statement'
      | 'job_card'
      | 'packing_list'
      | 'issue_voucher',
    id: number,
    format: 'docx' | 'pdf' | 'xlsx'
  ) => Promise<{ canceled: boolean; filePath?: string }>
  previewDocument: (
    kind:
      | 'production_order'
      | 'invoice'
      | 'quotation'
      | 'credit_note'
      | 'customer_statement'
      | 'job_card'
      | 'packing_list'
      | 'issue_voucher',
    id: number
  ) => Promise<{ title: string; html: string }>
  getVatReturn: (input: { fromDate: string; toDate: string }) => Promise<{
    fromDate: string
    toDate: string
    vatRatePct: number
    legalReference: string
    preparedAt: string
    company: {
      name: string
      taxId: string
      commercialReg: string
      activity: string
      address: string
      phone: string
    }
    months: Array<{
      month: string
      monthLabel: string
      salesBaseInt: number
      salesVatInt: number
      purchasesBaseInt: number
      purchasesVatInt: number
      outputVatInt: number
      inputVatInt: number
      netVatInt: number
    }>
    totals: {
      salesBaseInt: number
      salesVatInt: number
      purchasesBaseInt: number
      purchasesVatInt: number
      outputVatInt: number
      inputVatInt: number
      netVatInt: number
    }
  }>
  exportVatReturn: (input: {
    fromDate: string
    toDate: string
    format: 'pdf' | 'xlsx'
  }) => Promise<{ canceled: boolean; filePath?: string }>
  // عهدة العملاء
  getCustodyOverview: (
    partyId: number
  ) => Promise<import('@main/modules/customers/custody').CustodyOverviewDto>
  recordCustodyReceipt: (
    input: import('@main/modules/customers/custody').CustodyReceiptInput
  ) => Promise<StockMovementDto>
  issueCustodyToOrder: (
    input: import('@main/modules/customers/custody').CustodyIssueInput
  ) => Promise<StockMovementDto>
  returnCustody: (
    input: import('@main/modules/customers/custody').CustodyReturnInput
  ) => Promise<StockMovementDto>
  // سجل التدقيق المرئي
  getAuditView: (
    filters?: import('@main/modules/system/auditView').AuditViewFilters
  ) => Promise<import('@main/modules/system/auditView').AuditViewResultDto>
  exportAuditView: (
    filters?: import('@main/modules/system/auditView').AuditViewFilters
  ) => Promise<{ canceled: boolean; filePath?: string; rows?: number }>
  // ——— الشبكة: إعداد الجهاز وحالة الاتصال (حل 26) ———
  getNetworkSetupState: () => Promise<import('@main/network/setup').NetworkSetupState>
  saveNetworkSetup: (
    input: import('@main/network/setup').NetworkSetupInput
  ) => Promise<import('@main/network/setup').NetworkSetupResult>
  testNetworkSetup: (input: {
    serverUrl: string
    token: string
  }) => Promise<{ ok: boolean; version?: string; error?: string }>
  getNetworkConnectionStatus: () => Promise<import('@main/network/connection').ConnectionStatus | null>
  retryNetworkConnection: () => Promise<import('@main/network/connection').ConnectionStatus | null>
  relaunchApp: () => Promise<{ ok: boolean }>
  /** اشتراك في تغيّر حالة الاتصال بالجهاز الرئيسي (وضع العميل). بيرجع إلغاء الاشتراك. */
  onNetworkStatus: (
    listener: (status: import('@main/network/connection').ConnectionStatus | null) => void
  ) => () => void
}

export const ORDER_STATUS_LIST = ORDER_STATUSES
export type {
  InventoryMovementType,
  OwnerType,
  RollStatus,
  SewingStage,
  StockLocationCode,
  UserRole
}


// ============================================================================
// محرك التكلفة: خامات وأسعار + وصفات استهلاك + نسخ مجمّدة (snapshots)
// ============================================================================

import type { CostEngineResult } from './costEngine'

export type CostDepartmentKey = 'silk_screen' | 'dtf' | 'lc' | 'sewing'

export interface CostMaterialDto {
  id: number
  department: CostDepartmentKey
  nameAr: string
  nameEn: string
  unit: string
  unitPriceEgp: number
  supplier: string
  note: string
  isActive: boolean
  updatedAt: string
}

export interface CostRecipeLineDto {
  id: number
  materialId: number
  materialName: string
  materialUnit: string
  scope: 'per_piece' | 'per_order'
  qty: number
  unit: string
  note: string
  /** تكلفة السطر بالجنيه لكل قطعة أو لكل أمر حسب النطاق. */
  costEgp: number
}

export interface CostRecipeDto {
  id: number
  department: CostDepartmentKey
  nameAr: string
  nameEn: string
  laborMinutesPerPiece: number
  laborRatePerHourEgp: number
  wastePct: number
  overheadPerPieceEgp: number
  overheadPerOrderEgp: number
  marginPct: number
  manualSellingPriceEgp: number | null
  isDefault: boolean
  isActive: boolean
  note: string
  updatedAt: string
  lines: CostRecipeLineDto[]
}

export interface CostSnapshotDto {
  id: number
  refType: 'order' | 'invoice'
  refId: number
  department: string
  recipeId: number | null
  recipeName: string
  qty: number
  materialCostEgp: number
  laborCostEgp: number
  wasteCostEgp: number
  overheadCostEgp: number
  unitCostEgp: number
  totalCostEgp: number
  unitSellingEgp: number
  totalSellingEgp: number
  profitEgp: number
  marginPct: number
  createdAt: string
}

export interface ApprovedOrderResultDto {
  orderId: number
  orderNumber: string
  department: CostDepartmentKey
  snapshot: CostSnapshotDto | null
}

export const SaveCostMaterialSchema = z.object({
  id: z.number().int().positive().optional(),
  department: z.enum(['silk_screen', 'dtf', 'lc', 'sewing']),
  nameAr: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).default(''),
  unit: z.enum(['kg', 'g', 'l', 'ml', 'm', 'm2', 'piece', 'sheet', 'hour']),
  unitPriceEgp: z.number().min(0).max(10_000_000),
  supplier: z.string().trim().max(120).default(''),
  note: z.string().trim().max(300).default(''),
  isActive: z.boolean().default(true)
})

export const CostRecipeLineSchema = z.object({
  materialId: z.number().int().positive(),
  scope: z.enum(['per_piece', 'per_order']),
  qty: z.number().min(0).max(1_000_000),
  unit: z.enum(['g', 'kg', 'ml', 'l', 'cm', 'm', 'cm2', 'm2', 'piece', 'sheet', 'hour']),
  note: z.string().trim().max(200).default('')
})

export const SaveCostRecipeSchema = z.object({
  id: z.number().int().positive().optional(),
  department: z.enum(['silk_screen', 'dtf', 'lc', 'sewing']),
  nameAr: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).default(''),
  laborMinutesPerPiece: z.number().min(0).max(100_000),
  laborRatePerHourEgp: z.number().min(0).max(1_000_000),
  wastePct: z.number().min(0).max(100),
  overheadPerPieceEgp: z.number().min(0).max(1_000_000),
  overheadPerOrderEgp: z.number().min(0).max(10_000_000),
  marginPct: z.number().gt(0).lt(100),
  manualSellingPriceEgp: z.number().min(0).max(1_000_000).nullable().default(null),
  isDefault: z.boolean().default(false),
  note: z.string().trim().max(300).default(''),
  lines: z.array(CostRecipeLineSchema).max(100)
})

export const ComputeCostSchema = z.object({
  recipeId: z.number().int().positive(),
  qty: z.number().int().min(1).max(1_000_000),
  manualSellingPriceEgp: z.number().min(0).max(1_000_000).nullable().optional()
})

export const CostSnapshotRefSchema = z.object({
  refType: z.enum(['order', 'invoice']),
  refId: z.number().int().positive()
})

/** الزمن القياسي والكفاءة (حل 23). */
export const SaveLaborStandardSchema = z.object({
  department: z.string().min(1).max(40),
  stage: z.string().min(1).max(80),
  standardMinutesPerPiece: z.number().min(0).max(10_000),
  standardMinutesPerOrder: z.number().min(0).max(100_000)
})

export const LaborEfficiencyRangeSchema = z.object({
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
})

/** سجل تغييرات الأسعار وإصدارات العرض (حل 29). */
export const PriceHistoryFilterSchema = z.object({
  entityType: z.string().max(40).optional(),
  entityId: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(1000).optional()
})

export const QuotationIdOnlySchema = z.object({ quotationId: z.number().int().positive() })

// ===== أمر البيع من عرض السعر + جدولة الآلات =====

export const SalesQuoteKindSchema = z.enum(['silk', 'dtf', 'lc'])
export const SalesOrderStatusSchema = z.enum(['draft', 'confirmed', 'delivered', 'cancelled'])

/** عرض سعر ← أمر بيع بضغطة: نفس السطور والأسعار والخصم. */
export const CreateSalesOrderFromQuoteSchema = z.object({
  quoteKind: SalesQuoteKindSchema,
  quotationId: z.number().int().positive(),
  deliveryDate: z.string().max(10).optional(),
  notes: z.string().max(2000).optional(),
  discountKind: z.enum(['none', 'percent', 'amount']).optional(),
  discountValueEgp: z.number().min(0).optional()
})

export const SalesOrderIdSchema = z.object({ salesOrderId: z.number().int().positive() })

export const SetSalesOrderStatusSchema = z.object({
  salesOrderId: z.number().int().positive(),
  status: SalesOrderStatusSchema,
  reason: z.string().max(500).optional()
})

export const ScheduleQuerySchema = z.object({
  department: z.string().max(40).optional()
})

export const SaveSchedulePlanSchema = z.object({
  entries: z
    .array(
      z.object({
        productionOrderId: z.number().int().positive(),
        stage: z.string().min(1).max(40),
        laneKey: z.string().min(1).max(80),
        seq: z.number().int().min(0).max(10000)
      })
    )
    .min(1)
    .max(500)
})

export const SaveScheduleConfigSchema = z.object({
  workdayStartHour: z.number().min(0).max(23).optional(),
  workdayMinutes: z.number().min(60).max(1440).optional(),
  queueAlertMinutes: z.number().min(0).max(10080).optional(),
  piecesPerHour: z.record(z.number().min(0).max(100000)).optional(),
  setupMinutes: z.record(z.number().min(0).max(10000)).optional()
})

export interface IpcApi {
  listSalesOrders: () => Promise<import('@main/modules/sales/orders').SalesOrderDto[]>
  getSalesOrder: (salesOrderId: number) => Promise<import('@main/modules/sales/orders').SalesOrderDto>
  createSalesOrderFromQuote: (
    input: z.infer<typeof CreateSalesOrderFromQuoteSchema>
  ) => Promise<import('@main/modules/sales/orders').SalesOrderDto>
  setSalesOrderStatus: (
    input: z.infer<typeof SetSalesOrderStatusSchema>
  ) => Promise<import('@main/modules/sales/orders').SalesOrderDto>
  getMachineSchedule: (
    input?: z.infer<typeof ScheduleQuerySchema>
  ) => Promise<import('@main/modules/scheduling/gantt').MachineScheduleDto>
  saveSchedulePlan: (
    input: z.infer<typeof SaveSchedulePlanSchema>
  ) => Promise<{ saved: number }>
  saveScheduleConfig: (
    input: z.infer<typeof SaveScheduleConfigSchema>
  ) => Promise<import('@shared/machineSchedule').ScheduleConfig>
}

/* ==========================================================================
 * النسخ الاحتياطي المجدول والتحديث التلقائي
 * كل الأنواع والقنوات الجديدة بتتضاف هنا في آخر الملف عشان ما نغيّرش ترتيب الموجود.
 * ========================================================================== */

/** مكان النسخة الاحتياطية: مجلد على الجهاز، مجلد شبكة، أو مجلد Google Drive مربوط. */
export const BACKUP_DESTINATION_KINDS = ['local', 'network', 'google_drive'] as const
export type BackupDestinationKind = (typeof BACKUP_DESTINATION_KINDS)[number]

/** تكرار النسخة التلقائية. */
export const BACKUP_FREQUENCIES = ['hourly', 'daily', 'weekly'] as const
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number]

export const BackupScheduleInputSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(BACKUP_FREQUENCIES),
  /** HH:MM بتوقيت الجهاز — بيستخدم مع daily و weekly. */
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** 0 = الأحد … 6 = السبت (مع weekly). */
  weekday: z.number().int().min(0).max(6),
  /** عدد النسخ المحفوظة؛ الأقدم بيتحذف تلقائياً. نفس حدود الإعداد في البذرة (5–365). */
  retentionCount: z.number().int().min(5).max(365),
  destinationKind: z.enum(BACKUP_DESTINATION_KINDS),
  destinationFolder: z.string().max(500)
})
export type BackupScheduleInput = z.infer<typeof BackupScheduleInputSchema>

export interface BackupScheduleDto {
  enabled: boolean
  frequency: BackupFrequency
  timeOfDay: string
  weekday: number
  retentionCount: number
  destinationKind: BackupDestinationKind
  destinationFolder: string
  /** ميعاد النسخة الجاية (ISO) — null لو الجدول مقفول. */
  nextRunAt: string | null
  lastBackupAt: string | null
  backupCount: number
  /** المجلد موجود والكتابة فيه شغالة دلوقتي. */
  destinationReady: boolean
}

export interface BackupDestinationTestDto {
  ok: boolean
  folder: string
  writable: boolean
  freeBytes: number | null
  totalBytes: number | null
  /** رسالة عربية جاهزة للعرض، أو null لو المسار سليم. */
  error: string | null
}

export const BackupDestinationPickSchema = z.object({
  kind: z.enum(BACKUP_DESTINATION_KINDS)
})

/** حالات التحديث التلقائي كما تظهر في الواجهة. */
export const UPDATE_STATUSES = [
  'idle',
  'checking',
  'available',
  'downloading',
  'downloaded',
  'up-to-date',
  'error',
  'unsupported'
] as const
export type UpdateStatus = (typeof UPDATE_STATUSES)[number]

export interface UpdateStateDto {
  status: UpdateStatus
  currentVersion: string
  availableVersion: string | null
  releaseNotes: string | null
  progressPct: number | null
  error: string | null
  lastCheckedAt: string | null
  /** الملف المتنزّل اتأكد sha512 بتاعه قبل التركيب. */
  hashVerified: boolean
  /** سبب التعطيل لو status = unsupported (نسخة portable أو تشغيل من الكود). */
  unsupportedReason: string | null
  autoCheck: boolean
  skippedVersion: string | null
}

export const UpdatePrefsSchema = z.object({
  autoCheck: z.boolean().optional(),
  skippedVersion: z.string().max(40).nullable().optional()
})
export type UpdatePrefsInput = z.infer<typeof UpdatePrefsSchema>

/**
 * قنوات الواجهة الجديدة (دمج الواجهة مع IpcApi الأصلية).
 * النسخ الاحتياطي المجدول + التحديث التلقائي.
 */
export interface IpcApi {
  getBackupSchedule: () => Promise<BackupScheduleDto>
  saveBackupSchedule: (input: BackupScheduleInput) => Promise<BackupScheduleDto>
  pickBackupDestination: (kind: BackupDestinationKind) => Promise<BackupScheduleDto | null>
  testBackupDestination: (folder?: string) => Promise<BackupDestinationTestDto>
  detectGoogleDriveFolders: () => Promise<string[]>
  getUpdateState: () => Promise<UpdateStateDto>
  checkForUpdates: () => Promise<UpdateStateDto>
  downloadUpdate: () => Promise<UpdateStateDto>
  installUpdate: () => Promise<UpdateStateDto>
  saveUpdatePrefs: (input: UpdatePrefsInput) => Promise<UpdateStateDto>
}
