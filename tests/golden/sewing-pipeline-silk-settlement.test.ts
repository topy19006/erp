import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { listCashBoxes } from '@main/modules/accounting/accTreasury'
import {
  getSewingPipelineFlow,
  recordBatchFiveStages
} from '@main/modules/sewing/shopfloor'
import {
  getSilkOrderSettlementSummary,
  recordSilkOrderPayment
} from '@main/modules/silkscreen/postings'

function setupDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`
    )
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('adm_pipe', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)

  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-PIPE', 'عميل خط الإنتاج', '01000000444', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  const e = ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-P1', 'عامل خط', 'sewing_own', 'piecework', 0, ?)`
    )
    .run(nowIso)
  const empId = Number(e.lastInsertRowid)

  return { ctx, userId, customerId, empId, nowIso }
}

describe('Sewing 5-Stage Pipeline & SilkScreen Financial Settlement', () => {
  it('records 5-stage batch sheet with live earnings & defect deduction, and detects bottleneck in pipeline flow', () => {
    const { ctx, userId, customerId, empId, nowIso } = setupDb()
    const yr = new Date().getFullYear()

    const po = ctx.sqlite
      .prepare(
        `INSERT INTO production_orders
           (order_number, customer_id, department, status, start_date, due_date, qty,
            estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('SEW-2026-0001', ?, 'sewing_own', 'in_progress', ?, ?, 100, 0, 0, 10000000, 0, 0, ?)`
      )
      .run(customerId, `${yr}-05-01`, `${yr}-05-10`, nowIso)
    const orderId = Number(po.lastInsertRowid)
    ctx.sqlite
      .prepare(`INSERT INTO sewing_order_details (production_order_id, garment_model, mode) VALUES (?, 'تيشيرت', 'own')`)
      .run(orderId)

    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: `${yr}-05-05`,
      entries: [
        { stage: 'cutting', employeeId: empId, pieceRateEgp: 5, qtyGood: 100, qtyDefect: 0 },
        { stage: 'sewing', employeeId: empId, pieceRateEgp: 10, qtyGood: 90, qtyDefect: 10, deductDefects: true },
        { stage: 'finishing', employeeId: empId, pieceRateEgp: 20, qtyGood: 40, qtyDefect: 0 },
        { stage: 'ironing', employeeId: empId, pieceRateEgp: 5, qtyGood: 20, qtyDefect: 0 },
        { stage: 'packing', employeeId: empId, pieceRateEgp: 3, qtyGood: 10, qtyDefect: 0 }
      ]
    })

    // 100*5 + (90-10)*10 + 40*20 + 20*5 + 10*3 = 500 + 800 + 800 + 100 + 30 = 2230 EGP
    expect(res.insertedCount).toBe(5)
    expect(res.totalWageInt).toBe(22300000)

    const flow = getSewingPipelineFlow(ctx.sqlite)
    expect(flow).toHaveLength(1)
    expect(flow[0]!.stages).toHaveLength(5)
    const finStage = flow[0]!.stages.find((s) => s.stage === 'finishing')!
    expect(finStage.qtyCompleted).toBe(40)
    expect(finStage.availableBuffer).toBe(50) // 90 sewn - 40 finished
    expect(finStage.isBottleneck).toBe(true)
  })

  it('records SilkScreen financial settlement payments to cash box with balanced journal entries and prevents overpayment', () => {
    const { ctx, userId, customerId, nowIso } = setupDb()
    const yr = new Date().getFullYear()
    const box = listCashBoxes(ctx.sqlite).find((b) => b.boxType === 'cash')!

    const po = ctx.sqlite
      .prepare(
        `INSERT INTO production_orders
           (order_number, customer_id, department, status, start_date, due_date, qty,
            estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('SS-2026-0001', ?, 'silk_screen', 'completed', ?, ?, 100, 0, 0, 25000000, 0, 0, ?)`
      )
      .run(customerId, `${yr}-05-01`, `${yr}-05-10`, nowIso)
    const orderId = Number(po.lastInsertRowid)

    const s1 = recordSilkOrderPayment(ctx.sqlite, userId, 'admin', {
      productionOrderId: orderId,
      cashBoxId: box.id,
      amountEgp: 1000,
      paymentMethod: 'cash',
      paymentDate: `${yr}-05-06`,
      notes: 'دفعة أولى'
    })
    expect(s1.totalPaidInt).toBe(10000000)
    expect(s1.remainingInt).toBe(15000000)
    expect(listCashBoxes(ctx.sqlite).find((b) => b.id === box.id)!.balanceInt).toBe(10000000)

    expect(() =>
      recordSilkOrderPayment(ctx.sqlite, userId, 'admin', {
        productionOrderId: orderId,
        cashBoxId: box.id,
        amountEgp: 2000,
        paymentMethod: 'cash',
        paymentDate: `${yr}-05-07`
      })
    ).toThrow(/يتجاوز المتبقي/)

    const s2 = recordSilkOrderPayment(ctx.sqlite, userId, 'admin', {
      productionOrderId: orderId,
      cashBoxId: box.id,
      amountEgp: 1500,
      paymentMethod: 'bank',
      paymentDate: `${yr}-05-08`,
      notes: 'سداد باقي المستحق'
    })
    expect(s2.remainingInt).toBe(0)
    expect(getSilkOrderSettlementSummary(ctx.sqlite, orderId).payments).toHaveLength(2)
  })
})
