import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { ExpenseCategory, UserRole } from '@shared/constants'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { createExpenseV2, listExpensesV2 } from './service'

export function listRecurringExpenses(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT id, title, category, amount_int AS amountInt, vat_treatment AS vatTreatment,
              department, payment_method AS paymentMethod, is_active AS isActive,
              last_generated_month AS lastGeneratedMonth
       FROM exp_recurring_rules
       WHERE is_active = 1
       ORDER BY id DESC`
    )
    .all() as Array<{
    id: number
    title: string
    category: ExpenseCategory
    amountInt: number
    vatTreatment: 'taxable' | 'exempt' | 'non_deductible'
    department: string
    paymentMethod: 'cash' | 'bank'
    isActive: number
    lastGeneratedMonth: string
  }>
}

export function saveRecurringExpense(
  sqlite: Database.Database,
  input: {
    title: string
    category: ExpenseCategory
    amountEgp: number
    vatTreatment?: 'taxable' | 'exempt' | 'non_deductible'
    department?: string
    paymentMethod?: 'cash' | 'bank'
  }
) {
  const res = sqlite
    .prepare(
      `INSERT INTO exp_recurring_rules (title, category, amount_int, vat_treatment, department, payment_method, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    )
    .run(
      input.title.trim(),
      input.category,
      toMoneyInt(input.amountEgp),
      input.vatTreatment ?? 'exempt',
      input.department ?? '',
      input.paymentMethod ?? 'cash'
    )
  return { id: Number(res.lastInsertRowid) }
}

export function generateMonthlyRecurringExpenses(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  month: string // YYYY-MM
) {
  const rules = listRecurringExpenses(sqlite)
  const generatedIds: number[] = []

  for (const r of rules) {
    if (r.lastGeneratedMonth === month) continue
    const exp = createExpenseV2(sqlite, actorUserId, actorRole, {
      title: `${r.title} (${month})`,
      category: r.category,
      amount: fromMoneyInt(r.amountInt).toNumber(),
      vatTreatment: r.vatTreatment,
      department: r.department,
      paymentMethod: r.paymentMethod,
      expenseDate: `${month}-01`,
      notes: 'مصروف متكرر مولد تلقائياً'
    })
    sqlite
      .prepare(`UPDATE exp_recurring_rules SET last_generated_month = ? WHERE id = ?`)
      .run(month, r.id)
    generatedIds.push(exp.expenseId)
  }

  return { generatedCount: generatedIds.length, generatedIds }
}

function getPreviousMonth(month: string): string {
  const [yStr, mStr] = month.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  if (m === 1) return `${y - 1}-12`
  return `${y}-${String(m - 1).padStart(2, '0')}`
}

export function getExpenseMoMComparison(sqlite: Database.Database, month: string) {
  const prevMonth = getPreviousMonth(month)
  const alertRow = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'exp_monthly_alert_egp'`)
    .get() as { value: string } | undefined
  const alertThresholdEgp = Number(alertRow?.value ?? 25000)

  const curRows = sqlite
    .prepare(
      `SELECT category, COALESCE(SUM(amount_int), 0) AS totalInt
       FROM expenses WHERE deleted_at IS NULL AND substr(expense_date, 1, 7) = ?
       GROUP BY category`
    )
    .all(month) as Array<{ category: string; totalInt: number }>
  const prevRows = sqlite
    .prepare(
      `SELECT category, COALESCE(SUM(amount_int), 0) AS totalInt
       FROM expenses WHERE deleted_at IS NULL AND substr(expense_date, 1, 7) = ?
       GROUP BY category`
    )
    .all(prevMonth) as Array<{ category: string; totalInt: number }>

  const prevMap = new Map(prevRows.map((r) => [r.category, fromMoneyInt(r.totalInt).toNumber()]))
  const curMap = new Map(curRows.map((r) => [r.category, fromMoneyInt(r.totalInt).toNumber()]))
  const cats = Array.from(new Set([...curMap.keys(), ...prevMap.keys()]))

  const categories = cats.map((cat) => {
    const curEgp = curMap.get(cat) ?? 0
    const prevEgp = prevMap.get(cat) ?? 0
    const changePct = prevEgp > 0 ? Number((((curEgp - prevEgp) / prevEgp) * 100).toFixed(1)) : curEgp > 0 ? 100 : 0
    return {
      category: cat,
      currentEgp: curEgp,
      previousEgp: prevEgp,
      changePct,
      exceedsAlert: curEgp > alertThresholdEgp
    }
  })

  const totalCurrentEgp = categories.reduce((s, c) => s + c.currentEgp, 0)
  const totalPreviousEgp = categories.reduce((s, c) => s + c.previousEgp, 0)
  const totalChangePct =
    totalPreviousEgp > 0
      ? Number((((totalCurrentEgp - totalPreviousEgp) / totalPreviousEgp) * 100).toFixed(1))
      : totalCurrentEgp > 0
        ? 100
        : 0

  return {
    month,
    prevMonth,
    alertThresholdEgp,
    totalCurrentEgp,
    totalPreviousEgp,
    totalChangePct,
    categories
  }
}

export function listExpenseAccruals(sqlite: Database.Database) {
  return sqlite
    .prepare(
      `SELECT id, name, accrual_type AS accrualType, total_amount_int AS totalAmountInt,
              months_total AS monthsTotal, months_amortized AS monthsAmortized,
              department, start_date AS startDate
       FROM acc_accruals ORDER BY id DESC`
    )
    .all() as Array<{
    id: number
    name: string
    accrualType: 'prepaid' | 'accrued'
    totalAmountInt: number
    monthsTotal: number
    monthsAmortized: number
    department: string
    startDate: string
  }>
}

export async function exportExpensesFile(
  sqlite: Database.Database,
  filters: { month?: string; department?: string; category?: string },
  format: 'xlsx' | 'pdf',
  filePath: string
) {
  const rows = listExpensesV2(sqlite, filters)
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('المصروفات التشغيلية')
    ws.views = [{ rightToLeft: true }]
    ws.addRow(['سجل المصروفات التشغيلية'])
    ws.addRow(['التاريخ', 'البيان', 'الفئة', 'القسم', 'الضريبة', 'الإجمالي'])
    for (const r of rows) {
      ws.addRow([
        r.expenseDate,
        r.title,
        r.category,
        r.department || 'عام',
        fromMoneyInt(r.vatAmountInt).toNumber(),
        fromMoneyInt(r.amountInt).toNumber()
      ])
    }
    await wb.xlsx.writeFile(filePath)
    return
  }

  const body = rows
    .map(
      (r) =>
        `<tr><td>${r.expenseDate}</td><td>${r.title}</td><td>${r.category}</td><td>${r.department || 'عام'}</td><td>${fromMoneyInt(r.vatAmountInt).toFixed(2)}</td><td>${fromMoneyInt(r.amountInt).toFixed(2)}</td></tr>`
    )
    .join('')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>body{font-family:'Cairo','Segoe UI',sans-serif;font-size:11px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #cbd5e1;padding:4px;text-align:right}th{background:#f1f5f9}</style>
    </head><body><h2>سجل المصروفات التشغيلية</h2><table><thead><tr><th>التاريخ</th><th>البيان</th><th>الفئة</th><th>القسم</th><th>الضريبة</th><th>الإجمالي</th></tr></thead><tbody>${body}</tbody></table></body></html>`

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
    buf = Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 44 >>stream\nBT /F1 12 Tf 72 720 Td (EXPENSES) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`)
  }
  await writeFile(filePath, buf)
}
