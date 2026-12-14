import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import type { UserRole } from '@shared/constants'
import { toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { getMappedAccountCode, postHardenedJournalEntry, requireAccountingRole } from './accCore'

function nextVoucherNumber(sqlite: Database.Database, prefix: string): string {
  const yr = new Date().getFullYear()
  const row = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(voucher_number, 10) AS INTEGER)), 0) + 1 AS nextSeq
       FROM acc_vouchers WHERE voucher_number LIKE ?`
    )
    .get(`${prefix}-${yr}-%`) as { nextSeq: number }
  return `${prefix}-${yr}-${String(row.nextSeq).padStart(4, '0')}`
}

export function listCashBoxes(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT id, code, name, box_type AS boxType, account_code AS accountCode,
              balance_int AS balanceInt, custodian_name AS custodianName
       FROM acc_cash_boxes WHERE is_active = 1 ORDER BY id ASC`
    )
    .all() as Array<{
    id: number
    code: string
    name: string
    boxType: 'cash' | 'bank'
    accountCode: string
    balanceInt: number
    custodianName: string
  }>
}

export function createVoucher(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    voucherType: 'receipt' | 'payment' | 'transfer' | 'petty_settle'
    cashBoxId: number
    toCashBoxId?: number | null
    partyType?: 'customer' | 'supplier' | 'employee' | 'none'
    partyId?: number | null
    amountEgp: number
    whtRateCategory?: string | null
    whtCertNo?: string
    voucherDate: string
    notes?: string
    allocations?: Array<{ targetType: 'customer_invoice' | 'supplier_bill'; targetId: number; amountEgp: number }>
  }
) {
  requireAccountingRole(actorRole)
  const box = sqlite
    .prepare(`SELECT id, account_code AS accountCode FROM acc_cash_boxes WHERE id = ?`)
    .get(input.cashBoxId) as { id: number; accountCode: string } | undefined
  if (!box) throw new Error('الخزينة / البنك غير موجود')

  const grossInt = toMoneyInt(input.amountEgp)
  if (grossInt <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر')

  let whtInt = 0
  if (input.whtRateCategory) {
    const rateRow = sqlite
      .prepare(`SELECT rate_pct_x100 AS rateX100 FROM acc_wht_rates WHERE category_code = ?`)
      .get(input.whtRateCategory) as { rateX100: number } | undefined
    if (rateRow) {
      whtInt = new Decimal(grossInt)
        .mul(rateRow.rateX100)
        .div(10000)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    }
  }
  const netCashInt = grossInt - whtInt

  const prefix =
    input.voucherType === 'receipt'
      ? 'RV'
      : input.voucherType === 'payment'
        ? 'PV'
        : input.voucherType === 'transfer'
          ? 'TV'
          : 'PS'
  const voucherNumber = nextVoucherNumber(sqlite, prefix)
  const nowIso = new Date().toISOString()

  const tx = sqlite.transaction(() => {
    const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = []

    if (input.voucherType === 'receipt') {
      const arCode = getMappedAccountCode(sqlite, 'accounts_receivable')
      lines.push({ accountCode: box.accountCode, debitInt: netCashInt, creditInt: 0 })
      if (whtInt > 0) {
        lines.push({
          accountCode: getMappedAccountCode(sqlite, 'wht_receivable'),
          debitInt: whtInt,
          creditInt: 0
        })
      }
      lines.push({ accountCode: arCode, debitInt: 0, creditInt: grossInt })
      sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int + ? WHERE id = ?`).run(netCashInt, box.id)
      if (input.partyType === 'customer' && input.partyId) {
        sqlite.prepare(`UPDATE customers SET balance_int = balance_int - ? WHERE id = ?`).run(grossInt, input.partyId)
        sqlite.prepare(`UPDATE parties SET balance_int = balance_int - ? WHERE legacy_customer_id = ?`).run(grossInt, input.partyId)
      }
    } else if (input.voucherType === 'payment') {
      const apCode = getMappedAccountCode(sqlite, 'accounts_payable')
      lines.push({ accountCode: apCode, debitInt: grossInt, creditInt: 0 })
      lines.push({ accountCode: box.accountCode, debitInt: 0, creditInt: netCashInt })
      if (whtInt > 0) {
        lines.push({
          accountCode: getMappedAccountCode(sqlite, 'wht_payable'),
          debitInt: 0,
          creditInt: whtInt
        })
      }
      sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int - ? WHERE id = ?`).run(netCashInt, box.id)
      if (input.partyType === 'supplier' && input.partyId) {
        sqlite.prepare(`UPDATE suppliers SET balance_int = balance_int - ? WHERE id = ?`).run(grossInt, input.partyId)
        sqlite.prepare(`UPDATE parties SET balance_int = balance_int - ? WHERE legacy_supplier_id = ?`).run(grossInt, input.partyId)
      }
    } else if (input.voucherType === 'transfer') {
      const toBox = sqlite
        .prepare(`SELECT id, account_code AS accountCode FROM acc_cash_boxes WHERE id = ?`)
        .get(input.toCashBoxId) as { id: number; accountCode: string } | undefined
      if (!toBox) throw new Error('الخزينة / البنك المحول إليه غير موجود')
      lines.push({ accountCode: toBox.accountCode, debitInt: netCashInt, creditInt: 0 })
      lines.push({ accountCode: box.accountCode, debitInt: 0, creditInt: netCashInt })
      sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int - ? WHERE id = ?`).run(netCashInt, box.id)
      sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int + ? WHERE id = ?`).run(netCashInt, toBox.id)
    } else {
      // petty_settle
      lines.push({
        accountCode: getMappedAccountCode(sqlite, 'bank_charges'),
        debitInt: netCashInt,
        creditInt: 0
      })
      lines.push({ accountCode: box.accountCode, debitInt: 0, creditInt: netCashInt })
      sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = balance_int - ? WHERE id = ?`).run(netCashInt, box.id)
    }

    const je = postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'system',
      entryDate: input.voucherDate,
      description: `سند ${voucherNumber}: ${input.notes ?? ''}`,
      referenceType: 'acc_voucher',
      referenceId: voucherNumber,
      lines
    })

    const vRes = sqlite
      .prepare(
        `INSERT INTO acc_vouchers
           (voucher_number, voucher_type, cash_box_id, to_cash_box_id, party_type, party_id,
            amount_int, wht_amount_int, wht_cert_no, payment_method, voucher_date, notes,
            journal_entry_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'cash', ?, ?, ?, ?, ?)`
      )
      .run(
        voucherNumber,
        input.voucherType,
        box.id,
        input.toCashBoxId ?? null,
        input.partyType ?? 'none',
        input.partyId ?? null,
        grossInt,
        whtInt,
        input.whtCertNo ?? '',
        input.voucherDate,
        input.notes ?? '',
        je.entryId,
        actorUserId,
        nowIso
      )
    const voucherId = Number(vRes.lastInsertRowid)

    for (const alloc of input.allocations ?? []) {
      const aInt = toMoneyInt(alloc.amountEgp)
      sqlite
        .prepare(
          `INSERT INTO acc_allocations (voucher_id, target_type, target_id, amount_int, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(voucherId, alloc.targetType, alloc.targetId, aInt, nowIso)

      if (alloc.targetType === 'customer_invoice') {
        sqlite
          .prepare(`UPDATE invoices SET paid_amount_int = paid_amount_int + ? WHERE id = ?`)
          .run(aInt, alloc.targetId)
      } else {
        sqlite
          .prepare(
            `UPDATE acc_supplier_bills
             SET paid_amount_int = paid_amount_int + ?,
                 status = CASE WHEN paid_amount_int + ? >= total_amount_int THEN 'paid' ELSE 'partial' END
             WHERE id = ?`
          )
          .run(aInt, aInt, alloc.targetId)
      }
    }

    return { voucherId, voucherNumber, whtAmountInt: whtInt, netCashInt, entryId: je.entryId }
  })

  return tx()
}

