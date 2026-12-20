import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import { buildReportDocx } from '@main/services/reportDocx'
import { canViewCostAndProfit, type UserRole } from '@shared/constants'
import { fromMoneyInt } from '@shared/money'
import { getBalanceSheet, getIncomeStatement } from '@main/modules/accounting/accStatements'
import { getExpenseAnalytics } from '@main/modules/expenses/service'
import { getInvDashboardWidgets } from '@main/modules/inventory/inv2Reports'
import { ORDER_COST_SQL, ORDER_COST_SOURCE_SQL } from './orderCost'

export function getUnifiedExecutiveReport(
  sqlite: Database.Database,
  role: UserRole,
  input: { fromDate: string; toDate: string; department?: string; includeElimination?: boolean }
) {
  const showCost = canViewCostAndProfit(role)
  const deptFilter = input.department?.trim() || null

  // 1. All-department production orders summary (sewing, silkscreen, dtf, lc)
  const deptRows = sqlite
    .prepare(
      `SELECT department, COUNT(*) AS orderCount,
              COALESCE(SUM(selling_price_int), 0) AS revenueInt,
              COALESCE(SUM(estimated_cost_int), 0) AS estCostInt,
              COALESCE(SUM(actual_cost_int), 0) AS actCostInt,
              COALESCE(SUM(${ORDER_COST_SQL}), 0) AS usedCostInt,
              COALESCE(SUM(CASE WHEN ${ORDER_COST_SOURCE_SQL} = 'none' THEN 1 ELSE 0 END), 0) AS missingCostCount
       FROM production_orders po
       WHERE po.deleted_at IS NULL AND po.status != 'cancelled'
         AND po.start_date BETWEEN ? AND ?
         AND (? IS NULL OR po.department = ?)
       GROUP BY department`
    )
    .all(input.fromDate, input.toDate, deptFilter, deptFilter) as Array<{
    department: string
    orderCount: number
    revenueInt: number
    estCostInt: number
    actCostInt: number
    usedCostInt: number
    missingCostCount: number
  }>

  // الربح بيتحسب من نفس أساس التكلفة المعروضة: الفعلية لو اتسجلت، وإلا المقدّرة.
  // الاعتماد على profit_int المخزّن كان بيخلّي الصف مش متسق (ربح على أساس التقدير
  // جنب تكلفة معروضة على أساس الفعلي)، وممكن يطلع ربح أكبر من الإيراد.
  const departments = deptRows.map((d) => ({
    department: d.department,
    orderCount: d.orderCount,
    revenueEgp: fromMoneyInt(d.revenueInt).toNumber(),
    estCostEgp: showCost ? fromMoneyInt(d.estCostInt).toNumber() : null,
    actCostEgp: showCost ? fromMoneyInt(d.actCostInt).toNumber() : null,
    profitEgp: showCost ? fromMoneyInt(d.revenueInt - d.usedCostInt).toNumber() : null,
    missingCostCount: d.missingCostCount
  }))

  // 2. Ledger-tied Income Statement & Balance Sheet
  const incomeStatement = showCost
    ? getIncomeStatement(sqlite, input.fromDate, input.toDate, {
        department: input.department,
        includeElimination: input.includeElimination ?? true
      })
    : null

  const balanceSheet = showCost ? getBalanceSheet(sqlite, input.toDate) : null

  // 3. Operating Expenses analytics
  const expenses = getExpenseAnalytics(sqlite, input.fromDate, input.toDate)

  // 4. Inventory KPIs (valuation redacted if unauthorized)
  const inventoryWidgets = getInvDashboardWidgets(sqlite, role)

  // 5. Customer receivables summary
  const receivablesInt = showCost
    ? (
        sqlite
          .prepare(
            `SELECT COALESCE(SUM(balance_int), 0) AS totalInt FROM customers WHERE deleted_at IS NULL`
          )
          .get() as { totalInt: number }
      ).totalInt
    : null

  // 6. Period-over-Period (PoP) comparison
  const fromMs = new Date(input.fromDate).getTime()
  const toMs = new Date(input.toDate).getTime()
  const spanDays = Math.max(1, Math.round((toMs - fromMs) / 86400000) + 1)
  const prevToDate = new Date(fromMs - 86400000).toISOString().slice(0, 10)
  const prevFromDate = new Date(fromMs - spanDays * 86400000).toISOString().slice(0, 10)

  const curRevEgp = departments.reduce((s, d) => s + d.revenueEgp, 0)
  const prevRevRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(selling_price_int), 0) AS revInt
       FROM production_orders
       WHERE deleted_at IS NULL AND status != 'cancelled' AND start_date BETWEEN ? AND ?`
    )
    .get(prevFromDate, prevToDate) as { revInt: number }
  const prevRevEgp = fromMoneyInt(prevRevRow.revInt).toNumber()
  const prevExpenses = getExpenseAnalytics(sqlite, prevFromDate, prevToDate)
  const pct = (cur: number, prev: number) =>
    prev > 0 ? Number((((cur - prev) / prev) * 100).toFixed(1)) : cur > 0 ? 100 : 0

  // 7. Monthly trend (revenue vs expenses)
  const revMonthly = sqlite
    .prepare(
      `SELECT substr(start_date, 1, 7) AS month, COALESCE(SUM(selling_price_int), 0) AS revInt
       FROM production_orders
       WHERE deleted_at IS NULL AND status != 'cancelled' AND start_date BETWEEN ? AND ?
       GROUP BY month ORDER BY month ASC`
    )
    .all(input.fromDate, input.toDate) as Array<{ month: string; revInt: number }>
  const expMonthly = sqlite
    .prepare(
      `SELECT substr(expense_date, 1, 7) AS month, COALESCE(SUM(amount_int), 0) AS expInt
       FROM expenses WHERE deleted_at IS NULL AND expense_date BETWEEN ? AND ?
       GROUP BY month ORDER BY month ASC`
    )
    .all(input.fromDate, input.toDate) as Array<{ month: string; expInt: number }>
  const revMMap = new Map(revMonthly.map((r) => [r.month, fromMoneyInt(r.revInt).toNumber()]))
  const expMMap = new Map(expMonthly.map((e) => [e.month, fromMoneyInt(e.expInt).toNumber()]))
  const allMonths = Array.from(new Set([...revMMap.keys(), ...expMMap.keys()])).sort()
  const monthlyTrend = allMonths.map((m) => {
    const rev = revMMap.get(m) ?? 0
    const exp = expMMap.get(m) ?? 0
    return { month: m, revenueEgp: rev, expensesEgp: exp, netEgp: showCost ? Number((rev - exp).toFixed(2)) : null }
  })

  return {
    fromDate: input.fromDate,
    toDate: input.toDate,
    departments,
    incomeStatement: incomeStatement
      ? {
          totalRevenueEgp: fromMoneyInt(incomeStatement.totalRevenueInt).toNumber(),
          totalExpenseEgp: fromMoneyInt(incomeStatement.totalExpenseInt).toNumber(),
          netIncomeEgp: fromMoneyInt(incomeStatement.netIncomeInt).toNumber(),
          unpostedInvoicesCount: incomeStatement.unpostedInvoicesCount,
          unpostedInvoicesTotalEgp: fromMoneyInt(incomeStatement.unpostedInvoicesTotalInt).toNumber()
        }
      : null,
    balanceSheet: balanceSheet
      ? {
          totalAssetsEgp: fromMoneyInt(balanceSheet.totalAssetsInt).toNumber(),
          totalLiabilitiesEgp: fromMoneyInt(balanceSheet.totalLiabilitiesInt).toNumber(),
          totalEquityEgp: fromMoneyInt(balanceSheet.totalEquityInt).toNumber()
        }
      : null,
    expenses,
    inventoryWidgets,
    totalReceivablesEgp: receivablesInt !== null ? fromMoneyInt(receivablesInt).toNumber() : null,
    popComparison: {
      prevFromDate,
      prevToDate,
      revenueChangePct: pct(curRevEgp, prevRevEgp),
      expensesChangePct: pct(expenses.totalEgp, prevExpenses.totalEgp)
    },
    monthlyTrend
  }
}

export function getDepartmentOrdersDrilldown(
  sqlite: Database.Database,
  role: UserRole,
  input: { department: string; fromDate: string; toDate: string }
) {
  const showCost = canViewCostAndProfit(role)
  const rows = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, c.name AS customerName, po.status,
              po.start_date AS startDate, po.qty, po.selling_price_int AS sellingPriceInt,
              po.actual_cost_int AS actualCostInt,
              CASE WHEN po.actual_cost_int > 0 THEN po.actual_cost_int ELSE po.estimated_cost_int END AS usedCostInt
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       WHERE po.deleted_at IS NULL AND po.status != 'cancelled'
         AND po.department = ? AND po.start_date BETWEEN ? AND ?
       ORDER BY po.id DESC`
    )
    .all(input.department, input.fromDate, input.toDate) as Array<{
    id: number
    orderNumber: string
    customerName: string
    status: string
    startDate: string
    qty: number
    sellingPriceInt: number
    actualCostInt: number
    usedCostInt: number
  }>

  return rows.map((r) => ({
    id: r.id,
    orderNumber: r.orderNumber,
    customerName: r.customerName,
    status: r.status,
    startDate: r.startDate,
    qty: r.qty,
    sellingPriceEgp: fromMoneyInt(r.sellingPriceInt).toNumber(),
    actualCostEgp: showCost ? fromMoneyInt(r.actualCostInt).toNumber() : null,
    // نفس أساس التكلفة المعروضة (الفعلية لو مسجلة، وإلا المقدّرة).
    profitEgp: showCost ? fromMoneyInt(r.sellingPriceInt - r.usedCostInt).toNumber() : null
  }))
}

