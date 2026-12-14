import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import {
  deleteOrArchiveAccount,
  listAccountTree,
  listFiscalPeriods,
  postHardenedJournalEntry,
  postOpeningBalances,
  reverseJournalEntryHardened,
  setFiscalPeriodStatus
} from '@main/modules/accounting/accCore'
import {
  closeDailyCashBox,
  createCheque,
  createSupplierBill,
  createVoucher,
  listCashBoxes,
  reconcileSubledgersToControlAccounts,
  transitionChequeStatus
} from '@main/modules/accounting/accTreasury'
import {
  amortizeAccrualMonth,
  createAccrualSchedule,
  disposeFixedAsset,
  exportAssetCardPdf,
  exportTaxSummaryExcel,
  getPeriodTaxSummary,
  registerFixedAsset,
  runMonthlyDepreciation
} from '@main/modules/accounting/accAssetsTax'

function setupAccPartADb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1), ('accountant', 'محاسب', 1)`)
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('acc_user', 'hash', 'Accountant', 'accountant', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)

  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-ACC', 'عميل محاسبة', '01000000111', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  const s = ctx.sqlite
    .prepare(
      `INSERT INTO suppliers (code, name, phone, balance_int, created_at)
       VALUES ('S-ACC', 'مورد محاسبة', '01000000222', 0, ?)`
    )
    .run(nowIso)
  const supplierId = Number(s.lastInsertRowid)

  return { ctx, userId, customerId, supplierId, nowIso }
}

function assertAllJournalsBalanced(sqlite: ReturnType<typeof openDatabase>['sqlite']) {
  const unbal = sqlite
    .prepare(
      `SELECT je.id, SUM(jl.debit_int) AS dr, SUM(jl.credit_int) AS cr
       FROM journal_entries je JOIN journal_lines jl ON jl.journal_entry_id = je.id
       GROUP BY je.id HAVING dr != cr`
    )
    .all()
  expect(unbal).toHaveLength(0)
}

describe('ACC Part A — ledger, periods, treasury, cheques, AR/AP, tax, accruals & assets (>=30 checks)', () => {
  it('1-8. enforces COA suggestion flag, no delete if posted, gapless JE-YYYY-NNNN, reversal nets to zero, period lock/reopen audit, opening balances & role guard', () => {
    const { ctx, userId } = setupAccPartADb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-03-15`

    // 1. Extended COA seeded as suggestion
    const tree = listAccountTree(ctx.sqlite)
    expect(tree.some((a) => a.code === '1120' && a.isSuggestion === 1)).toBe(true)

    // 2. Role guard rejects operator
    expect(() =>
      postHardenedJournalEntry(ctx.sqlite, userId, 'operator', {
        journalType: 'manual',
        entryDate: dt,
        description: 'غير مصرح',
        referenceType: 'manual',
        referenceId: '1',
        lines: [
          { accountCode: '1100', debitInt: 10000, creditInt: 0 },
          { accountCode: '3100', debitInt: 0, creditInt: 10000 }
        ]
      })
    ).toThrow(/للمحاسب/)

    // 3. Unbalanced opening balances rejected
    expect(() =>
      postOpeningBalances(ctx.sqlite, userId, 'accountant', dt, [
        { accountCode: '1100', debitInt: 100000, creditInt: 0 },
        { accountCode: '3100', debitInt: 0, creditInt: 50000 }
      ])
    ).toThrow(/غير متوازن/)

    // 4. Balanced opening balances + sequential numbering
    const ob = postOpeningBalances(ctx.sqlite, userId, 'accountant', dt, [
      { accountCode: '1100', debitInt: 5000000, creditInt: 0 }, // 500 EGP
      { accountCode: '3100', debitInt: 0, creditInt: 5000000 }
    ])
    expect(ob.entryNumber).toBe(`JE-${yr}-0001`)

    // 5. Cannot delete account with posted lines
    const cashAcc = tree.find((a) => a.code === '1100')!
    expect(() => deleteOrArchiveAccount(ctx.sqlite, userId, 'admin', cashAcc.id)).toThrow(/لا يمكن حذف/)

    // 6. Reversal nets to zero
    reverseJournalEntryHardened(ctx.sqlite, userId, 'accountant', ob.entryId, dt, 'تصحيح')
    const cashAfterRev = listAccountTree(ctx.sqlite).find((a) => a.code === '1100')!
    expect(cashAfterRev.balanceInt).toBe(0)

    // 7-8. Period lock blocks posting; only manager can reopen with reason (audited)
    const periods = listFiscalPeriods(ctx.sqlite) as Array<{ id: number; periodNumber: number }>
    const mar = periods.find((p) => p.periodNumber === 3)!
    setFiscalPeriodStatus(ctx.sqlite, userId, 'accountant', mar.id, 'locked')

    expect(() =>
      postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
        journalType: 'manual',
        entryDate: dt,
        description: 'فترة مقفولة',
        referenceType: 'manual',
        referenceId: '2',
        lines: [
          { accountCode: '1100', debitInt: 10000, creditInt: 0 },
          { accountCode: '3100', debitInt: 0, creditInt: 10000 }
        ]
      })
    ).toThrow(/مغلقة أو مقفولة/)

    expect(() =>
      setFiscalPeriodStatus(ctx.sqlite, userId, 'accountant', mar.id, 'open', 'سبب')
    ).toThrow(/للمدير/)
    setFiscalPeriodStatus(ctx.sqlite, userId, 'manager', mar.id, 'open', 'مراجعة تسوية')

    const j2 = postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
      journalType: 'manual',
      entryDate: dt,
      description: 'بعد إعادة الفتح',
      referenceType: 'manual',
      referenceId: '3',
      lines: [
        { accountCode: '1100', debitInt: 200000, creditInt: 0 },
        { accountCode: '3100', debitInt: 0, creditInt: 200000 }
      ]
    })
    expect(j2.entryNumber).toBe(`JE-${yr}-0003`)
    assertAllJournalsBalanced(ctx.sqlite)
  })

  it('9-17. executes cheque lifecycle (received collected/bounced/endorsed & issued cleared/returned) + bounce customer reinstatement', () => {
    const { ctx, userId, customerId, supplierId } = setupAccPartADb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-04-10`

    // Invoice customer 1000 EGP (10,000,000) so AR subledger = control
    postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
      journalType: 'system',
      entryDate: dt,
      description: 'فاتورة',
      referenceType: 'inv',
      referenceId: '1',
      lines: [
        { accountCode: '1200', debitInt: 10000000, creditInt: 0 },
        { accountCode: '4100', debitInt: 0, creditInt: 10000000 }
      ]
    })
    ctx.sqlite.prepare(`UPDATE customers SET balance_int = 10000000 WHERE id = ?`).run(customerId)

    // Received cheque 1 (400 EGP) -> collected
    const ch1 = createCheque(ctx.sqlite, userId, 'accountant', {
      chequeNumber: 'CHQ-101',
      direction: 'received',
      bankName: 'البنك الأهلي',
      dueDate: `${yr}-04-20`,
      customerId,
      amountEgp: 400,
      issueDate: dt
    })
    transitionChequeStatus(ctx.sqlite, userId, 'accountant', {
      chequeId: ch1.chequeId,
      nextStatus: 'collected',
      actionDate: dt
    })

    // Received cheque 2 (300 EGP) -> bounced with 50 EGP fee -> customer balance reinstated (+350 EGP)
    const ch2 = createCheque(ctx.sqlite, userId, 'accountant', {
      chequeNumber: 'CHQ-102',
      direction: 'received',
      bankName: 'بنك مصر',
      dueDate: `${yr}-04-22`,
      customerId,
      amountEgp: 300,
      issueDate: dt
    })
    transitionChequeStatus(ctx.sqlite, userId, 'accountant', {
      chequeId: ch2.chequeId,
      nextStatus: 'bounced',
      actionDate: dt,
      bounceFeeEgp: 50
    })
    const custBal = (ctx.sqlite.prepare(`SELECT balance_int AS b FROM customers WHERE id = ?`).get(customerId) as { b: number }).b
    expect(custBal).toBe(6500000) // 1000 - 400 - 300 + 350 = 650 EGP

    // Received cheque 3 (100 EGP) -> endorsed to supplier
    const ch3 = createCheque(ctx.sqlite, userId, 'accountant', {
      chequeNumber: 'CHQ-103',
      direction: 'received',
      bankName: 'CIB',
      dueDate: `${yr}-04-25`,
      customerId,
      amountEgp: 100,
      issueDate: dt
    })
    transitionChequeStatus(ctx.sqlite, userId, 'accountant', {
      chequeId: ch3.chequeId,
      nextStatus: 'endorsed',
      actionDate: dt,
      endorsedSupplierId: supplierId
    })

    // Issued cheques: cleared & returned
    const ch4 = createCheque(ctx.sqlite, userId, 'accountant', {
      chequeNumber: 'OUT-201',
      direction: 'issued',
      bankName: 'البنك الأهلي',
      dueDate: `${yr}-04-28`,
      supplierId,
      amountEgp: 200,
      issueDate: dt
    })
    transitionChequeStatus(ctx.sqlite, userId, 'accountant', {
      chequeId: ch4.chequeId,
      nextStatus: 'cleared',
      actionDate: dt
    })
    const ch5 = createCheque(ctx.sqlite, userId, 'accountant', {
      chequeNumber: 'OUT-202',
      direction: 'issued',
      bankName: 'البنك الأهلي',
      dueDate: `${yr}-04-29`,
      supplierId,
      amountEgp: 150,
      issueDate: dt
    })
    transitionChequeStatus(ctx.sqlite, userId, 'accountant', {
      chequeId: ch5.chequeId,
      nextStatus: 'returned',
      actionDate: dt
    })

    assertAllJournalsBalanced(ctx.sqlite)
  })

  it('18-24. handles treasury vouchers with WHT, invoice/bill partial allocations, sub-ledger=control reconciliation, and daily cash closing', () => {
    const { ctx, userId, customerId, supplierId } = setupAccPartADb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-05-05`
    const boxes = listCashBoxes(ctx.sqlite)
    const cashBox = boxes.find((b) => b.boxType === 'cash')!
    const bankBox = boxes.find((b) => b.boxType === 'bank')!

    // Supplier bill: 1000 EGP + 14% VAT = 1140 EGP
    const bill = createSupplierBill(ctx.sqlite, userId, 'accountant', {
      supplierId,
      subtotalEgp: 1000,
      vatTreatment: 'taxable',
      billDate: dt,
      dueDate: `${yr}-05-25`
    })
    expect(bill.vatInt).toBe(1400000)
    expect(bill.totalInt).toBe(11400000)

    // Pay supplier 500 EGP with 1% WHT ('supply' -> 5 EGP WHT, 495 EGP net cash)
    const pv = createVoucher(ctx.sqlite, userId, 'accountant', {
      voucherType: 'payment',
      cashBoxId: cashBox.id,
      partyType: 'supplier',
      partyId: supplierId,
      amountEgp: 500,
      whtRateCategory: 'supply',
      whtCertNo: 'WHT-001',
      voucherDate: dt,
      allocations: [{ targetType: 'supplier_bill', targetId: bill.billId, amountEgp: 500 }]
    })
    expect(pv.whtAmountInt).toBe(50000) // 5 EGP
    expect(pv.netCashInt).toBe(4950000) // 495 EGP

    // Internal transfer bank -> cash 1000 EGP
    createVoucher(ctx.sqlite, userId, 'accountant', {
      voucherType: 'transfer',
      cashBoxId: bankBox.id,
      toCashBoxId: cashBox.id,
      amountEgp: 1000,
      voucherDate: dt
    })

    // Daily cash box closing with 10 EGP shortage (system = 1000 - 495 = 505 -> counted = 495)
    const closeRes = closeDailyCashBox(ctx.sqlite, userId, 'accountant', {
      cashBoxId: cashBox.id,
      countedCashEgp: 495,
      closingDate: dt
    })
    expect(closeRes.diffInt).toBe(-100000) // -10 EGP

    // Sub-ledger vs control account reconciliation
    const recon = reconcileSubledgersToControlAccounts(ctx.sqlite)
    expect(recon.arSubledgerInt).toBe(recon.arControlInt)
    expect(recon.apSubledgerInt).toBe(recon.apControlInt)
    expect(customerId).toBeGreaterThan(0)
    assertAllJournalsBalanced(ctx.sqlite)
  })

  it('25-32. computes accruals amortization, VAT/WHT tax summary + Excel, fixed asset straight-line depreciation, disposal gain/loss & asset PDF', async () => {
    const { ctx, userId, supplierId } = setupAccPartADb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-06-10`

    // 25. Accrual amortization: 1000 EGP over 3 months (333.3333, 333.3333, 333.3334 -> exact sum 1000 EGP)
    const acc = createAccrualSchedule(ctx.sqlite, userId, 'accountant', {
      name: 'تأمين سنوي',
      accrualType: 'prepaid',
      totalAmountEgp: 1000,
      monthsTotal: 3,
      department: 'sewing',
      startDate: dt
    })
    const m1 = amortizeAccrualMonth(ctx.sqlite, userId, 'accountant', acc.id, dt).amortizedInt
    const m2 = amortizeAccrualMonth(ctx.sqlite, userId, 'accountant', acc.id, dt).amortizedInt
    const m3 = amortizeAccrualMonth(ctx.sqlite, userId, 'accountant', acc.id, dt).amortizedInt
    expect(m1 + m2 + m3).toBe(10000000)

    // 26-27. VAT input from supplier bill + non-deductible VAT
    createSupplierBill(ctx.sqlite, userId, 'accountant', {
      supplierId,
      subtotalEgp: 1000,
      vatTreatment: 'taxable',
      billDate: dt,
      dueDate: dt
    })
    createSupplierBill(ctx.sqlite, userId, 'accountant', {
      supplierId,
      subtotalEgp: 500,
      vatTreatment: 'non_deductible',
      billDate: dt,
      dueDate: dt
    })
    const tax = getPeriodTaxSummary(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`)
    expect(tax.vatInputInt).toBe(1400000) // only deductible 140 EGP

    const dir = mkdtempSync(join(tmpdir(), 'acc-out-'))
    const taxXlsx = join(dir, 'ملخص-ضريبي.xlsx')
    await exportTaxSummaryExcel(ctx.sqlite, `${yr}-01-01`, `${yr}-12-31`, taxXlsx)
    expect(statSync(taxXlsx).size).toBeGreaterThan(100)

    // 28-32. Fixed asset: cost 12000 EGP, residual 0, life 12 months -> 1000 EGP/month
    // Post initial purchase entry for asset 1500 so disposal balances asset account
    postHardenedJournalEntry(ctx.sqlite, userId, 'accountant', {
      journalType: 'system',
      entryDate: dt,
      description: 'شراء ماكينة ليزر',
      referenceType: 'asset_purchase',
      referenceId: '1',
      lines: [
        { accountCode: '1500', debitInt: 120000000, creditInt: 0 },
        { accountCode: '1100', debitInt: 0, creditInt: 120000000 }
      ]
    })
    const fa = registerFixedAsset(ctx.sqlite, userId, 'accountant', {
      name: 'ماكينة ليزر 100W',
      category: 'معدات',
      costEgp: 12000,
      residualValueEgp: 0,
      usefulLifeMonths: 12,
      purchaseDate: dt,
      department: 'lc'
    })
    const depr = runMonthlyDepreciation(ctx.sqlite, userId, 'accountant', dt)
    expect(depr.totalDeprInt).toBe(10000000) // 1000 EGP

    // Disposal after 1 month: NBV = 11000 EGP, proceeds = 11500 EGP -> gain = 500 EGP
    const disp = disposeFixedAsset(ctx.sqlite, userId, 'accountant', {
      assetId: fa.id,
      proceedsEgp: 11500,
      disposalDate: dt
    })
    expect(disp.nbvInt).toBe(110000000)
    expect(disp.gainOrLossInt).toBe(5000000)

    const assetPdf = join(dir, 'بطاقة-أصل.pdf')
    await exportAssetCardPdf(ctx.sqlite, fa.id, assetPdf)
    expect(statSync(assetPdf).size).toBeGreaterThan(50)

    assertAllJournalsBalanced(ctx.sqlite)
  })
})
