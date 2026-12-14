import { describe, expect, it } from 'vitest'
import { mkdtempSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { setFiscalPeriodStatus } from '@main/modules/accounting/accCore'
import { listCashBoxes } from '@main/modules/accounting/accTreasury'
import {
  createExpenseV2,
  getExpenseAnalytics,
  listExpensesV2,
  reverseExpenseV2
} from '@main/modules/expenses/service'
import {
  exportExpensesFile,
  generateMonthlyRecurringExpenses,
  getExpenseMoMComparison,
  listRecurringExpenses,
  saveRecurringExpense
} from '@main/modules/expenses/advanced'
import {
  exportExecutiveExcelPack,
  exportUnifiedReportFile,
  getDepartmentOrdersDrilldown,
  getUnifiedExecutiveReport
} from '@main/modules/reports/unified'

function setupExpRepDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1), ('accountant', 'محاسب', 1)`
    )
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('acc_exp', 'hash', 'Accountant', 'accountant', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)

  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-ER', 'عميل', '01000000333', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  return { ctx, userId, customerId, nowIso }
}

describe('Operating Expenses V2 & Unified Executive Reports', () => {
  it('posts expenses with VAT input, department cost center, updates cash box balance, blocks locked periods, and reverses cleanly', () => {
    const { ctx, userId } = setupExpRepDb()
    const yr = new Date().getFullYear()
    const dt = `${yr}-03-10`
    const box = listCashBoxes(ctx.sqlite).find((b) => b.boxType === 'cash')!

    // 1000 EGP + 14% VAT = 1140 EGP
    const exp = createExpenseV2(ctx.sqlite, userId, 'accountant', {
      title: 'فاتورة كهرباء مشغل الخياطة',
      category: 'electricity',
      amount: 1000,
      vatTreatment: 'taxable',
      department: 'sewing',
      cashBoxId: box.id,
      paymentMethod: 'cash',
      expenseDate: dt
    })
    expect(exp.vatInt).toBe(1400000)
    expect(exp.totalOutInt).toBe(11400000)

    const updatedBox = listCashBoxes(ctx.sqlite).find((b) => b.id === box.id)!
    expect(updatedBox.balanceInt).toBe(-11400000)

    const analytics = getExpenseAnalytics(ctx.sqlite, `${yr}-03-01`, `${yr}-03-31`)
    expect(analytics.totalEgp).toBe(1140)
    expect(analytics.byDepartment[0]!.department).toBe('sewing')

    // Reverse expense restores cash box balance
    reverseExpenseV2(ctx.sqlite, userId, 'accountant', exp.expenseId, 'مكرر')
    expect(listExpensesV2(ctx.sqlite, { month: `${yr}-03` })).toHaveLength(0)
    expect(listCashBoxes(ctx.sqlite).find((b) => b.id === box.id)!.balanceInt).toBe(0)

    // Locked period rejects new expense
    setFiscalPeriodStatus(ctx.sqlite, userId, 'accountant', 3, 'locked')
    expect(() =>
      createExpenseV2(ctx.sqlite, userId, 'accountant', {
        title: 'فترة مقفولة',
        category: 'rent',
        amount: 500,
        vatTreatment: 'exempt',
        paymentMethod: 'cash',
        expenseDate: dt
      })
    ).toThrow(/مغلقة أو مقفولة/)
  })

  it('aggregates all 4 production departments, expenses, and ledger statements with role-based redaction and Arabic exports', async () => {
    const { ctx, userId, customerId, nowIso } = setupExpRepDb()
    const yr = new Date().getFullYear()

    for (const [idx, dept] of ['sewing', 'silkscreen', 'dtf', 'lc'].entries()) {
      ctx.sqlite
        .prepare(
          `INSERT INTO production_orders
             (order_number, customer_id, department, status, start_date, due_date, qty,
              estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
           VALUES (?, ?, ?, 'completed', ?, ?, 10, 400000, 400000, 900000, 500000, 5555, ?)`
        )
        .run(`ORD-${dept}-${idx}`, customerId, dept, `${yr}-05-01`, `${yr}-05-10`, nowIso)
    }

    createExpenseV2(ctx.sqlite, userId, 'accountant', {
      title: 'صيانة ليزر',
      category: 'maintenance',
      amount: 200,
      vatTreatment: 'exempt',
      department: 'lc',
      paymentMethod: 'cash',
      expenseDate: `${yr}-05-05`
    })

    const adminRep = getUnifiedExecutiveReport(ctx.sqlite, 'admin', {
      fromDate: `${yr}-01-01`,
      toDate: `${yr}-12-31`
    })
    expect(adminRep.departments).toHaveLength(4)
    expect(adminRep.expenses.totalEgp).toBe(200)
    expect(adminRep.incomeStatement).not.toBeNull()
    expect(adminRep.departments[0]!.profitEgp).toBe(50)

    // Operator role hides costs/profits/incomeStatement/valuation
    const opRep = getUnifiedExecutiveReport(ctx.sqlite, 'operator', {
      fromDate: `${yr}-01-01`,
      toDate: `${yr}-12-31`
    })
    expect(opRep.incomeStatement).toBeNull()
    expect(opRep.departments[0]!.profitEgp).toBeNull()
    expect(opRep.inventoryWidgets.valuationTotalEgp).toBeNull()

    const dir = mkdtempSync(join(tmpdir(), 'exec-rep-'))
    const xlsxPath = join(dir, 'تقرير-تنفيذي.xlsx')
    await exportUnifiedReportFile(
      ctx.sqlite,
      'admin',
      { fromDate: `${yr}-01-01`, toDate: `${yr}-12-31` },
      'xlsx',
      xlsxPath
    )
    expect(statSync(xlsxPath).size).toBeGreaterThan(100)

    const pdfPath = join(dir, 'تقرير-تنفيذي.pdf')
    await exportUnifiedReportFile(
      ctx.sqlite,
      'admin',
      { fromDate: `${yr}-01-01`, toDate: `${yr}-12-31` },
      'pdf',
      pdfPath
    )
    expect(statSync(pdfPath).size).toBeGreaterThan(50)

    expect(adminRep.popComparison).toBeDefined()
    expect(adminRep.monthlyTrend.length).toBeGreaterThanOrEqual(1)

    const drillAdmin = getDepartmentOrdersDrilldown(ctx.sqlite, 'admin', {
      department: 'sewing',
      fromDate: `${yr}-01-01`,
      toDate: `${yr}-12-31`
    })
    expect(drillAdmin).toHaveLength(1)
    expect(drillAdmin[0]!.profitEgp).toBe(50)

    const drillOp = getDepartmentOrdersDrilldown(ctx.sqlite, 'operator', {
      department: 'sewing',
      fromDate: `${yr}-01-01`,
      toDate: `${yr}-12-31`
    })
    expect(drillOp[0]!.profitEgp).toBeNull()

    const packPath = join(dir, 'حزمة-تنفيذية.xlsx')
    await exportExecutiveExcelPack(
      ctx.sqlite,
      'admin',
      { fromDate: `${yr}-01-01`, toDate: `${yr}-12-31` },
      packPath
    )
    expect(statSync(packPath).size).toBeGreaterThan(500)
  })

  it('supports recurring monthly expenses with duplicate-month skip, MoM alert comparison, and expense exports', async () => {
    const { ctx, userId } = setupExpRepDb()
    const yr = new Date().getFullYear()

    const saved = saveRecurringExpense(ctx.sqlite, {
      title: 'إيجار الورشة الشهري',
      category: 'rent',
      amountEgp: 30000,
      vatTreatment: 'exempt',
      department: 'sewing',
      paymentMethod: 'cash'
    })
    expect(saved.id).toBeGreaterThan(0)
    expect(listRecurringExpenses(ctx.sqlite)).toHaveLength(1)

    const firstGen = generateMonthlyRecurringExpenses(ctx.sqlite, userId, 'accountant', `${yr}-04`)
    expect(firstGen.generatedCount).toBe(1)

    // Second run in same month skips already-generated rule
    const secondGen = generateMonthlyRecurringExpenses(ctx.sqlite, userId, 'accountant', `${yr}-04`)
    expect(secondGen.generatedCount).toBe(0)

    const mom = getExpenseMoMComparison(ctx.sqlite, `${yr}-04`)
    expect(mom.totalCurrentEgp).toBe(30000)
    expect(mom.totalPreviousEgp).toBe(0)
    expect(mom.categories.some((c) => c.category === 'rent' && c.exceedsAlert)).toBe(true)

    const dir = mkdtempSync(join(tmpdir(), 'exp-adv-'))
    const expXlsx = join(dir, 'مصروفات.xlsx')
    await exportExpensesFile(ctx.sqlite, { month: `${yr}-04` }, 'xlsx', expXlsx)
    expect(statSync(expXlsx).size).toBeGreaterThan(200)

    const expPdf = join(dir, 'مصروفات.pdf')
    await exportExpensesFile(ctx.sqlite, { month: `${yr}-04` }, 'pdf', expPdf)
    expect(statSync(expPdf).size).toBeGreaterThan(50)
  })
})
