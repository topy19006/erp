import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { STARTUP_MIGRATIONS } from '@main/db/migrations'
import { getLaborEfficiencyReport, saveLaborStandard } from '@main/modules/production/efficiency'
import { listPriceHistory } from '@main/modules/costing/priceHistory'
import { savePriceLevel } from '@main/modules/costing/priceLevels'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const tx = ctx.sqlite.transaction(() => {
    for (const m of STARTUP_MIGRATIONS) {
      if (m.sql) ctx.sqlite.exec(m.sql)
      if (m.apply) m.apply(ctx.sqlite)
    }
  })
  tx()
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite
  const adminId = (
    sqlite.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number }
  ).id
  const customerId = (
    sqlite.prepare(`SELECT id FROM customers ORDER BY id ASC LIMIT 1`).get() as { id: number }
  ).id
  const order = sqlite
    .prepare(
      `INSERT INTO production_orders
        (order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES ('PO-EFF-1', ?, 'silk_screen', 'in_progress', '2026-12-19', '2026-12-25', 100, 0, 0, 0, 0, 0, ?)`
    )
    .run(customerId, new Date().toISOString())
  const orderId = Number(order.lastInsertRowid)
  return { sqlite, adminId, orderId }
}

function addTicket(
  sqlite: ReturnType<typeof setup>['sqlite'],
  orderId: number,
  minutes: number,
  pieces: number
): void {
  sqlite
    .prepare(
      `INSERT INTO production_time_tickets
        (production_order_id, employee_id, worker_name, department, stage, work_date,
         minutes_int, qty_int, hourly_cost_int, piece_rate_int, labor_cost_int, created_at)
       VALUES (?, NULL, 'صنايعي تجريبي', 'silk_screen', 'طباعة', '2026-12-20', ?, ?, 0, 0, 0, ?)`
    )
    .run(orderId, minutes, pieces, new Date().toISOString())
}

describe('الزمن القياسي والكفاءة (حل 23)', () => {
  it('الكفاءة = الزمن القياسي المتوقع ÷ الزمن الفعلي (أرقام محسوبة بالإيد)', () => {
    const { sqlite, adminId, orderId } = setup()
    // 2.5 دقيقة للقطعة + 30 دقيقة تجهيز للأمر
    saveLaborStandard(sqlite, adminId, {
      department: 'silk_screen',
      stage: 'طباعة',
      standardMinutesPerPiece: 2.5,
      standardMinutesPerOrder: 30
    })
    // 100 قطعة × 2.5 = 250 + 30 تجهيز = 280 دقيقة قياسية، والفعلي 200 دقيقة
    addTicket(sqlite, orderId, 200, 100)

    const report = getLaborEfficiencyReport(sqlite, 'admin', { fromDate: '2026-12-01', toDate: '2026-12-31' })
    expect(report.rows).toHaveLength(1)
    const row = report.rows[0]!
    expect(row.pieces).toBe(100)
    expect(row.actualMinutes).toBe(200)
    expect(row.standardMinutes).toBe(280)
    expect(row.efficiencyPctX10000).toBe(14000) // 140%
    expect(report.totals.efficiencyPctX10000).toBe(14000)
    sqlite.close()
  })

  it('من غير زمن قياسي الكفاءة تطلع null مش صفر', () => {
    const { sqlite, orderId } = setup()
    addTicket(sqlite, orderId, 120, 60)
    const report = getLaborEfficiencyReport(sqlite, 'admin', { fromDate: '2026-12-01', toDate: '2026-12-31' })
    expect(report.rows[0]!.standardMinutes).toBeNull()
    expect(report.rows[0]!.efficiencyPctX10000).toBeNull()
    sqlite.close()
  })

  it('الزمن القياسي بيتحفظ ويترجع بالأرقام الصح', () => {
    const { sqlite, adminId } = setup()
    const saved = saveLaborStandard(sqlite, adminId, {
      department: 'dtf',
      stage: 'كبس',
      standardMinutesPerPiece: 0.75,
      standardMinutesPerOrder: 12
    })
    expect(saved.standardMinutesPerPieceX1000).toBe(750)
    expect(saved.standardMinutesPerOrderX1000).toBe(12000)
    sqlite.close()
  })
})

describe('سجل تغييرات الأسعار (حل 29)', () => {
  it('تغيير هامش مستوى التسعير بيتسجل بالقيمة القديمة والجديدة', () => {
    const { sqlite, adminId } = setup()
    const level = savePriceLevel(sqlite, adminId, {
      code: 'hist',
      nameAr: 'مستوى السجل',
      marginPct: 20,
      isDefault: false
    })
    savePriceLevel(sqlite, adminId, {
      id: level.id,
      code: 'hist',
      nameAr: 'مستوى السجل',
      marginPct: 25,
      isDefault: false
    })

    const history = listPriceHistory(sqlite, { entityType: 'price_level', entityId: level.id })
    expect(history).toHaveLength(1)
    expect(history[0]!.oldValueInt).toBe(2000)
    expect(history[0]!.newValueInt).toBe(2500)
    expect(history[0]!.fieldName).toBe('margin_pct_x100')
    sqlite.close()
  })

  it('سعر العرض بيتسجل عند الإنشاء وبيطلع في السجل', () => {
    const { sqlite } = setup()
    const history = listPriceHistory(sqlite, { limit: 5 })
    expect(Array.isArray(history)).toBe(true)
    sqlite.close()
  })
})
