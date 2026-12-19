import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { toMoneyInt } from '@shared/money'
import { recordBatchFiveStages } from '@main/modules/sewing/shopfloor'
import { listEmployeeStageRates, saveEmployeeStageRate } from '@main/modules/sewing/stageRates'

function setup(orderQty = 100) {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  const u = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('adm_sheet', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  const userId = Number(u.lastInsertRowid)

  const c = ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-SHEET', 'عميل الكشف', '01000000777', 0, ?)`
    )
    .run(nowIso)
  const customerId = Number(c.lastInsertRowid)

  const mkEmp = (code: string, payType: string, rateEgp: number): number =>
    Number(
      ctx.sqlite
        .prepare(
          `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
           VALUES (?, ?, 'sewing_own', ?, ?, ?)`
        )
        .run(code, `عامل ${code}`, payType, toMoneyInt(rateEgp), nowIso).lastInsertRowid
    )

  const monthlyEmp = mkEmp('EMP-M', 'monthly', 6000)
  const pieceEmp = mkEmp('EMP-P', 'piecework', 5)
  const stageEmp = mkEmp('EMP-S', 'per_stage', 0)

  const po = ctx.sqlite
    .prepare(
      `INSERT INTO production_orders
         (order_number, customer_id, department, status, start_date, due_date, qty,
          estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES ('SEW-2026-0901', ?, 'sewing_own', 'in_progress', '2026-12-01', '2026-12-20', ?, 0, 0, 0, 0, 0, ?)`
    )
    .run(customerId, orderQty, nowIso)
  const orderId = Number(po.lastInsertRowid)
  ctx.sqlite
    .prepare(
      `INSERT INTO sewing_order_details (production_order_id, garment_model, mode) VALUES (?, 'تيشيرت', 'own')`
    )
    .run(orderId)

  return { ctx, userId, orderId, monthlyEmp, pieceEmp, stageEmp }
}

describe('كشف اليومية: سعر تلقائي لكل موظف/مرحلة + حماية السعة + قبول جزئي', () => {
  it('عامل بالقطعة الكاملة: السعر بيتجيب من ملف الموظف من غير ما حد يكتبه', () => {
    const { ctx, userId, orderId, pieceEmp } = setup()
    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: '2026-12-10',
      entries: [{ stage: 'sewing', employeeId: pieceEmp, qtyGood: 40, qtyDefect: 0 }]
    })
    expect(res.insertedCount).toBe(1)
    expect(res.totalWageInt).toBe(toMoneyInt(5) * 40)
    ctx.sqlite.close()
  })

  it('عامل بالمرحلة: سعر المرحلة من جدول أسعار الموظف، ولو مفيش سعر الصف بيتخطى بسبب عربي', () => {
    const { ctx, userId, orderId, stageEmp } = setup()
    saveEmployeeStageRate(ctx.sqlite, userId, { employeeId: stageEmp, stage: 'sewing', pieceRateEgp: 3 })
    expect(listEmployeeStageRates(ctx.sqlite)).toHaveLength(1)

    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: '2026-12-10',
      entries: [
        { stage: 'sewing', employeeId: stageEmp, qtyGood: 30, qtyDefect: 0 },
        { stage: 'finishing', employeeId: stageEmp, qtyGood: 30, qtyDefect: 0 }
      ]
    })
    expect(res.insertedCount).toBe(1)
    expect(res.totalWageInt).toBe(toMoneyInt(3) * 30)
    expect(res.skipped).toHaveLength(1)
    expect(res.skipped[0]!.reason).toContain('سعر غير محدد للمرحلة')
    ctx.sqlite.close()
  })

  it('الموظف الشهري أجره صفر في الكشف من غير تحذير', () => {
    const { ctx, userId, orderId, monthlyEmp } = setup()
    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: '2026-12-10',
      entries: [{ stage: 'packing', employeeId: monthlyEmp, qtyGood: 20, qtyDefect: 0 }]
    })
    expect(res.insertedCount).toBe(1)
    expect(res.totalWageInt).toBe(0)
    expect(res.skipped).toHaveLength(0)
    ctx.sqlite.close()
  })

  it('حماية سعة المرحلة: الصف الزيادة بيتخطى والباقي بيتسجل', () => {
    const { ctx, userId, orderId, stageEmp } = setup(100)
    saveEmployeeStageRate(ctx.sqlite, userId, { employeeId: stageEmp, stage: 'cutting', pieceRateEgp: 2 })

    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: '2026-12-11',
      entries: [
        { stage: 'cutting', employeeId: stageEmp, qtyGood: 70, qtyDefect: 0 },
        { stage: 'cutting', employeeId: stageEmp, qtyGood: 40, qtyDefect: 0 }
      ]
    })
    expect(res.insertedCount).toBe(1)
    expect(res.skipped).toHaveLength(1)
    expect(res.skipped[0]!.reason).toContain('تتجاوز الكمية المتبقية')
    ctx.sqlite.close()
  })

  it('حماية سعة الأوردر لعامل القطعة الكاملة عبر نفس الكشف', () => {
    const { ctx, userId, orderId, pieceEmp } = setup(50)
    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: '2026-12-11',
      entries: [
        { stage: 'sewing', employeeId: pieceEmp, qtyGood: 30, qtyDefect: 0 },
        { stage: 'sewing', employeeId: pieceEmp, qtyGood: 30, qtyDefect: 0 }
      ]
    })
    expect(res.insertedCount).toBe(1)
    expect(res.skipped).toHaveLength(1)
    expect(res.skipped[0]!.reason).toContain('تتجاوز الكمية المتبقية')
    ctx.sqlite.close()
  })

  it('كمية صفر أو موظف مش موجود بيرجعوا بسببهم من غير ما يوقفوا الكشف', () => {
    const { ctx, userId, orderId, pieceEmp } = setup()
    const res = recordBatchFiveStages(ctx.sqlite, userId, {
      productionOrderId: orderId,
      workDate: '2026-12-12',
      entries: [
        { stage: 'sewing', employeeId: pieceEmp, qtyGood: 0, qtyDefect: 0 },
        { stage: 'sewing', employeeId: 99999, qtyGood: 10, qtyDefect: 0 },
        { stage: 'sewing', employeeId: pieceEmp, qtyGood: 10, qtyDefect: 0 }
      ]
    })
    expect(res.insertedCount).toBe(1)
    expect(res.skipped.map((s) => s.reason)).toEqual([
      'كمية الإنتاج يجب أن تكون أكبر من صفر',
      'الموظف المحدد غير موجود أو غير نشط'
    ])
    ctx.sqlite.close()
  })
})
