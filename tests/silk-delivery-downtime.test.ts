import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import {
  createSilkDeliveryNote,
  endSilkMachineStop,
  getSilkDeliverySummary,
  getSilkDowntimeSummary,
  getSilkPieceWageInt,
  listSilkMachineStops,
  startSilkMachineStop
} from '@main/modules/silkscreen/deliveryDowntime'

/** أمر سلك سكرين بكمية معروفة 1000 قطعة. */
function setup(qty = 1000) {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite

  sqlite.prepare(`DELETE FROM silk_delivery_notes`).run()
  sqlite.prepare(`DELETE FROM silk_machine_stops`).run()

  const customerId = (
    sqlite.prepare(`SELECT id FROM customers ORDER BY id LIMIT 1`).get() as { id: number }
  ).id
  const info = sqlite
    .prepare(
      `INSERT INTO production_orders
        (order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, created_at)
       VALUES (?, ?, 'silk_screen', 'completed', '2026-12-01', '2026-12-20', ?, ?, 0, ?, ?)`
    )
    .run('PO-SILK-1', customerId, qty, toMoneyInt(5000), toMoneyInt(9000), '2026-12-01T08:00:00.000Z')
  const orderId = Number(info.lastInsertRowid)

  const employee = sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('E-P1', 'صنايعي سلك', 'silk_screen', 'piecework', 0, '2026-01-01T00:00:00.000Z')`
    )
    .run()

  return { sqlite, orderId, employeeId: Number(employee.lastInsertRowid) }
}

describe('حل 15 — إذن تسليم السلك سكرين وتسليم جزئي', () => {
  it('التسليم الجزئي بيسجل الكمية والباقي ومايغيّرش الحالة لمسلّم', () => {
    const { sqlite, orderId } = setup(1000)

    const first = createSilkDeliveryNote(sqlite, 1, {
      orderId,
      deliveredDate: '2026-12-15',
      deliveredQty: 400,
      receiverName: 'م. سامي'
    })

    expect(first.deliveryNumber).toBe('SDN-2026-0001')
    expect(first.deliveredQty).toBe(400)
    expect(first.remainingQty).toBe(600)
    expect(first.deliveredPctInt).toBe(4000)
    expect(first.orderStatus).toBe('completed')

    const status = (
      sqlite.prepare(`SELECT status FROM production_orders WHERE id = ?`).get(orderId) as {
        status: string
      }
    ).status
    expect(status).toBe('completed')
    sqlite.close()
  })

  it('لما إجمالي المسلّم يغطي الكمية الحالة تبقى مسلّم', () => {
    const { sqlite, orderId } = setup(1000)

    createSilkDeliveryNote(sqlite, 1, { orderId, deliveredDate: '2026-12-15', deliveredQty: 400 })
    const second = createSilkDeliveryNote(sqlite, 1, {
      orderId,
      deliveredDate: '2026-12-18',
      deliveredQty: 600
    })

    expect(second.deliveredQty).toBe(1000)
    expect(second.remainingQty).toBe(0)
    expect(second.deliveredPctInt).toBe(10000)
    expect(second.orderStatus).toBe('delivered')
    expect(second.notes.map((n) => n.deliveryNumber)).toEqual(['SDN-2026-0001', 'SDN-2026-0002'])
    sqlite.close()
  })

  it('بيمنع تسليم أكبر من الباقي وبيمنع التسليم بعد ما يخلص', () => {
    const { sqlite, orderId } = setup(1000)
    createSilkDeliveryNote(sqlite, 1, { orderId, deliveredDate: '2026-12-15', deliveredQty: 700 })

    expect(() =>
      createSilkDeliveryNote(sqlite, 1, { orderId, deliveredDate: '2026-12-16', deliveredQty: 400 })
    ).toThrow(/الباقي 300/)

    createSilkDeliveryNote(sqlite, 1, { orderId, deliveredDate: '2026-12-17', deliveredQty: 300 })
    expect(() =>
      createSilkDeliveryNote(sqlite, 1, { orderId, deliveredDate: '2026-12-18', deliveredQty: 1 })
    ).toThrow(/اتسلّم بالكامل/)
    sqlite.close()
  })

  it('ملخص التسليم بيرجع الأرقام الصح للأمر اللي لسه ما اتسلّمش', () => {
    const { sqlite, orderId } = setup(250)
    const summary = getSilkDeliverySummary(sqlite, orderId)
    expect(summary.orderedQty).toBe(250)
    expect(summary.deliveredQty).toBe(0)
    expect(summary.remainingQty).toBe(250)
    expect(summary.notes).toHaveLength(0)
    sqlite.close()
  })
})

describe('حل 26 — تسجيل توقف الماكينة وسببه', () => {
  it('بيحسب دقايق التوقف من البداية للنهاية', () => {
    const { sqlite, orderId } = setup()

    const stop = startSilkMachineStop(sqlite, 1, {
      orderId,
      machineName: 'ساقية 1',
      reason: 'breakdown',
      startedAt: '2026-12-15T09:00:00.000Z',
      note: 'السكينة اتكسرت'
    })
    expect(stop.running).toBe(true)
    expect(stop.minutes).toBe(0)

    const ended = endSilkMachineStop(sqlite, 1, {
      stopId: stop.id,
      endedAt: '2026-12-15T10:30:00.000Z'
    })
    expect(ended.running).toBe(false)
    expect(ended.minutes).toBe(90)
    expect(ended.orderNumber).toBe('PO-SILK-1')
    sqlite.close()
  })

  it('ملخص التوقف بيجمع الدقايق لكل سبب', () => {
    const { sqlite, orderId } = setup()

    const a = startSilkMachineStop(sqlite, 1, {
      orderId,
      machineName: 'ساقية 1',
      reason: 'breakdown',
      startedAt: '2026-12-15T09:00:00.000Z'
    })
    endSilkMachineStop(sqlite, 1, { stopId: a.id, endedAt: '2026-12-15T10:00:00.000Z' })

    const b = startSilkMachineStop(sqlite, 1, {
      orderId,
      machineName: 'ساقية 1',
      reason: 'breakdown',
      startedAt: '2026-12-15T12:00:00.000Z'
    })
    endSilkMachineStop(sqlite, 1, { stopId: b.id, endedAt: '2026-12-15T12:20:00.000Z' })

    const c = startSilkMachineStop(sqlite, 1, {
      orderId,
      machineName: 'ساقية 2',
      reason: 'ink_change',
      startedAt: '2026-12-16T08:00:00.000Z'
    })
    endSilkMachineStop(sqlite, 1, { stopId: c.id, endedAt: '2026-12-16T08:15:00.000Z' })

    const summary = getSilkDowntimeSummary(sqlite, '2026-12-01', '2026-12-31')
    expect(summary.totalMinutes).toBe(95)
    expect(summary.byReason).toEqual([
      { reason: 'breakdown', minutes: 80, stops: 2 },
      { reason: 'ink_change', minutes: 15, stops: 1 }
    ])

    const list = listSilkMachineStops(sqlite, '2026-12-01', '2026-12-31')
    expect(list).toHaveLength(3)
    sqlite.close()
  })

  it('بيوقف توقف مفتوح ومابيقبلش إغلاق مرتين', () => {
    const { sqlite } = setup()
    const stop = startSilkMachineStop(sqlite, 1, {
      reason: 'no_order',
      startedAt: '2026-12-15T09:00:00.000Z'
    })
    endSilkMachineStop(sqlite, 1, { stopId: stop.id, endedAt: '2026-12-15T09:45:00.000Z' })

    expect(() =>
      endSilkMachineStop(sqlite, 1, { stopId: stop.id, endedAt: '2026-12-15T10:00:00.000Z' })
    ).toThrow(/اتقفل/)
    sqlite.close()
  })
})

describe('حل 17 — أجر القطعة من إنتاج السلك سكرين', () => {
  it('بيجمع (القطع السليمة × أجر القطعة) من سجلات المراحل للشهر', () => {
    const { sqlite, orderId, employeeId } = setup()

    const insert = sqlite.prepare(
      `INSERT INTO silk_stage_logs
        (production_order_id, work_date, shift_name, employee_id, good_qty, defect_qty,
         setup_minutes, print_minutes, cure_minutes, finishing_minutes, piece_rate_int, created_at)
       VALUES (?, ?, 'صباحي', ?, ?, 0, 0, 0, 0, 0, ?, ?)`
    )
    insert.run(orderId, '2026-12-10', employeeId, 300, toMoneyInt(1.5), '2026-12-10T10:00:00.000Z')
    insert.run(orderId, '2026-12-11', employeeId, 200, toMoneyInt(1.5), '2026-12-11T10:00:00.000Z')
    // شهر تاني — مش بيتحسب
    insert.run(orderId, '2026-11-30', employeeId, 500, toMoneyInt(1.5), '2026-11-30T10:00:00.000Z')

    // 500 قطعة × 1.50 = 750 جنيه
    expect(getSilkPieceWageInt(sqlite, employeeId, '2026-12')).toBe(toMoneyInt(750))
    sqlite.close()
  })
})
