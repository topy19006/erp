import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { toMoneyInt } from '@shared/money'
import { getSilkOrderSettlementSummary } from '@main/modules/silkscreen/postings'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-EFF', 'عميل الفوترة', '01000000888', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  const e = ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-EFF', 'فني طباعة', 'silk_screen', 'monthly', 0, ?)`
    )
    .run(nowIso)
  const empId = Number(e.lastInsertRowid)

  const po = ctx.sqlite
    .prepare(
      `INSERT INTO production_orders
         (order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES ('SS-EFF-0001', ?, 'silk_screen', 'in_progress', '2026-12-01', '2026-12-15', 100, 0, 0, ?, 0, 0, ?)`
    )
    .run(customerId, toMoneyInt(1000), nowIso)
  const orderId = Number(po.lastInsertRowid)

  ctx.sqlite
    .prepare(
      `INSERT INTO silkscreen_order_details
         (production_order_id, design_name, color_count)
       VALUES (?, 'شعار', 1)`
    )
    .run(orderId)

  return { ctx, orderId, empId, nowIso }
}

describe('الفوترة على الكمية المنتجة فعليًا (qty_eff)', () => {
  it('من غير إنتاج: المستحق على الكمية المطلوبة', () => {
    const { ctx, orderId } = setup()
    const summary = getSilkOrderSettlementSummary(ctx.sqlite, orderId)
    expect(summary.qty).toBe(100)
    expect(summary.printedQty).toBe(0)
    expect(summary.billableQty).toBe(100)
    expect(summary.totalDueInt).toBe(toMoneyInt(1000))
    ctx.sqlite.close()
  })

  it('بعد تسجيل إنتاج أقل: المستحق والمتبقي بيتحسبوا على المطبوع', () => {
    const { ctx, orderId, empId, nowIso } = setup()
    ctx.sqlite
      .prepare(
        `INSERT INTO silk_stage_logs
           (production_order_id, work_date, shift_name, employee_id, good_qty, defect_qty, created_at)
         VALUES (?, '2026-12-10', 'صباحي', ?, 80, 5, ?)`
      )
      .run(orderId, empId, nowIso)

    const summary = getSilkOrderSettlementSummary(ctx.sqlite, orderId)
    expect(summary.printedQty).toBe(80)
    expect(summary.billableQty).toBe(80)
    expect(summary.unitPriceInt).toBe(toMoneyInt(10))
    expect(summary.totalDueInt).toBe(toMoneyInt(800))
    expect(summary.remainingInt).toBe(toMoneyInt(800))
    ctx.sqlite.close()
  })

  it('لو المطبوع أكبر من المطلوب: الفاتورة على المطبوع كمان', () => {
    const { ctx, orderId, empId, nowIso } = setup()
    ctx.sqlite
      .prepare(
        `INSERT INTO silk_stage_logs
           (production_order_id, work_date, shift_name, employee_id, good_qty, defect_qty, created_at)
         VALUES (?, '2026-12-10', 'صباحي', ?, 120, 0, ?)`
      )
      .run(orderId, empId, nowIso)
    const summary = getSilkOrderSettlementSummary(ctx.sqlite, orderId)
    expect(summary.billableQty).toBe(120)
    expect(summary.totalDueInt).toBe(toMoneyInt(1200))
    ctx.sqlite.close()
  })
})