export function closeDailyCashBox(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: { cashBoxId: number; countedCashEgp: number; closingDate: string }
) {
  requireAccountingRole(actorRole)
  const box = sqlite
    .prepare(`SELECT id, name, account_code AS accountCode, balance_int AS balanceInt FROM acc_cash_boxes WHERE id = ?`)
    .get(input.cashBoxId) as { id: number; name: string; accountCode: string; balanceInt: number } | undefined
  if (!box) throw new Error('الخزينة غير موجودة')

  const countedInt = toMoneyInt(input.countedCashEgp)
  const diffInt = countedInt - box.balanceInt
  if (diffInt !== 0) {
    const absDiff = Math.abs(diffInt)
    const overShortCode = getMappedAccountCode(sqlite, 'cash_over_short')
    postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'adjustment',
      entryDate: input.closingDate,
      description: `إغلاق يومية الصندوق (${box.name}) - فرق عد`,
      referenceType: 'cash_closing',
      referenceId: String(box.id),
      lines:
        diffInt > 0
          ? [
              { accountCode: box.accountCode, debitInt: absDiff, creditInt: 0 },
              { accountCode: overShortCode, debitInt: 0, creditInt: absDiff }
            ]
          : [
              { accountCode: overShortCode, debitInt: absDiff, creditInt: 0 },
              { accountCode: box.accountCode, debitInt: 0, creditInt: absDiff }
            ]
    })
    sqlite.prepare(`UPDATE acc_cash_boxes SET balance_int = ? WHERE id = ?`).run(countedInt, box.id)
  }
  return { systemBalanceInt: box.balanceInt, countedInt, diffInt }
}

