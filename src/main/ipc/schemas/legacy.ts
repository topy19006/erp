import { z } from 'zod'
import { EXPENSE_CATEGORIES } from '@shared/constants'

/**
 * مخططات الأوامر التي كانت تمرّر مدخلاتها إلى الخدمة بلا تحقق.
 * الحقول المعروفة مفروضة هنا، والحقول الإضافية تمر كما هي (.passthrough)
 * حتى لا تُحذف بيانات ترسلها الواجهة قبل أن تُوثّق في المخطط.
 */

const money = z.number().finite()
const positiveInt = z.number().int().positive()

export const PartiesMasterSaveInputSchema = z
  .object({
    id: positiveInt.optional(),
    partyRole: z.string().min(1),
    partyType: z.string().min(1),
    name: z.string().trim().min(1),
    tradeName: z.string().optional(),
    phone: z.string().optional(),
    taxRegNo: z.string().optional(),
    commRegNo: z.string().optional(),
    status: z.string().optional(),
    sourceNotes: z.string().optional(),
    tags: z.array(z.string()).optional(),
    paymentTermsDays: z.number().int().nonnegative().optional(),
    creditLimitEgp: money.optional(),
    openingBalanceEgp: money.optional(),
    openingBalanceType: z.enum(['debit', 'credit']).optional(),
    openingBalanceDate: z.string().optional(),
    defaultDiscountPct: z.number().optional(),
    contacts: z
      .array(
        z
          .object({
            name: z.string().trim().min(1),
            role: z.string().optional(),
            phone: z.string().optional(),
            email: z.string().optional(),
            isPrimary: z.boolean().optional()
          })
          .passthrough()
      )
      .optional()
  })
  .passthrough()

export const CustomersSearchDirectoryInputSchema = z
  .object({
    search: z.string().optional(),
    partyType: z.string().optional(),
    status: z.string().optional(),
    tag: z.string().optional(),
    hasOverdue: z.boolean().optional(),
    overCreditLimit: z.boolean().optional(),
    hasCustody: z.boolean().optional()
  })
  .passthrough()

export const Inv2SaveItemInputSchema = z
  .object({
    id: positiveInt.optional(),
    sku: z.string().trim().min(1),
    name: z.string().trim().min(1),
    unit: z.string().trim().min(1),
    category: z.string().optional(),
    categoryId: positiveInt.nullable().optional(),
    itemType: z.string().optional(),
    trackingMode: z.enum(['none', 'roll', 'lot']).optional(),
    minQty: z.number().nonnegative().optional(),
    maxQty: z.number().nonnegative().optional(),
    reorderQty: z.number().nonnegative().optional(),
    leadTimeDays: z.number().int().nonnegative().optional(),
    defaultLocationId: positiveInt.nullable().optional(),
    defaultSupplierId: positiveInt.nullable().optional(),
    shelfLifeDays: z.number().int().nonnegative().nullable().optional(),
    photoPath: z.string().optional(),
    barcode: z.string().optional(),
    notes: z.string().optional(),
    units: z
      .array(
        z.object({
          unitName: z.string().min(1),
          unitRole: z.enum(['purchase', 'issue', 'both']),
          factorToBase: z.number().positive()
        })
      )
      .optional()
  })
  .passthrough()

const receiptLine = z
  .object({
    itemId: positiveInt,
    unitName: z.string().min(1),
    factorToBase: z.number().positive(),
    receivedQty: z.number().nonnegative(),
    acceptedQty: z.number().nonnegative(),
    rejectedQty: z.number().nonnegative(),
    rejectReason: z.string().optional(),
    unitPriceEgp: money,
    weightKg: z.number().nonnegative().optional(),
    lotNo: z.string().optional(),
    supplierLot: z.string().optional(),
    expiryDate: z.string().optional(),
    fabricActualWidthCm: z.number().optional(),
    fabricActualLengthM: z.number().optional(),
    fabricDefectsCount: z.number().int().nonnegative().optional(),
    fabricShrinkagePct: z.number().optional()
  })
  .passthrough()

export const Inv2CreateReceiptInputSchema = z
  .object({
    supplierId: positiveInt.nullable().optional(),
    poId: positiveInt.nullable().optional(),
    ownerType: z.enum(['own', 'customer']),
    ownerCustomerId: positiveInt.nullable().optional(),
    deliveryNoteNo: z.string().optional(),
    landedCostMethod: z.enum(['value', 'weight', 'qty']).optional(),
    landedCostTotalEgp: money.optional(),
    notes: z.string().optional(),
    lines: z.array(receiptLine).min(1)
  })
  .passthrough()

const voucherAllocation = z.object({
  targetType: z.enum(['customer_invoice', 'supplier_bill']),
  targetId: positiveInt,
  amountEgp: money
})

export const AccCreateVoucherInputSchema = z
  .object({
    voucherType: z.enum(['receipt', 'payment', 'transfer', 'petty_settle']),
    cashBoxId: positiveInt,
    toCashBoxId: positiveInt.nullable().optional(),
    partyType: z.enum(['customer', 'supplier', 'employee', 'none']).optional(),
    partyId: positiveInt.nullable().optional(),
    amountEgp: money.positive(),
    whtRateCategory: z.string().nullable().optional(),
    whtCertNo: z.string().optional(),
    voucherDate: z.string().min(1),
    notes: z.string().optional(),
    allocations: z.array(voucherAllocation).optional()
  })
  .passthrough()

export const AccCreateChequeInputSchema = z
  .object({
    chequeNumber: z.string().trim().min(1),
    direction: z.enum(['received', 'issued']),
    bankName: z.string().trim().min(1),
    dueDate: z.string().min(1),
    drawerName: z.string().optional(),
    customerId: positiveInt.nullable().optional(),
    supplierId: positiveInt.nullable().optional(),
    amountEgp: money.positive(),
    bankAccountCode: z.string().optional(),
    issueDate: z.string().min(1)
  })
  .passthrough()

export const AccTransitionChequeInputSchema = z
  .object({
    chequeId: positiveInt,
    nextStatus: z.enum(['deposited', 'collected', 'bounced', 'endorsed', 'cleared', 'returned']),
    actionDate: z.string().min(1),
    bounceFeeEgp: money.optional(),
    endorsedSupplierId: positiveInt.nullable().optional()
  })
  .passthrough()

export const AccRegisterAssetInputSchema = z
  .object({
    name: z.string().trim().min(1),
    category: z.string().trim().min(1),
    costEgp: money.positive(),
    residualValueEgp: money.nonnegative().optional(),
    usefulLifeMonths: z.number().int().positive(),
    purchaseDate: z.string().min(1),
    department: z.string().optional(),
    location: z.string().optional(),
    serialNo: z.string().optional()
  })
  .passthrough()

export const ExpensesCreateV2InputSchema = z
  .object({
    title: z.string().trim().min(1),
    category: z.enum(EXPENSE_CATEGORIES),
    amount: money.positive(),
    vatTreatment: z.enum(['taxable', 'exempt', 'non_deductible']),
    department: z.string().optional(),
    cashBoxId: positiveInt.nullable().optional(),
    paymentMethod: z.enum(['cash', 'bank']),
    expenseDate: z.string().min(1),
    attachmentPath: z.string().optional(),
    notes: z.string().optional()
  })
  .passthrough()
