import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { getSmartAlerts } from '@main/services/alerts'

/**
 * إشعارات التأخير على لوحة التحكم: كل أمر لسه مفتوح وفات معاده لازم يطلع إشعار،
 * والمسلَّم والملغي ما يطلعوش حتى لو معادهم فات.
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const customerId = (
    ctx.sqlite.prepare(`SELECT id FROM customers ORDER BY id ASC LIMIT 1`).get() as { id: number }
  ).id
  return { sqlite: ctx.sqlite, customerId }
}

function addOrder(
  sqlite: ReturnType<typeof setup>['sqlite'],
  customerId: number,
  params: { orderNumber: string; status: string; dueDate: string }
): number {
  const nowIso = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO production_orders
        (order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES (?, ?, 'silk_screen', ?, '2026-01-01', ?, 100, 0, 0, 0, 0, 0, ?)`
    )
    .run(params.orderNumber, customerId, params.status, params.dueDate, nowIso)
  return Number(info.lastInsertRowid)
}

describe('إشعارات تأخير أوامر التشغيل', () => {
  it('١) المسودة والمعتمد وعلى الماكينة والتشطيب بيفضلوا متأخرين؛ المسلَّم والملغي لأ', () => {
    const { sqlite, customerId } = setup()
    const open = ['draft', 'confirmed', 'in_progress', 'completed']
    for (const status of open) {
      addOrder(sqlite, customerId, { orderNumber: `PO-LATE-${status}`, status, dueDate: '2020-01-01' })
    }
    addOrder(sqlite, customerId, { orderNumber: 'PO-DONE-LATE', status: 'delivered', dueDate: '2020-01-01' })
    addOrder(sqlite, customerId, { orderNumber: 'PO-CANCEL-LATE', status: 'cancelled', dueDate: '2020-01-01' })
    addOrder(sqlite, customerId, { orderNumber: 'PO-FUTURE', status: 'in_progress', dueDate: '2099-01-01' })

    const alerts = getSmartAlerts(sqlite).filter(
      (alert) => alert.type === 'overdue_order' && alert.id !== 'overdue-critical-summary'
    )
    const titles = alerts.map((alert) => alert.title).sort()
    expect(titles).toEqual([
      'PO-LATE-completed',
      'PO-LATE-confirmed',
      'PO-LATE-draft',
      'PO-LATE-in_progress'
    ])
    expect(alerts.every((alert) => alert.route === '/workshop-floor')).toBe(true)
    expect(alerts.every((alert) => alert.severity === 'danger')).toBe(true)
    sqlite.close()
  })

  it('٢) مفيش إشعارات تأخير لما كل الأوامر مسلَّمة أو معادها لسه ما جاش', () => {
    const { sqlite, customerId } = setup()
    addOrder(sqlite, customerId, { orderNumber: 'PO-OK-1', status: 'delivered', dueDate: '2020-01-01' })
    addOrder(sqlite, customerId, { orderNumber: 'PO-OK-2', status: 'in_progress', dueDate: '2099-01-01' })
    const alerts = getSmartAlerts(sqlite).filter((alert) => alert.type === 'overdue_order')
    expect(alerts).toHaveLength(0)
    sqlite.close()
  })
})


describe('تنبيه التأخير التصاعدي (أكتر من حد الأيام)', () => {
  it('٣) أمر عدّى ٧ أيام بيطلّع تنبيه تصاعدي، واللي أقل من كده لأ', () => {
    const { sqlite, customerId } = setup()
    const nowIso = new Date().toISOString()
    const insert = sqlite.prepare(
      `INSERT INTO production_orders
        (order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES (?, ?, 'silk_screen', 'in_progress', ?, ?, 100, 0, 0, 0, 0, 0, ?)`
    )
    // متأخر 3 أيام و10 أيام عن تاريخ اليوم
    const day = (offset: number) => {
      const d = new Date()
      d.setDate(d.getDate() + offset)
      return d.toISOString().slice(0, 10)
    }
    insert.run('PO-LATE-3', customerId, day(-10), day(-3), nowIso)
    insert.run('PO-LATE-10', customerId, day(-20), day(-10), nowIso)

    const alerts = getSmartAlerts(sqlite)
    const critical = alerts.find((alert) => alert.id === 'overdue-critical-summary')
    expect(critical).toBeTruthy()
    expect(critical!.severity).toBe('danger')
    expect(critical!.title).toContain('1')
    expect(critical!.route).toBe('/workshop-floor')

    // كل أمر متأخر بيوضح عدد أيام التأخير في الإشعار
    const orderAlert = alerts.find((alert) => alert.title === 'PO-LATE-3')
    expect(orderAlert?.subtitle).toContain('3')
    sqlite.close()
  })

  it('٤) الحد بيتقرأ من الإعدادات — لو اترفع لـ٣٠ مفيش تنبيه تصاعدي لأمر متأخر ١٠ أيام', () => {
    const { sqlite, customerId } = setup()
    const nowIso = new Date().toISOString()
    sqlite
      .prepare(
        `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
         VALUES ('overdue_critical_days', '30', 'يوم', '1', '365', 0)`
      )
      .run()
    const d = new Date()
    d.setDate(d.getDate() - 10)
    sqlite
      .prepare(
        `INSERT INTO production_orders
          (order_number, customer_id, department, status, start_date, due_date, qty,
           estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-LATE-10B', ?, 'silk_screen', 'in_progress', '2026-01-01', ?, 100, 0, 0, 0, 0, 0, ?)`
      )
      .run(customerId, d.toISOString().slice(0, 10), nowIso)

    const alerts = getSmartAlerts(sqlite)
    expect(alerts.find((alert) => alert.id === 'overdue-critical-summary')).toBeUndefined()
    expect(alerts.find((alert) => alert.title === 'PO-LATE-10B')).toBeTruthy()
    sqlite.close()
  })
})
