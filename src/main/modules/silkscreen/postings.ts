import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { postSystemJournalEntry } from '@main/modules/accounting/service'
import { getMappedAccountCode, postHardenedJournalEntry } from '@main/modules/accounting/accCore'
import { writeAuditLog } from '@main/services/audit'

export function postSilkMaterialIssueToWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  ownerType: 'own' | 'customer'
): void {
  // Customer custody blanks/materials NEVER post journal entries
  if (ownerType === 'customer' || amountInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `صرف خامات سلك سكرين إلى التشغيل - ${orderNumber}`,
    referenceType: 'silk_order_issue',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: amountInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'inventory'), debitInt: 0, creditInt: amountInt }
    ]
  })
}

export function postSilkLaborAndOverheadToWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  laborInt: number,
  overheadInt: number
): void {
  const total = laborInt + overheadInt
  if (total <= 0) return

  const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = [
    { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: total, creditInt: 0 }
  ]
  if (laborInt > 0) lines.push({ accountCode: getMappedAccountCode(sqlite, 'wages_payable'), debitInt: 0, creditInt: laborInt })
  if (overheadInt > 0) lines.push({ accountCode: getMappedAccountCode(sqlite, 'overhead_applied'), debitInt: 0, creditInt: overheadInt })

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `تحميل عمالة ومصاريف سلك سكرين - ${orderNumber}`,
    referenceType: 'silk_order_loh',
    referenceId: String(orderId),
    lines
  })
}

export function postSilkWasteFromWip(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  wasteInt: number,
  ownerType: 'own' | 'customer'
): void {
  if (ownerType === 'customer' || wasteInt <= 0) return

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `هالك تشغيل سلك سكرين - ${orderNumber}`,
    referenceType: 'silk_order_waste',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'production_waste'), debitInt: wasteInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: wasteInt }
    ]
  })
}

export function postSilkCompletion(
  sqlite: Database.Database,
  orderNumber: string,
  orderId: number,
  amountInt: number,
  sourceType: 'internal_sewing' | 'external'
): void {
  if (amountInt <= 0) return

  if (sourceType === 'internal_sewing') {
    // Internal-service transfer to sewing with elimination account 4900
    postSystemJournalEntry(sqlite, {
      journalType: 'system',
      description: `تحويل خدمة طباعة داخلية للخياطة - ${orderNumber}`,
      referenceType: 'silk_internal_transfer',
      referenceId: String(orderId),
      lines: [
        { accountCode: getMappedAccountCode(sqlite, 'cogs'), debitInt: amountInt, creditInt: 0 },
        { accountCode: getMappedAccountCode(sqlite, 'internal_elimination'), debitInt: 0, creditInt: amountInt }
      ]
    })
    return
  }

  postSystemJournalEntry(sqlite, {
    journalType: 'system',
    description: `إتمام إنتاج تام سلك سكرين - ${orderNumber}`,
    referenceType: 'silk_finished_goods',
    referenceId: String(orderId),
    lines: [
      { accountCode: getMappedAccountCode(sqlite, 'finished_goods'), debitInt: amountInt, creditInt: 0 },
      { accountCode: getMappedAccountCode(sqlite, 'wip'), debitInt: 0, creditInt: amountInt }
    ]
  })
}

export interface SilkSettlementPaymentDto {
  id: number
  cashBoxId: number
  cashBoxName: string
  amountInt: number
  paymentMethod: string
  paymentDate: string
  notes: string
  journalEntryId: number | null
  createdAt: string
}

export interface SilkSettlementSummaryDto {
  productionOrderId: number
  orderNumber: string
  customerName: string
  sourceType: 'internal_sewing' | 'external'
  /** الكمية المطلوبة على الأمر. */
  qty: number
  /** الكمية المطبوعة فعليًا من سجلات التشغيل. */
  printedQty: number
  /** الكمية اللي بتتحاسب عليها الفاتورة: المطبوع لو أكبر من صفر، وإلا المطلوب. */
  billableQty: number
  unitPriceInt: number
  totalDueInt: number
  totalPaidInt: number
  remainingInt: number
  /** حالة السداد الثلاثية: غير مدفوع / جزئي / كامل. */
  paymentStatus: 'unpaid' | 'partial' | 'paid'
  /** اتسدد بالكامل (مدفوع ≥ المستحق والمستحق أكبر من صفر). */
  isSettled: boolean
  payments: SilkSettlementPaymentDto[]
}