export async function exportExecutiveExcelPack(
  sqlite: Database.Database,
  role: UserRole,
  input: { fromDate: string; toDate: string; department?: string; includeElimination?: boolean },
  filePath: string
) {
  const rep = getUnifiedExecutiveReport(sqlite, role, input)
  const wb = new ExcelJS.Workbook()

  const s1 = wb.addWorksheet('ملخص تنفيذي')
  s1.views = [{ rightToLeft: true }]
  s1.addRow([`الحزمة التنفيذية (${input.fromDate} إلى ${input.toDate})`])
  s1.addRow(['نسبة تغير الإيرادات (PoP %)', rep.popComparison.revenueChangePct])
  s1.addRow(['إجمالي المصروفات التشغيلية', rep.expenses.totalEgp])
  s1.addRow(['نسبة تغير المصروفات (PoP %)', rep.popComparison.expensesChangePct])
  if (rep.incomeStatement) {
    s1.addRow(['صافي الدخل (الأستاذ)', rep.incomeStatement.netIncomeEgp])
    if (rep.incomeStatement.unpostedInvoicesCount > 0) {
      s1.addRow([
        'فواتير صادرة من غير قيد محاسبي',
        rep.incomeStatement.unpostedInvoicesCount,
        rep.incomeStatement.unpostedInvoicesTotalEgp
      ])
    }
  }

  const s2 = wb.addWorksheet('الأقسام')
  s2.views = [{ rightToLeft: true }]
  s2.addRow(['القسم', 'الأوامر', 'الإيراد', 'التكلفة المقدّرة', 'التكلفة الفعلية', 'الربح'])
  for (const d of rep.departments) {
    s2.addRow([
      d.department,
      d.orderCount,
      d.revenueEgp,
      d.estCostEgp ?? '—',
      d.actCostEgp ?? '—',
      d.profitEgp ?? '—'
    ])
  }

  const s3 = wb.addWorksheet('المصروفات')
  s3.views = [{ rightToLeft: true }]
  s3.addRow(['الفئة', 'الإجمالي (ج.م)'])
  for (const c of rep.expenses.byCategory) {
    s3.addRow([c.category, c.totalEgp])
  }

  const s4 = wb.addWorksheet('الاتجاه الشهري')
  s4.views = [{ rightToLeft: true }]
  s4.addRow(['الشهر', 'الإيراد', 'المصروفات', 'الصافي'])
  for (const m of rep.monthlyTrend) {
    s4.addRow([m.month, m.revenueEgp, m.expensesEgp, m.netEgp ?? '—'])
  }

  await wb.xlsx.writeFile(filePath)
}

