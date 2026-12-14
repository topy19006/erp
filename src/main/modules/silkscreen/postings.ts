import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { postBalancedJournalEntry } from '@main/modules/accounting/service'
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

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-SS-ISS-${orderId}-${Date.now()}`,
    description: `صرف خامات سلك سكرين إلى التشغيل - ${orderNumber}`,
    referenceType: 'silk_order_issue',
    referenceId: String(orderId),
    lines: [
      { accountCode: '1310', debitInt: amountInt, creditInt: 0 },
      { accountCode: '1300', debitInt: 0, creditInt: amountInt }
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
    { accountCode: '1310', debitInt: total, creditInt: 0 }
  ]
  if (laborInt > 0) lines.push({ accountCode: '2200', debitInt: 0, creditInt: laborInt })
  if (overheadInt > 0) lines.push({ accountCode: '5260', debitInt: 0, creditInt: overheadInt })

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-SS-LOH-${orderId}-${Date.now()}`,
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

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-SS-WST-${orderId}-${Date.now()}`,
    description: `هالك تشغيل سلك سكرين - ${orderNumber}`,
    referenceType: 'silk_order_waste',
    referenceId: String(orderId),
    lines: [
      { accountCode: '5150', debitInt: wasteInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: wasteInt }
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
    postBalancedJournalEntry(sqlite, {
      entryNumber: `JE-SS-INT-${orderId}-${Date.now()}`,
      description: `تحويل خدمة طباعة داخلية للخياطة - ${orderNumber}`,
      referenceType: 'silk_internal_transfer',
      referenceId: String(orderId),
      lines: [
        { accountCode: '5100', debitInt: amountInt, creditInt: 0 },
        { accountCode: '4900', debitInt: 0, creditInt: amountInt }
      ]
    })
    return
  }

  postBalancedJournalEntry(sqlite, {
    entryNumber: `JE-SS-FG-${orderId}-${Date.now()}`,
    description: `إتمام إنتاج تام سلك سكرين - ${orderNumber}`,
    referenceType: 'silk_finished_goods',
    referenceId: String(orderId),
    lines: [
      { accountCode: '1320', debitInt: amountInt, creditInt: 0 },
      { accountCode: '1310', debitInt: 0, creditInt: amountInt }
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
  qty: number
  totalDueInt: number
  totalPaidInt: number
  remainingInt: number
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
  const remainingInt = Math.max(0, row.totalDueInt - totalPaidInt)

  return {
    ...row,
    totalPaidInt,
    remainingInt,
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
