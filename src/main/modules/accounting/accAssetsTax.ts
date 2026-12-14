import Decimal from 'decimal.js'
import ExcelJS from 'exceljs'
import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { UserRole } from '@shared/constants'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { writeAuditLog } from '@main/services/audit'
import { getMappedAccountCode, postHardenedJournalEntry, requireAccountingRole } from './accCore'

export function createAccrualSchedule(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    name: string
    accrualType: 'prepaid' | 'accrued'
    totalAmountEgp: number
    monthsTotal: number
    department?: string
    startDate: string
  }
) {
  requireAccountingRole(actorRole)
  const totalInt = toMoneyInt(input.totalAmountEgp)
  const balCode = getMappedAccountCode(
    sqlite,
    input.accrualType === 'prepaid' ? 'prepaid_expense' : 'accrued_expense'
  )
  const res = sqlite
    .prepare(
      `INSERT INTO acc_accruals
         (name, accrual_type, total_amount_int, months_total, months_amortized, expense_account_code, balance_account_code, department, start_date)
       VALUES (?, ?, ?, ?, 0, '5260', ?, ?, ?)`
    )
    .run(
      input.name,
      input.accrualType,
      totalInt,
      input.monthsTotal,
      balCode,
      input.department ?? '',
      input.startDate
    )
  return { id: Number(res.lastInsertRowid) }
}

export function amortizeAccrualMonth(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  accrualId: number,
  entryDate: string
) {
  requireAccountingRole(actorRole)
  const acc = sqlite
    .prepare(
      `SELECT id, name, accrual_type AS accrualType, total_amount_int AS totalInt,
              months_total AS monthsTotal, months_amortized AS monthsAmortized,
              expense_account_code AS expCode, balance_account_code AS balCode, department
       FROM acc_accruals WHERE id = ?`
    )
    .get(accrualId) as
    | {
        id: number
        name: string
        accrualType: 'prepaid' | 'accrued'
        totalInt: number
        monthsTotal: number
        monthsAmortized: number
        expCode: string
        balCode: string
        department: string
      }
    | undefined
  if (!acc) throw new Error('الاستحقاق غير موجود')
  if (acc.monthsAmortized >= acc.monthsTotal) throw new Error('تم إهلاك كامل المدة')

  const isLast = acc.monthsAmortized + 1 === acc.monthsTotal
  const perMonthBase = Math.floor(acc.totalInt / acc.monthsTotal)
  const amountInt = isLast ? acc.totalInt - perMonthBase * (acc.monthsTotal - 1) : perMonthBase

  postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
    journalType: 'adjustment',
    entryDate,
    description: `إطفاء شهري: ${acc.name} (${acc.monthsAmortized + 1}/${acc.monthsTotal})`,
    referenceType: 'accrual_amortization',
    referenceId: String(acc.id),
    lines:
      acc.accrualType === 'prepaid'
        ? [
            { accountCode: acc.expCode, debitInt: amountInt, creditInt: 0, department: acc.department || null },
            { accountCode: acc.balCode, debitInt: 0, creditInt: amountInt }
          ]
        : [
            { accountCode: acc.expCode, debitInt: amountInt, creditInt: 0, department: acc.department || null },
            { accountCode: acc.balCode, debitInt: 0, creditInt: amountInt }
          ]
  })

  sqlite
    .prepare(`UPDATE acc_accruals SET months_amortized = months_amortized + 1 WHERE id = ?`)
    .run(acc.id)
  return { amortizedInt: amountInt }
}