export function createCheque(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    chequeNumber: string
    direction: 'received' | 'issued'
    bankName: string
    dueDate: string
    drawerName?: string
    customerId?: number | null
    supplierId?: number | null
    amountEgp: number
    bankAccountCode?: string
    issueDate: string
  }
) {
  requireAccountingRole(actorRole)
  const amountInt = toMoneyInt(input.amountEgp)
  const initialStatus = input.direction === 'received' ? 'under_collection' : 'issued'

  const tx = sqlite.transaction(() => {
    const res = sqlite
      .prepare(
        `INSERT INTO acc_cheques
           (cheque_number, direction, bank_name, due_date, drawer_name, customer_id, supplier_id,
            amount_int, status, bank_account_code, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.chequeNumber,
        input.direction,
        input.bankName,
        input.dueDate,
        input.drawerName ?? '',
        input.customerId ?? null,
        input.supplierId ?? null,
        amountInt,
        initialStatus,
        input.bankAccountCode ?? getMappedAccountCode(sqlite, 'bank_main'),
        actorUserId,
        new Date().toISOString()
      )
    const chequeId = Number(res.lastInsertRowid)

    if (input.direction === 'received') {
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.issueDate,
        description: `استلام شيك تحت التحصيل رقم ${input.chequeNumber}`,
        referenceType: 'cheque_receive',
        referenceId: String(chequeId),
        lines: [
          { accountCode: getMappedAccountCode(sqlite, 'notes_receivable'), debitInt: amountInt, creditInt: 0 },
          { accountCode: getMappedAccountCode(sqlite, 'accounts_receivable'), debitInt: 0, creditInt: amountInt }
        ]
      })
      if (input.customerId) {
        sqlite.prepare(`UPDATE customers SET balance_int = balance_int - ? WHERE id = ?`).run(amountInt, input.customerId)
        sqlite.prepare(`UPDATE parties SET balance_int = balance_int - ? WHERE legacy_customer_id = ?`).run(amountInt, input.customerId)
      }
    } else {
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.issueDate,
        description: `إصدار شيك للمورد رقم ${input.chequeNumber}`,
        referenceType: 'cheque_issue',
        referenceId: String(chequeId),
        lines: [
          { accountCode: getMappedAccountCode(sqlite, 'accounts_payable'), debitInt: amountInt, creditInt: 0 },
          { accountCode: getMappedAccountCode(sqlite, 'notes_payable'), debitInt: 0, creditInt: amountInt }
        ]
      })
      if (input.supplierId) {
        sqlite.prepare(`UPDATE suppliers SET balance_int = balance_int - ? WHERE id = ?`).run(amountInt, input.supplierId)
        sqlite.prepare(`UPDATE parties SET balance_int = balance_int - ? WHERE legacy_supplier_id = ?`).run(amountInt, input.supplierId)
      }
    }

    return { chequeId, status: initialStatus }
  })
  return tx()
}

export function transitionChequeStatus(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    chequeId: number
    nextStatus: 'deposited' | 'collected' | 'bounced' | 'endorsed' | 'cleared' | 'returned'
    actionDate: string
    bounceFeeEgp?: number
    endorsedSupplierId?: number | null
  }
) {
  requireAccountingRole(actorRole)
  const ch = sqlite
    .prepare(
      `SELECT id, cheque_number AS chequeNumber, direction, customer_id AS customerId,
              supplier_id AS supplierId, amount_int AS amountInt, status,
              bank_account_code AS bankAccountCode
       FROM acc_cheques WHERE id = ?`
    )
    .get(input.chequeId) as
    | {
        id: number
        chequeNumber: string
        direction: 'received' | 'issued'
        customerId: number | null
        supplierId: number | null
        amountInt: number
        status: string
        bankAccountCode: string
      }
    | undefined
  if (!ch) throw new Error('الشيك غير موجود')

  const tx = sqlite.transaction(() => {
    const notesRec = getMappedAccountCode(sqlite, 'notes_receivable')
    const notesPay = getMappedAccountCode(sqlite, 'notes_payable')
    const arCode = getMappedAccountCode(sqlite, 'accounts_receivable')
    const apCode = getMappedAccountCode(sqlite, 'accounts_payable')

    if (input.nextStatus === 'collected') {
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.actionDate,
        description: `تحصيل شيك رقم ${ch.chequeNumber}`,
        referenceType: 'cheque_collect',
        referenceId: String(ch.id),
        lines: [
          { accountCode: ch.bankAccountCode, debitInt: ch.amountInt, creditInt: 0 },
          { accountCode: notesRec, debitInt: 0, creditInt: ch.amountInt }
        ]
      })
    } else if (input.nextStatus === 'bounced') {
      const feeInt = toMoneyInt(input.bounceFeeEgp ?? 0)
      const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = [
        { accountCode: arCode, debitInt: ch.amountInt + feeInt, creditInt: 0 },
        { accountCode: notesRec, debitInt: 0, creditInt: ch.amountInt }
      ]
      if (feeInt > 0) {
        lines.push({ accountCode: ch.bankAccountCode, debitInt: 0, creditInt: feeInt })
      }
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.actionDate,
        description: `ارتداد شيك رقم ${ch.chequeNumber}`,
        referenceType: 'cheque_bounce',
        referenceId: String(ch.id),
        lines
      })
      if (ch.customerId) {
        sqlite
          .prepare(`UPDATE customers SET balance_int = balance_int + ? WHERE id = ?`)
          .run(ch.amountInt + feeInt, ch.customerId)
        sqlite
          .prepare(`UPDATE parties SET balance_int = balance_int + ? WHERE legacy_customer_id = ?`)
          .run(ch.amountInt + feeInt, ch.customerId)
      }
    } else if (input.nextStatus === 'endorsed') {
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.actionDate,
        description: `تظهير شيك رقم ${ch.chequeNumber} لمورد`,
        referenceType: 'cheque_endorse',
        referenceId: String(ch.id),
        lines: [
          { accountCode: apCode, debitInt: ch.amountInt, creditInt: 0 },
          { accountCode: notesRec, debitInt: 0, creditInt: ch.amountInt }
        ]
      })
    } else if (input.nextStatus === 'cleared') {
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.actionDate,
        description: `صرف شيك صادر رقم ${ch.chequeNumber}`,
        referenceType: 'cheque_clear',
        referenceId: String(ch.id),
        lines: [
          { accountCode: notesPay, debitInt: ch.amountInt, creditInt: 0 },
          { accountCode: ch.bankAccountCode, debitInt: 0, creditInt: ch.amountInt }
        ]
      })
    } else if (input.nextStatus === 'returned') {
      postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
        journalType: 'system',
        entryDate: input.actionDate,
        description: `ارتجاع شيك صادر رقم ${ch.chequeNumber}`,
        referenceType: 'cheque_return',
        referenceId: String(ch.id),
        lines: [
          { accountCode: notesPay, debitInt: ch.amountInt, creditInt: 0 },
          { accountCode: apCode, debitInt: 0, creditInt: ch.amountInt }
        ]
      })
      if (ch.supplierId) {
        sqlite.prepare(`UPDATE suppliers SET balance_int = balance_int + ? WHERE id = ?`).run(ch.amountInt, ch.supplierId)
      }
    }

    sqlite
      .prepare(`UPDATE acc_cheques SET status = ?, bounce_fee_int = ? WHERE id = ?`)
      .run(input.nextStatus, toMoneyInt(input.bounceFeeEgp ?? 0), ch.id)

    writeAuditLog(sqlite, {
      userId: actorUserId,
      action: `ACC_CHEQUE_${input.nextStatus.toUpperCase()}`,
      tableName: 'acc_cheques',
      recordId: String(ch.id),
      newValue: input
    })
  })
  tx()
}

export function createSupplierBill(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    supplierId: number
    billType?: 'bill' | 'debit_note'
    subtotalEgp: number
    vatTreatment: 'taxable' | 'exempt' | 'zero_rated' | 'non_deductible'
    billDate: string
    dueDate: string
  }
) {
  requireAccountingRole(actorRole)
  const vatRow = sqlite.prepare(`SELECT value FROM app_settings WHERE key = 'vat_rate_pct'`).get() as
    | { value: string }
    | undefined
  const vatRate = Number(vatRow?.value ?? 14)

  const subtotalInt = toMoneyInt(input.subtotalEgp)
  const vatInt =
    input.vatTreatment === 'taxable'
      ? new Decimal(subtotalInt).mul(vatRate).div(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
      : input.vatTreatment === 'non_deductible'
        ? new Decimal(subtotalInt).mul(vatRate).div(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
        : 0

  const deductibleVatInt = input.vatTreatment === 'taxable' ? vatInt : 0
  const expenseOrInvInt = subtotalInt + (input.vatTreatment === 'non_deductible' ? vatInt : 0)
  const totalInt = subtotalInt + vatInt

  const yr = new Date().getFullYear()
  const seq = sqlite
    .prepare(
      `SELECT COALESCE(MAX(CAST(substr(bill_number, 11) AS INTEGER)), 0) + 1 AS nextSeq
       FROM acc_supplier_bills WHERE bill_number LIKE ?`
    )
    .get(`BILL-${yr}-%`) as { nextSeq: number }
  const billNumber = `BILL-${yr}-${String(seq.nextSeq).padStart(4, '0')}`

  const tx = sqlite.transaction(() => {
    const res = sqlite
      .prepare(
        `INSERT INTO acc_supplier_bills
           (bill_number, supplier_id, bill_type, subtotal_int, vat_amount_int, vat_treatment,
            total_amount_int, paid_amount_int, bill_date, due_date, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'open', ?)`
      )
      .run(
        billNumber,
        input.supplierId,
        input.billType ?? 'bill',
        subtotalInt,
        vatInt,
        input.vatTreatment,
        totalInt,
        input.billDate,
        input.dueDate,
        new Date().toISOString()
      )

    const apCode = getMappedAccountCode(sqlite, 'accounts_payable')
    const invCode = getMappedAccountCode(sqlite, 'inventory')
    const vatInCode = getMappedAccountCode(sqlite, 'vat_input')

    const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = [
      { accountCode: invCode, debitInt: expenseOrInvInt, creditInt: 0 }
    ]
    if (deductibleVatInt > 0) {
      lines.push({ accountCode: vatInCode, debitInt: deductibleVatInt, creditInt: 0 })
    }
    lines.push({ accountCode: apCode, debitInt: 0, creditInt: totalInt })

    postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'system',
      entryDate: input.billDate,
      description: `فاتورة مورد ${billNumber}`,
      referenceType: 'supplier_bill',
      referenceId: String(res.lastInsertRowid),
      lines
    })

    sqlite.prepare(`UPDATE suppliers SET balance_int = balance_int + ? WHERE id = ?`).run(totalInt, input.supplierId)
    sqlite.prepare(`UPDATE parties SET balance_int = balance_int + ? WHERE legacy_supplier_id = ?`).run(totalInt, input.supplierId)

    return { billId: Number(res.lastInsertRowid), billNumber, totalInt, vatInt }
  })
  return tx()
}

export function reconcileSubledgersToControlAccounts(sqlite: Database.Database) {
  const arSub = (
    sqlite
      .prepare(`SELECT COALESCE(SUM(balance_int), 0) AS totalInt FROM customers WHERE deleted_at IS NULL`)
      .get() as { totalInt: number }
  ).totalInt
  const apSub = (
    sqlite
      .prepare(`SELECT COALESCE(SUM(balance_int), 0) AS totalInt FROM suppliers WHERE deleted_at IS NULL`)
      .get() as { totalInt: number }
  ).totalInt

  const arCtrlCode = getMappedAccountCode(sqlite, 'accounts_receivable')
  const apCtrlCode = getMappedAccountCode(sqlite, 'accounts_payable')
  const arCtrl = (
    sqlite.prepare(`SELECT balance_int AS b FROM accounts WHERE code = ?`).get(arCtrlCode) as { b: number }
  ).b
  const apCtrl = (
    sqlite.prepare(`SELECT balance_int AS b FROM accounts WHERE code = ?`).get(apCtrlCode) as { b: number }
  ).b

  return {
    arSubledgerInt: arSub,
    arControlInt: arCtrl,
    apSubledgerInt: apSub,
    apControlInt: apCtrl
  }
}
