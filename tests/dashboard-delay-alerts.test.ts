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

    const alerts = getSmartAlerts(sqlite).filter((alert) => alert.type === 'overdue_order')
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