export function getPeriodTaxSummary(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
) {
  const vatOutCode = getMappedAccountCode(sqlite, 'vat_output')
  const vatInCode = getMappedAccountCode(sqlite, 'vat_input')
  const whtPayCode = getMappedAccountCode(sqlite, 'wht_payable')
  const whtRecCode = getMappedAccountCode(sqlite, 'wht_receivable')

  const sumAccount = (code: string) => {
    const r = sqlite
      .prepare(
        `SELECT COALESCE(SUM(jl.debit_int), 0) AS dr, COALESCE(SUM(jl.credit_int), 0) AS cr
         FROM journal_lines jl
         JOIN journal_entries je ON je.id = jl.journal_entry_id
         JOIN accounts a ON a.id = jl.account_id
         WHERE a.code = ? AND substr(je.created_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(code, fromDate, toDate) as { dr: number; cr: number }
    return r
  }

  const outR = sumAccount(vatOutCode)
  const inR = sumAccount(vatInCode)
  const whtPayR = sumAccount(whtPayCode)
  const whtRecR = sumAccount(whtRecCode)

  const vatOutputInt = outR.cr - outR.dr
  const vatInputInt = inR.dr - inR.cr
  const netVatPayableInt = vatOutputInt - vatInputInt

  return {
    fromDate,
    toDate,
    vatOutputInt,
    vatInputInt,
    netVatPayableInt,
    whtPayableInt: whtPayR.cr - whtPayR.dr,
    whtReceivableInt: whtRecR.dr - whtRecR.cr
  }
}

export function registerFixedAsset(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    name: string
    category: string
    costEgp: number
    residualValueEgp?: number
    usefulLifeMonths: number
    purchaseDate: string
    department?: string
    location?: string
    serialNo?: string
  }
) {
  requireAccountingRole(actorRole)
  const seq = (sqlite.prepare(`SELECT COUNT(*) + 1 AS n FROM acc_fixed_assets`).get() as { n: number }).n
  const assetCode = `FA-${String(seq).padStart(4, '0')}`
  const res = sqlite
    .prepare(
      `INSERT INTO acc_fixed_assets
         (asset_code, name, category, cost_int, residual_value_int, useful_life_months,
          accum_depr_int, purchase_date, department, location, serial_no, status,
          asset_account_code, accum_account_code, depr_expense_account_code)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'active', ?, ?, ?)`
    )
    .run(
      assetCode,
      input.name,
      input.category,
      toMoneyInt(input.costEgp),
      toMoneyInt(input.residualValueEgp ?? 0),
      input.usefulLifeMonths,
      input.purchaseDate,
      input.department ?? '',
      input.location ?? '',
      input.serialNo ?? '',
      getMappedAccountCode(sqlite, 'fixed_assets'),
      getMappedAccountCode(sqlite, 'accum_depreciation'),
      getMappedAccountCode(sqlite, 'depreciation_expense')
    )
  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'ACC_ASSET_CREATE',
    tableName: 'acc_fixed_assets',
    recordId: String(res.lastInsertRowid),
    newValue: input
  })
  return { id: Number(res.lastInsertRowid), assetCode }
}

export function runMonthlyDepreciation(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  entryDate: string
) {
  requireAccountingRole(actorRole)
  const assets = sqlite
    .prepare(
      `SELECT id, asset_code AS assetCode, name, cost_int AS costInt, residual_value_int AS resInt,
              useful_life_months AS lifeMonths, accum_depr_int AS accumInt, department,
              accum_account_code AS accumCode, depr_expense_account_code AS expCode
       FROM acc_fixed_assets WHERE status = 'active'`
    )
    .all() as Array<{
    id: number
    assetCode: string
    name: string
    costInt: number
    resInt: number
    lifeMonths: number
    accumInt: number
    department: string
    accumCode: string
    expCode: string
  }>

  let totalDeprInt = 0
  for (const a of assets) {
    const depreciable = Math.max(0, a.costInt - a.resInt)
    const remaining = Math.max(0, depreciable - a.accumInt)
    if (remaining <= 0) continue

    const monthly = new Decimal(depreciable)
      .div(a.lifeMonths)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber()
    const amountInt = Math.min(remaining, monthly)
    if (amountInt <= 0) continue

    postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
      journalType: 'system',
      entryDate,
      description: `إهلاك شهري للأصل ${a.assetCode} - ${a.name}`,
      referenceType: 'asset_depreciation',
      referenceId: String(a.id),
      lines: [
        { accountCode: a.expCode, debitInt: amountInt, creditInt: 0, department: a.department || null },
        { accountCode: a.accumCode, debitInt: 0, creditInt: amountInt }
      ]
    })

    sqlite
      .prepare(`UPDATE acc_fixed_assets SET accum_depr_int = accum_depr_int + ? WHERE id = ?`)
      .run(amountInt, a.id)
    totalDeprInt += amountInt
  }
  return { totalDeprInt }
}

export function disposeFixedAsset(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: { assetId: number; proceedsEgp: number; disposalDate: string }
) {
  requireAccountingRole(actorRole)
  const a = sqlite
    .prepare(
      `SELECT id, asset_code AS assetCode, name, cost_int AS costInt, accum_depr_int AS accumInt,
              asset_account_code AS assetCodeAcc, accum_account_code AS accumCodeAcc
       FROM acc_fixed_assets WHERE id = ? AND status = 'active'`
    )
    .get(input.assetId) as
    | {
        id: number
        assetCode: string
        name: string
        costInt: number
        accumInt: number
        assetCodeAcc: string
        accumCodeAcc: string
      }
    | undefined
  if (!a) throw new Error('الأصل غير موجود أو مستبعد مسبقاً')

  const proceedsInt = toMoneyInt(input.proceedsEgp)
  const nbvInt = a.costInt - a.accumInt
  const gainOrLoss = proceedsInt - nbvInt

  const lines: Array<{ accountCode: string; debitInt: number; creditInt: number }> = []
  if (proceedsInt > 0) {
    lines.push({ accountCode: getMappedAccountCode(sqlite, 'cash_main'), debitInt: proceedsInt, creditInt: 0 })
  }
  if (a.accumInt > 0) {
    lines.push({ accountCode: a.accumCodeAcc, debitInt: a.accumInt, creditInt: 0 })
  }
  if (gainOrLoss < 0) {
    lines.push({ accountCode: getMappedAccountCode(sqlite, 'asset_loss'), debitInt: Math.abs(gainOrLoss), creditInt: 0 })
  }
  lines.push({ accountCode: a.assetCodeAcc, debitInt: 0, creditInt: a.costInt })
  if (gainOrLoss > 0) {
    lines.push({ accountCode: getMappedAccountCode(sqlite, 'asset_gain'), debitInt: 0, creditInt: gainOrLoss })
  }

  postHardenedJournalEntry(sqlite, actorUserId, actorRole, {
    journalType: 'system',
    entryDate: input.disposalDate,
    description: `استبعاد/بيع أصل ثابت ${a.assetCode} - ${a.name}`,
    referenceType: 'asset_disposal',
    referenceId: String(a.id),
    lines
  })

  sqlite.prepare(`UPDATE acc_fixed_assets SET status = 'disposed' WHERE id = ?`).run(a.id)
  return { proceedsInt, nbvInt, gainOrLossInt: gainOrLoss }
}

export async function exportTaxSummaryExcel(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string,
  filePath: string
) {
  const s = getPeriodTaxSummary(sqlite, fromDate, toDate)
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('الملخص الضريبي')
  ws.views = [{ rightToLeft: true }]
  ws.addRow([`الملخص الضريبي من ${fromDate} إلى ${toDate} (للمراجعة الداخلية فقط)`])
  ws.addRow(['البند', 'القيمة (ج.م)'])
  ws.addRow(['ضريبة القيمة المضافة - مخرجات', fromMoneyInt(s.vatOutputInt).toNumber()])
  ws.addRow(['ضريبة القيمة المضافة - مدخلات', fromMoneyInt(s.vatInputInt).toNumber()])
  ws.addRow(['صافي الضريبة المستحقة', fromMoneyInt(s.netVatPayableInt).toNumber()])
  ws.addRow(['ضريبة الخصم والتحصيل المستحقة', fromMoneyInt(s.whtPayableInt).toNumber()])
  ws.addRow(['ضريبة الخصم والتحصيل المدينة', fromMoneyInt(s.whtReceivableInt).toNumber()])
  await wb.xlsx.writeFile(filePath)
}

export async function exportAssetCardPdf(
  sqlite: Database.Database,
  assetId: number,
  filePath: string
) {
  const a = sqlite
    .prepare(`SELECT asset_code AS assetCode, name, category, cost_int AS costInt, accum_depr_int AS accumInt, purchase_date AS purchaseDate, serial_no AS serialNo FROM acc_fixed_assets WHERE id = ?`)
    .get(assetId) as
    | { assetCode: string; name: string; category: string; costInt: number; accumInt: number; purchaseDate: string; serialNo: string }
    | undefined
  if (!a) throw new Error('الأصل غير موجود')
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /></head>
    <body><h2>بطاقة أصل ثابت: ${a.assetCode} - ${a.name}</h2>
    <p>التصنيف: ${a.category} | التكلفة: ${fromMoneyInt(a.costInt).toFixed(2)} ج.م | مجمع الإهلاك: ${fromMoneyInt(a.accumInt).toFixed(2)} ج.م</p></body></html>`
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
    buf = Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 36 >>stream\nBT /F1 12 Tf 72 720 Td (ASSET) Tj ET\nendstream endobj\ntrailer<<>>\n%%EOF`)
  }
  await writeFile(filePath, buf)
}
