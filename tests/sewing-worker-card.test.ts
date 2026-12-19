import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import { getSewingWorkerCards } from '@main/modules/sewing/shopfloor'

describe('بطاقة العامل في كشف اليومية', () => {
  function setup(): { sqlite: ReturnType<typeof openDatabase>['sqlite']; empId: number; orderId: number } {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    const nowIso = new Date().toISOString()
    const e = ctx.sqlite
      .prepare(
        `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, fixed_allowance_int, status, created_at)
         VALUES ('EMP-CARD', 'عامل البطاقة', 'sewing', 'piecework', ?, 0, 'active', ?)`
      )
      .run(toMoneyInt(12), nowIso)
    const c = ctx.sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('C-CARD', 'عميل البطاقة', '01000001111', 0, ?)`
      )
      .run(nowIso)
    const o = ctx.sqlite
      .prepare(
        `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty,
           estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-CARD-1', ?, 'sewing_own', 'in_progress', '2026-02-01', '2026-02-10', 100, 0, 0, 0, 0, 0, ?)`
      )
      .run(Number(c.lastInsertRowid), nowIso)
    return { sqlite: ctx.sqlite, empId: Number(e.lastInsertRowid), orderId: Number(o.lastInsertRowid) }
  }

  it('بيجمع إنتاج وأجر اليوم والشهر', () => {
    const { sqlite, empId, orderId } = setup()
    const ins = sqlite.prepare(
      `INSERT INTO sewing_operation_logs (production_order_id, work_date, stage, employee_id,
         qty_good, qty_defect, piece_rate_int, wage_int, created_at)
       VALUES (?, ?, 'sewing', ?, ?, 0, ?, ?, ?)`
    )
    const now = new Date().toISOString()
    ins.run(orderId, '2026-02-10', empId, 40, toMoneyInt(12), toMoneyInt(480), now)
    ins.run(orderId, '2026-02-11', empId, 10, toMoneyInt(12), toMoneyInt(120), now)
    ins.run(orderId, '2026-01-20', empId, 5, toMoneyInt(12), toMoneyInt(60), now)

    const cards = getSewingWorkerCards(sqlite, '2026-02-11')
    const card = cards.find((c) => c.employeeId === empId)!
    expect(card.employeeName).toBe('عامل البطاقة')
    expect(card.payType).toBe('piecework')
    expect(card.todayPieces).toBe(10)
    expect(card.todayWageInt).toBe(toMoneyInt(120))
    expect(card.monthPieces).toBe(50)
    expect(card.monthWageInt).toBe(toMoneyInt(600))
    sqlite.close()
  })
})