export function getSilkOrderSettlementSummary(
  sqlite: Database.Database,
  productionOrderId: number
): SilkSettlementSummaryDto {
  const row = sqlite
    .prepare(
      `SELECT po.id AS productionOrderId, po.order_number AS orderNumber,
              COALESCE(c.name, '') AS customerName,
              COALESCE(sod.source_type, 'external') AS sourceType,
              po.qty, po.selling_price_int AS totalDueInt
       FROM production_orders po
       LEFT JOIN customers c ON c.id = po.customer_id
       LEFT JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ? AND po.deleted_at IS NULL`
    )
    .get(productionOrderId) as
    | {
        productionOrderId: number
        orderNumber: string
        customerName: string
        sourceType: 'internal_sewing' | 'external'
        qty: number
        totalDueInt: number
      }
    | undefined
  if (!row) throw new Error('أمر السلك سكرين غير موجود')

  // الفوترة على الكمية المنتجة فعليًا: لو الفني سجّل إنتاج، المستحق بيتحسب على المطبوع،
  // وإلا بيرجع للكمية المطلوبة. المتبقي بيتحسب على نفس الأساس.
  const printed = sqlite
    .prepare(
      `SELECT COALESCE(SUM(good_qty), 0) AS printedQty
       FROM silk_stage_logs WHERE production_order_id = ?`
    )
    .get(productionOrderId) as { printedQty: number }
  const printedQty = Math.max(0, printed.printedQty ?? 0)
  const billableQty = printedQty > 0 ? printedQty : row.qty
  const unitPriceInt = row.qty > 0 ? Math.round(row.totalDueInt / row.qty) : 0
  const totalDueInt = unitPriceInt * billableQty

  const payments = sqlite
    .prepare(
      `SELECT p.id, p.cash_box_id AS cashBoxId, COALESCE(b.name, '') AS cashBoxName,
              p.amount_int AS amountInt, p.payment_method AS paymentMethod,
              p.payment_date AS paymentDate, p.notes, p.journal_entry_id AS journalEntryId,
              p.created_at AS createdAt
       FROM silk_order_payments p
       LEFT JOIN acc_cash_boxes b ON b.id = p.cash_box_id
       WHERE p.production_order_id = ?
       ORDER BY p.id DESC`
    )
    .all(productionOrderId) as SilkSettlementPaymentDto[]

  const totalPaidInt = payments.reduce((s, p) => s + p.amountInt, 0)
  const remainingInt = Math.max(0, totalDueInt - totalPaidInt)

  const paymentStatus: 'unpaid' | 'partial' | 'paid' =
    totalPaidInt <= 0 ? 'unpaid' : totalDueInt > 0 && totalPaidInt >= totalDueInt ? 'paid' : 'partial'

  return {
    ...row,
    printedQty,
    billableQty,
    unitPriceInt,
    totalDueInt,
    totalPaidInt,
    remainingInt,
    paymentStatus,
    isSettled: totalDueInt > 0 && totalPaidInt >= totalDueInt,
    payments
  }
}

export function recordSilkOrderPayment(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    productionOrderId: number
    cashBoxId: number
    amountEgp: number
    paymentMethod: 'cash' | 'bank' | 'transfer'
    paymentDate: string
    notes?: string
  }
): SilkSettlementSummaryDto {
  const amountInt = toMoneyInt(input.amountEgp)
  if (amountInt <= 0) throw new Error('مبلغ التحصيل يجب أن يكون أكبر من صفر')

  const nowIso = new Date().toISOString()

  sqlite.transaction(() => {
    const summary = getSilkOrderSettlementSummary(sqlite, input.productionOrderId)
    if (amountInt > summary.remainingInt && summary.remainingInt > 0) {
      throw new Error('المبلغ المدخل يتجاوز المتبقي المستحق على أمر الطباعة')
    }

    const box = sqlite
      .prepare(`SELECT id, name, account_code AS accountCode FROM acc_cash_boxes WHERE id = ? AND is_active = 1`)
      .get(input.cashBoxId) as { id: number; name: string; accountCode: string } | undefined
    if (!box) throw new Error('الخزينة أو البنك غير موجود')

    const creditAcc =
      summary.sourceType === 'internal_sewing'
        ? getMappedAccountCode(sqlite, 'internal_elimination')
        : getMappedAccountCode(sqlite, 'sales_revenue')

    const je = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'system',
      entryDate: input.paymentDate,
      description: `تحصيل أمر سلك سكرين ${summary.orderNumber} (${box.name})`,
      referenceType: 'silk_settlement',
      referenceId: String(input.productionOrderId),
      lines: [
        { accountCode: box.accountCode, debitInt: amountInt, creditInt: 0, department: 'silk_screen' },
        { accountCode: creditAcc, debitInt: 0, creditInt: amountInt, department: 'silk_screen' }
      ]
    })

    sqlite
      .prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int + ? WHERE id = ?`)
      .run(amountInt, box.id)

    sqlite
      .prepare(
        `INSERT INTO silk_order_payments
         (production_order_id, cash_box_id, amount_int, payment_method, payment_date, notes, journal_entry_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.productionOrderId,
        box.id,
        amountInt,
        input.paymentMethod,
        input.paymentDate,
        input.notes ?? '',
        je.entryId,
        actorUserId,
        nowIso
      )

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: 'SILK_ORDER_PAYMENT',
      tableName: 'silk_order_payments',
      recordId: String(input.productionOrderId),
      newValue: { amountInt, cashBoxId: box.id, journalEntryId: je.entryId }
    })
  })()

  return getSilkOrderSettlementSummary(sqlite, input.productionOrderId)
}