export async function exportUnifiedReportFile(
  sqlite: Database.Database,
  role: UserRole,
  input: { fromDate: string; toDate: string; department?: string; includeElimination?: boolean },
  format: 'xlsx' | 'pdf' | 'word',
  filePath: string
) {
  const rep = getUnifiedExecutiveReport(sqlite, role, input)

  if (format === 'word') {
    const totals: Array<[string, string]> = [
      ['إجمالي المصروفات التشغيلية', `${rep.expenses.totalEgp} ج.م`]
    ]
    if (rep.incomeStatement) {
      totals.push(['صافي الدخل من دفتر الأستاذ', `${rep.incomeStatement.netIncomeEgp} ج.م`])
    }
    await writeFile(
      filePath,
      buildReportDocx({
        title: 'التقرير التنفيذي الموحد',
        subtitle: `الفترة: ${input.fromDate} إلى ${input.toDate}`,
        columns: [
          { key: 'department', label: 'القسم' },
          { key: 'orderCount', label: 'عدد الأوامر' },
          { key: 'revenueEgp', label: 'الإيراد (ج.م)' },
          { key: 'estCostEgp', label: 'التكلفة المقدّرة (ج.م)' },
          { key: 'actCostEgp', label: 'التكلفة الفعلية (ج.م)' },
          { key: 'profitEgp', label: 'الربح (ج.م)' }
        ],
        rows: rep.departments.map((d) => ({
          department: d.department,
          orderCount: d.orderCount,
          revenueEgp: d.revenueEgp,
          estCostEgp: d.estCostEgp ?? '—',
          actCostEgp: d.actCostEgp ?? '—',
          profitEgp: d.profitEgp ?? '—'
        })),
        totals
      })
    )
    return
  }
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('التقرير التنفيذي الموحد')
    ws.views = [{ rightToLeft: true }]
    ws.addRow([`التقرير التنفيذي الموحد (${input.fromDate} إلى ${input.toDate})`])
    ws.addRow([
      'القسم',
      'عدد الأوامر',
      'الإيراد (ج.م)',
      'التكلفة المقدّرة (ج.م)',
      'التكلفة الفعلية (ج.م)',
      'الربح (ج.م)'
    ])
    for (const d of rep.departments) {
      ws.addRow([
        d.department,
        d.orderCount,
        d.revenueEgp,
        d.estCostEgp ?? '—',
        d.actCostEgp ?? '—',
        d.profitEgp ?? '—'
      ])
    }
    ws.addRow([])
    ws.addRow(['إجمالي المصروفات التشغيلية', rep.expenses.totalEgp])
    if (rep.incomeStatement) {
      ws.addRow(['صافي الدخل من دفتر الأستاذ', rep.incomeStatement.netIncomeEgp])
    }
    await wb.xlsx.writeFile(filePath)
    return
  }

  const rowsHtml = rep.departments
    .map(
      (d) =>
        `<tr><td>${d.department}</td><td>${d.orderCount}</td><td>${d.revenueEgp}</td><td>${d.estCostEgp ?? '—'}</td><td>${d.actCostEgp ?? '—'}</td><td>${d.profitEgp ?? '—'}</td></tr>`
    )
    .join('')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>body{font-family:'Cairo','Segoe UI',sans-serif;font-size:11px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:5px;text-align:right}th{background:#f1f5f9}</style>
    </head><body><h2>التقرير التنفيذي الموحد (${input.fromDate} إلى ${input.toDate})</h2>
    <table><thead><tr><th>القسم</th><th>الأوامر</th><th>الإيراد</th><th>التكلفة</th><th>الربح</th></tr></thead><tbody>${rowsHtml}</tbody></table>
    <p>إجمالي المصروفات التشغيلية: ${rep.expenses.totalEgp} ج.م</p></body></html>`

  let buf: Buffer | null = null
  try {
    const { BrowserWindow } = await import('electron')
    if (BrowserWindow) {
      const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
      try {
        await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
        buf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
      } finally {
        win.destroy()
      }
    }
  } catch {
    buf = null
  }
  if (!buf) {
    buf = Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 44 >>stream\nBT /F1 12 Tf 72 720 Td (EXEC REPORT) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`)
  }
  await writeFile(filePath, buf)
}
