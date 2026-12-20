import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { getProfitabilityReport } from '@main/modules/reports/profitability'
import { formatMoney } from '@shared/money'

type Db = ReturnType<typeof openDatabase>['sqlite']

const EGP = 10000

function ensureItem(sqlite: Db): number {
  const existing = sqlite.prepare(`SELECT id FROM items ORDER BY id ASC LIMIT 1`).get() as
    | { id: number }
    | undefined
  if (existing) return existing.id
  const info = sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, avg_cost_int, is_active, created_at)
       VALUES ('T-ITEM', 'خامة اختبار', 'كجم', 0, 1, ?)`
    )
    .run(new Date().toISOString())
  return Number(info.lastInsertRowid)
}

function insertOrder(
  sqlite: Db,
  input: {
    number: string
    department: string
    status: string
    startDate: string
    qty: number
    sellingEgp: number
    estimatedEgp?: number
    actualEgp?: number
  }
): number {
  const customer = sqlite.prepare(`SELECT id FROM customers ORDER BY id ASC LIMIT 1`).get() as {
    id: number
  }
  const info = sqlite
    .prepare(
      `INSERT INTO production_orders (
         order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
    )
    .run(
      input.number,
      customer.id,
      input.department,
      input.status,
      input.startDate,
      input.startDate,
      input.qty,
      (input.estimatedEgp ?? 0) * EGP,
      (input.actualEgp ?? 0) * EGP,
      input.sellingEgp * EGP,
      new Date().toISOString()
    )
  return Number(info.lastInsertRowid)
}

function insertPostedMaterialIssue(
  sqlite: Db,
  orderId: number,
  actualEgp: number,
  status = 'posted'
): void {
  const itemId = ensureItem(sqlite)
  const now = new Date().toISOString()
  const issue = sqlite
    .prepare(
      `INSERT INTO production_material_issues (production_order_id, issue_number, issue_date, status, notes, created_at)
       VALUES (?, ?, ?, ?, '', ?)`
    )
    .run(orderId, `MI-${orderId}-${Math.random().toString(36).slice(2, 7)}`, '2026-02-10', status, now)
  sqlite
    .prepare(
      `INSERT INTO production_material_issue_lines (issue_id, item_id, qty_int, estimated_cost_int, actual_cost_int, owner_type, location_code, note)
       VALUES (?, ?, ?, ?, ?, 'own', 'MAIN', '')`
    )
    .run(Number(issue.lastInsertRowid), itemId, 1000, actualEgp * EGP, actualEgp * EGP)
}

describe('تكلفة أوامر التشغيل في تقرير الربحية', () => {
  let tempDir: string
  let sqlite: Db

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'allam-profit-cost-'))
    const opened = openDatabase(join(tempDir, 'allam.db'))
    sqlite = opened.sqlite
    ensureSchemaAndIndexes(sqlite)
    seedDatabaseIfEmpty(sqlite)
    sqlite.exec(`DELETE FROM production_orders`)
  })

  afterEach(() => {
    sqlite.close()
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('أمر بإيراد 70900 وخامات مصروفة فعلية بيطلع تكلفة غير صفرية وربح منطقي', () => {
    const orderId = insertOrder(sqlite, {
      number: 'PO-COST-1',
      department: 'silk_screen',
      status: 'completed',
      startDate: '2026-02-05',
      qty: 1000,
      sellingEgp: 70900
    })
    insertPostedMaterialIssue(sqlite, orderId, 45000)

    const report = getProfitabilityReport(
      sqlite,
      { fromDate: '2026-02-01', toDate: '2026-02-28' },
      '2026-02-28'
    )

    expect(formatMoney(report.kpis.revenueInt)).toBe('70900.00')
    expect(formatMoney(report.kpis.costInt)).toBe('45000.00')
    expect(formatMoney(report.kpis.marginInt)).toBe('25900.00')
    expect(report.kpis.missingCostCount).toBe(0)
    // الهامش 25900 من 70900 = 36.53%
    expect(Math.round(report.kpis.avgMarginPctInt / 10000)).toBe(37)
  })

  it('التكلفة الفعلية المسجلة على الأمر بتغلب مستندات الصرف', () => {
    const orderId = insertOrder(sqlite, {
      number: 'PO-COST-2',
      department: 'silk_screen',
      status: 'completed',
      startDate: '2026-02-06',
      qty: 500,
      sellingEgp: 30000,
      actualEgp: 20000
    })
    insertPostedMaterialIssue(sqlite, orderId, 5000)

    const report = getProfitabilityReport(
      sqlite,
      { fromDate: '2026-02-01', toDate: '2026-02-28' },
      '2026-02-28'
    )
    expect(formatMoney(report.kpis.costInt)).toBe('20000.00')
    expect(formatMoney(report.kpis.marginInt)).toBe('10000.00')
  })

  it('صرف غير مرحّل (مسودة) ما يتحسبش تكلفة فعلية', () => {
    const orderId = insertOrder(sqlite, {
      number: 'PO-COST-3',
      department: 'silk_screen',
      status: 'in_progress',
      startDate: '2026-02-07',
      qty: 200,
      sellingEgp: 10000
    })
    insertPostedMaterialIssue(sqlite, orderId, 3000, 'draft')

    const report = getProfitabilityReport(
      sqlite,
      { fromDate: '2026-02-01', toDate: '2026-02-28' },
      '2026-02-28'
    )
    expect(report.kpis.missingCostCount).toBe(1)
    expect(formatMoney(report.kpis.costInt)).toBe('0.00')
  })

  it('التكلفة المقدّرة بتستخدم لو مفيش أي تكلفة فعلية', () => {
    insertOrder(sqlite, {
      number: 'PO-COST-4',
      department: 'sewing_own',
      status: 'confirmed',
      startDate: '2026-02-08',
      qty: 300,
      sellingEgp: 40000,
      estimatedEgp: 28000
    })

    const report = getProfitabilityReport(
      sqlite,
      { fromDate: '2026-02-01', toDate: '2026-02-28' },
      '2026-02-28'
    )
    expect(formatMoney(report.kpis.costInt)).toBe('28000.00')
    expect(report.kpis.missingCostCount).toBe(0)
  })
})
