import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import {
  LOW_MARGIN_SETTING_KEY,
  getProfitabilityReport,
  marginPctInt
} from '@main/modules/reports/profitability'

const TODAY = '2026-12-19'
const FROM = '2026-12-01'
const TO = '2026-12-31'

interface FixtureOrder {
  number: string
  customer: string
  department: string
  status: string
  qty: number
  selling: number
  estimated: number
  actual: number
  start: string
  due: string
  garmentModel?: string
  productName?: string
  jobName?: string
}

/** ٤ أوامر بأرقام معروفة: إيراد 18000، تكلفة 13200، ربح 4800 (26.6667%). */
const ORDERS: FixtureOrder[] = [
  {
    number: 'PO-1',
    customer: 'C1',
    department: 'sewing_own',
    status: 'in_progress',
    qty: 100,
    selling: 10000,
    estimated: 6000,
    actual: 6500,
    start: '2026-12-01',
    due: '2026-12-10',
    garmentModel: 'تيشيرت A'
  },
  {
    number: 'PO-2',
    customer: 'C1',
    department: 'silk_screen',
    status: 'completed',
    qty: 50,
    selling: 5000,
    estimated: 4000,
    actual: 0,
    start: '2026-12-05',
    due: '2026-12-15',
    productName: 'بولو B'
  },
  {
    number: 'PO-3',
    customer: 'C2',
    department: 'sewing_cmt',
    status: 'in_progress',
    qty: 20,
    selling: 2000,
    estimated: 1800,
    actual: 0,
    start: '2026-12-06',
    due: '2026-12-30',
    garmentModel: 'تيشيرت A'
  },
  {
    number: 'PO-4',
    customer: 'C2',
    department: 'dtf',
    status: 'cancelled',
    qty: 10,
    selling: 1000,
    estimated: 900,
    actual: 0,
    start: '2026-12-07',
    due: '2026-12-01',
    jobName: 'ملصق C'
  }
]

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite

  sqlite
    .prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
       VALUES (?, '15', '%', '1', '100', 1)`
    )
    .run(LOW_MARGIN_SETTING_KEY)

  // بنشيل بيانات البذرة عشان الاختبار يتحسب على الأرقام المعروفة بس
  for (const table of [
    'sewing_order_details',
    'silkscreen_order_details',
    'dtf_order_details',
    'lc_order_details',
    'order_cost_lines',
    'production_orders'
  ]) {
    sqlite.exec(`DELETE FROM ${table}`)
  }

  const insertCustomer = sqlite.prepare(
    `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES (?, ?, '', 0, ?)`
  )
  const custIds = new Map<string, number>()
  for (const code of ['C1', 'C2']) {
    const info = insertCustomer.run(code, `عميل ${code}`, '2026-11-01T00:00:00.000Z')
    custIds.set(code, Number(info.lastInsertRowid))
  }

  const insertOrder = sqlite.prepare(
    `INSERT INTO production_orders
      (order_number, customer_id, department, status, start_date, due_date, qty,
       estimated_cost_int, actual_cost_int, selling_price_int, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  for (const o of ORDERS) {
    const info = insertOrder.run(
      o.number,
      custIds.get(o.customer),
      o.department,
      o.status,
      o.start,
      o.due,
      o.qty,
      toMoneyInt(o.estimated),
      toMoneyInt(o.actual),
      toMoneyInt(o.selling),
      `${o.start}T08:00:00.000Z`
    )
    const orderId = Number(info.lastInsertRowid)
    if (o.garmentModel) {
      sqlite
        .prepare(
          `INSERT INTO sewing_order_details (production_order_id, mode, garment_model) VALUES (?, 'own', ?)`
        )
        .run(orderId, o.garmentModel)
    }
    if (o.productName) {
      sqlite
        .prepare(
          `INSERT INTO silkscreen_order_details (production_order_id, design_name, color_count, product_name)
           VALUES (?, ?, 2, ?)`
        )
        .run(orderId, 'تصميم B', o.productName)
    }
    if (o.jobName) {
      sqlite
        .prepare(
          `INSERT INTO dtf_order_details (production_order_id, job_name, roll_width_cm, linear_meters_int)
           VALUES (?, ?, 60, 1000)`
        )
        .run(orderId, o.jobName)
    }
  }

  return sqlite
}

