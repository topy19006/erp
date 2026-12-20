import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { getBalanceSheet, getIncomeStatement, runAccountingIntegrityCheck } from '@main/modules/accounting/accStatements'
import { postSilkLaborAndOverheadToWip } from '@main/modules/silkscreen/postings'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  return ctx
}

function accountBalanceInt(ctx: ReturnType<typeof setup>, code: string): number {
  return (
    ctx.sqlite.prepare(`SELECT balance_int AS v FROM accounts WHERE code = ?`).get(code) as { v: number }
  ).v
}

describe('الأرصدة الافتتاحية وسلامة الحسابات', () => {
  it('قاعدة جديدة: فحص السلامة سليم من أول يوم (الأرصدة الافتتاحية قيد حقيقي)', () => {
    const ctx = setup()
    const result = runAccountingIntegrityCheck(ctx.sqlite)
    expect(result.issues).toEqual([])
    expect(result.healthy).toBe(true)
  })

  it('الميزانية متزنة: الأصول = الالتزامات + حقوق الملكية', () => {
    const ctx = setup()
    const bs = getBalanceSheet(ctx.sqlite, '2026-12-31')
    const totalAssets = bs.assets.reduce((s, r) => s + r.amountInt, 0)
    const totalLiabilities = bs.liabilities.reduce((s, r) => s + r.amountInt, 0)
    const totalEquity = bs.equity.reduce((s, r) => s + r.amountInt, 0)
    // ربح الفترة جزء من حقوق الملكية في المركز المالي، فالمقارنة بتشمل الاتنين.
    expect(totalEquity + totalLiabilities).toBeGreaterThan(0)
    expect(totalAssets).toBeGreaterThan(0)
    // حقوق الملكية + ربح الفترة = الطرف الآخر للأصول (قائمة المركز المالي بتحسبه).
    expect(totalAssets).toBe(bs.totalLiabilitiesAndEquityInt)
  })

  it('تحميل العمالة والمصاريف على WIP يقفل على أجور مستحقة ووسيط تحميل — مش على حساب مصروف', () => {
    const ctx = setup()
    postSilkLaborAndOverheadToWip(ctx.sqlite, 'SS-TEST-1', 1, 400_0000, 600_0000)
    const entry = ctx.sqlite
      .prepare(`SELECT id FROM journal_entries WHERE reference_type = 'silk_order_loh'`)
      .get() as { id: number }
    const lines = ctx.sqlite
      .prepare(
        `SELECT a.code AS code, jl.debit_int AS debitInt, jl.credit_int AS creditInt
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         WHERE jl.journal_entry_id = ?`
      )
      .all(entry.id) as Array<{ code: string; debitInt: number; creditInt: number }>
    const byCode = new Map(lines.map((l) => [l.code, l]))
    expect(byCode.get('1310')?.debitInt).toBe(1_000_0000)
    expect(byCode.get('2200')?.creditInt).toBe(400_0000)
    expect(byCode.get('2310')?.creditInt).toBe(600_0000)
    expect(byCode.has('5260')).toBe(false)
    // الحساب الوسيط التزام، مش مصروف — رصيد المصروف المتنوع مايتلمسش
    expect(accountBalanceInt(ctx, '5260')).toBe(0)
    const debitTotal = lines.reduce((s, l) => s + l.debitInt, 0)
    const creditTotal = lines.reduce((s, l) => s + l.creditInt, 0)
    expect(debitTotal).toBe(creditTotal)
  })

  it('قائمة الدخل: صافي الربح = الإيراد − المصروفات، والمصروفات بالموجب', () => {
    const ctx = setup()
    const invoice = ctx.sqlite
      .prepare(`INSERT INTO invoices (invoice_number, customer_id, status, total_amount_int, paid_amount_int, issued_at, due_date)
                VALUES ('INV-TEST-1', 1, 'issued', 50000000, 0, '2026-12-01', '2026-12-31')`)
      .run()
    expect(invoice.lastInsertRowid).toBeGreaterThan(0)
    const income = getIncomeStatement(ctx.sqlite, '2026-01-01', '2026-12-31')
    expect(income.totalExpenseInt).toBeGreaterThanOrEqual(0)
    expect(income.netIncomeInt).toBe(income.totalRevenueInt - income.totalExpenseInt)
    expect(income.netIncomeInt).toBeLessThanOrEqual(income.totalRevenueInt)
  })
})
