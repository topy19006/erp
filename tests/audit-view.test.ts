import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  categorizeEvent,
  describeAuditAction,
  queryAuditView
} from '@main/modules/system/auditView'

/**
 * سجل التدقيق المرئي: الأحداث بتتحول لنوع مفهوم ووصف عربي و«قبل ← بعد»،
 * مع فلترة بالتاريخ والمستخدم والنوع والبحث.
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()
  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('manager', 'مدير عام', 1)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('storekeeper', 'أمين مخزن', 0)`
    )
    .run()
  const admin = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('mgr', 'hash', 'مدير المصنع', 'manager', 0, ?)`
    )
    .run(nowIso)
  const store = ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('store', 'hash', 'أمين المخزن', 'storekeeper', 0, ?)`
    )
    .run(nowIso)

  const insert = ctx.sqlite.prepare(
    `INSERT INTO audit_log (user_id, action, table_name, record_id, old_json, new_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  insert.run(
    Number(admin.lastInsertRowid),
    'UPDATE_PRICE_LEVEL',
    'price_levels',
    '7',
    JSON.stringify({ priceInt: 500000, name: 'جملة' }),
    JSON.stringify({ priceInt: 550000, name: 'جملة' }),
    '2026-12-10T09:00:00.000Z'
  )
  insert.run(
    Number(admin.lastInsertRowid),
    'REVERSE_INVOICE',
    'invoices',
    '42',
    JSON.stringify({ status: 'issued', totalInt: 1200000 }),
    JSON.stringify({ status: 'reversed', totalInt: 1200000 }),
    '2026-12-11T10:30:00.000Z'
  )
  insert.run(
    Number(store.lastInsertRowid),
    'STOCK_MOVEMENT',
    'stock_movements',
    '315',
    null,
    JSON.stringify({ operation: 'issue_to_order', qtyInt: 25000, locationCode: 'SEWING' }),
    '2026-12-12T08:15:00.000Z'
  )
  insert.run(
    Number(admin.lastInsertRowid),
    'SOFT_DELETE_ITEM',
    'items',
    '9',
    JSON.stringify({ name: 'قماش قديم', deletedAt: null }),
    JSON.stringify({ name: 'قماش قديم', deletedAt: '2026-12-13T00:00:00.000Z' }),
    '2026-12-13T00:05:00.000Z'
  )
  insert.run(
    Number(admin.lastInsertRowid),
    'UPDATE_USER',
    'users',
    '3',
    JSON.stringify({ fullName: 'محمد', passwordHash: 'abc123' }),
    JSON.stringify({ fullName: 'محمد علام', passwordHash: 'xyz789' }),
    '2026-12-14T11:00:00.000Z'
  )

  ctx.sqlite
    .prepare(
      `INSERT INTO price_history (entity_type, entity_id, field_name, old_value_int, new_value_int, reason, changed_by_user_id, changed_at)
       VALUES ('quotation', 5, 'unit_price', 250000, 275000, 'زيادة خامة', ?, '2026-12-12T12:00:00.000Z')`
    )
    .run(Number(admin.lastInsertRowid))

  return { sqlite: ctx.sqlite }
}

describe('سجل التدقيق المرئي', () => {
  it('١) بيحوّل الأكواد الخام لنوع ووصف مفهوم', () => {
    const { sqlite } = setup()
    const result = queryAuditView(sqlite, { fromDate: '2026-12-01', toDate: '2026-12-31' })

    expect(result.total).toBe(6)
    const price = result.rows.find((r) => r.action === 'UPDATE_PRICE_LEVEL')
    expect(price?.category).toBe('price')
    expect(price?.categoryLabel).toBe('أسعار وخصومات')
    expect(price?.actionLabel).toBe('تعديل مستوى سعر')
    expect(price?.changes[0]?.oldValue).toBe('50.00')
    expect(price?.changes[0]?.newValue).toBe('55.00')

    const invoice = result.rows.find((r) => r.action === 'REVERSE_INVOICE')
    expect(invoice?.category).toBe('invoice')
    expect(invoice?.severity).toBe('high')

    const stock = result.rows.find((r) => r.action === 'STOCK_MOVEMENT')
    expect(stock?.category).toBe('stock')
    expect(stock?.userName).toBe('أمين المخزن')
  })

  it('١ب) حركة المخزن بتتوصف بالعربي ومفيش أسهم فاضية', () => {
    const { sqlite } = setup()
    const result = queryAuditView(sqlite, { fromDate: '2026-12-01', toDate: '2026-12-31' })
    const stock = result.rows.find((r) => r.action === 'STOCK_MOVEMENT')

    // السجل ده إنشاء حركة (مفيش «قبل»)، فالتغييرات فاضية والوصف بيشرح الحركة
    expect(stock?.changes).toHaveLength(0)
    expect(stock?.summary).toContain('حركة مخزن')
    expect(stock?.summary).toContain('صرف على أمر تشغيل')
    expect(stock?.summary).toContain('25.00')
    expect(stock?.summary).toContain('SEWING')
    expect(stock?.summary).not.toContain('issue_to_order')
  })

  it('١ج) مفيش حدث بلا وصف: كل سطر ملخصه فيه كلام', () => {
    const { sqlite } = setup()
    const result = queryAuditView(sqlite, { fromDate: '2026-12-01', toDate: '2026-12-31' })
    for (const row of result.rows) {
      expect(row.summary.trim().length, row.action).toBeGreaterThan(0)
      expect(row.summary, row.action).not.toBe('—')
    }
  })

  it('٢) تغييرات الأسعار من price_history بتيجي كحدث سعر', () => {
    const { sqlite } = setup()
    const result = queryAuditView(sqlite, { category: 'price' })
    const priceRows = result.rows.filter((r) => r.source === 'price')
    expect(priceRows).toHaveLength(1)
    expect(priceRows[0]?.summary).toContain('تعديل سعر')
    expect(priceRows[0]?.changes[0]?.newValue).toBe('27.50')
  })

  it('٣) الفلترة بالمستخدم والنوع والتاريخ والبحث', () => {
    const { sqlite } = setup()
    const storeUser = sqlite
      .prepare(`SELECT id FROM users WHERE username = 'store'`)
      .get() as { id: number }

    const byUser = queryAuditView(sqlite, { userId: storeUser.id })
    expect(byUser.total).toBe(1)
    expect(byUser.rows[0]?.action).toBe('STOCK_MOVEMENT')

    const byCategory = queryAuditView(sqlite, { category: 'invoice' })
    expect(byCategory.rows.every((r) => r.category === 'invoice')).toBe(true)

    const byDate = queryAuditView(sqlite, { fromDate: '2026-12-13', toDate: '2026-12-13' })
    expect(byDate.total).toBe(1)
    expect(byDate.rows[0]?.action).toBe('SOFT_DELETE_ITEM')

    const bySearch = queryAuditView(sqlite, { search: 'قماش قديم' })
    expect(bySearch.rows.some((r) => r.action === 'SOFT_DELETE_ITEM')).toBe(true)
  })

  it('٤) كلمة السر مبتظهرش في التفاصيل', () => {
    const { sqlite } = setup()
    const result = queryAuditView(sqlite, { category: 'users' })
    const row = result.rows.find((r) => r.action === 'UPDATE_USER')
    expect(row?.changes.every((c) => c.oldValue === '••••' || !/password/i.test(c.field))).toBe(true)
    expect(JSON.stringify(row?.changes)).not.toContain('abc123')
  })

  it('٥) التصنيف والوصف بيشتغلوا لأكواد مش معروفة بالقائمة', () => {
    expect(categorizeEvent('audit', 'INV2_BIN_TRANSFER', 'stock_balances')).toBe('stock')
    expect(categorizeEvent('audit', 'UPDATE_EMPLOYEE', 'employees')).toBe('payroll')
    expect(describeAuditAction('SOMETHING_NEW')).toBe('SOMETHING_NEW')
    expect(describeAuditAction('UPDATE_SETTING')).toBe('تعديل إعداد')
  })
})