describe('حل 28 — ربحية العميل والمنتج', () => {
  it('يجمع الإيراد والتكلفة والربح من الأوامر بأرقام معروفة', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(sqlite, { fromDate: FROM, toDate: TO }, TODAY)

    expect(report.kpis.ordersCount).toBe(4)
    expect(report.kpis.revenueInt).toBe(toMoneyInt(18000))
    // التكلفة: الفعلية لو موجودة (6500) وإلا المقدّرة (4000 + 1800 + 900)
    expect(report.kpis.costInt).toBe(toMoneyInt(13200))
    expect(report.kpis.marginInt).toBe(toMoneyInt(4800))
    expect(report.kpis.avgMarginPctInt).toBe(marginPctInt(toMoneyInt(4800), toMoneyInt(18000)))
    expect(report.kpis.avgMarginPctInt).toBe(266667)
    sqlite.close()
  })

  it('WIP = الأوامر اللي لسه شغالة بقيمة تكلفتها', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(sqlite, { fromDate: FROM, toDate: TO }, TODAY)

    expect(report.kpis.wipCount).toBe(2)
    expect(report.kpis.wipValueInt).toBe(toMoneyInt(6500 + 1800))
    sqlite.close()
  })

  it('المتأخر = أمر فات ميعاده ولسه مش مقفول (المقفول والمتلغي مش متأخرين)', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(sqlite, { fromDate: FROM, toDate: TO }, TODAY)

    expect(report.kpis.overdueCount).toBe(1)
    expect(report.kpis.overdueValueInt).toBe(toMoneyInt(10000))
    sqlite.close()
  })

  it('ربحية العملاء مرتّبة بالربح مع تعليم الهامش المنخفض', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(sqlite, { fromDate: FROM, toDate: TO }, TODAY)

    expect(report.customers.map((c) => c.name)).toEqual(['عميل C1', 'عميل C2'])
    const c1 = report.customers[0]!
    expect(c1.revenueInt).toBe(toMoneyInt(15000))
    expect(c1.costInt).toBe(toMoneyInt(10500))
    expect(c1.marginInt).toBe(toMoneyInt(4500))
    expect(c1.marginPctInt).toBe(300000)
    expect(c1.lowMargin).toBe(false)

    const c2 = report.customers[1]!
    expect(c2.marginPctInt).toBe(100000)
    expect(c2.lowMargin).toBe(true)
    expect(report.kpis.lowMarginCustomers).toBe(1)
    sqlite.close()
  })

  it('ربحية المنتج بتجمع الأوامر اللي عليها نفس المنتج', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(sqlite, { fromDate: FROM, toDate: TO }, TODAY)

    expect(report.products.map((p) => p.name)).toEqual(['تيشيرت A', 'بولو B', 'ملصق C'])
    const tee = report.products[0]!
    expect(tee.ordersCount).toBe(2)
    expect(tee.revenueInt).toBe(toMoneyInt(12000))
    expect(tee.costInt).toBe(toMoneyInt(8300))
    expect(tee.marginInt).toBe(toMoneyInt(3700))
    expect(tee.marginPctInt).toBe(308333)
    expect(report.products.every((p) => p.isDepartmentFallback === false)).toBe(true)
    sqlite.close()
  })

  it('فلتر القسم بيقص الأرقام على قسم واحد', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(
      sqlite,
      { fromDate: FROM, toDate: TO, department: 'sewing_own' },
      TODAY
    )

    expect(report.kpis.ordersCount).toBe(1)
    expect(report.kpis.revenueInt).toBe(toMoneyInt(10000))
    expect(report.customers).toHaveLength(1)
    sqlite.close()
  })

  it('المجموع الكلي = مجموع صفوف العملاء (اتساق داخلي)', () => {
    const sqlite = setup()
    const report = getProfitabilityReport(sqlite, { fromDate: FROM, toDate: TO }, TODAY)

    const sumRevenue = report.customers.reduce((acc, c) => acc + c.revenueInt, 0)
    const sumCost = report.customers.reduce((acc, c) => acc + c.costInt, 0)
    const sumMargin = report.customers.reduce((acc, c) => acc + c.marginInt, 0)
    expect(sumRevenue).toBe(report.kpis.revenueInt)
    expect(sumCost).toBe(report.kpis.costInt)
    expect(sumMargin).toBe(report.kpis.marginInt)
    expect(report.kpis.marginInt).toBe(report.kpis.revenueInt - report.kpis.costInt)
    sqlite.close()
  })
})
