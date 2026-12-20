import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { getSmartAlerts } from '@main/services/alerts'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import {
  getSilkMaintenanceStatus,
  listSilkMaintenance,
  recordSilkMaintenance
} from '@main/modules/silkscreen/maintenance'
import { buildSilkOrderShareMessage, normalizeWhatsAppPhone } from '@main/modules/silkscreen/share'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_am', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-AM1', 'شركة النصر للنسيج', '', 0, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO employees (code, full_name, department, pay_type, base_salary_or_rate_int, created_at)
       VALUES ('EMP-AM1', 'فني طباعة', 'silk_screen', 'monthly', 50000000, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(`UPDATE app_settings SET value = 'false' WHERE key = 'silk_require_print_sheet_fields'`)
    .run()

  return { sqlite: ctx.sqlite, userId: 1 }
}

function makeOrder(
  sqlite: ReturnType<typeof setup>['sqlite'],
  userId: number,
  input: { qty: number; unitPrice: number; dueDate: string; approve?: boolean }
) {
  return createSilkOrderV2(sqlite, userId, 'admin', {
    sourceType: 'external',
    customerId: 1,
    productName: 'تيشيرت',
    designName: 'شعار النادي',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-01',
    dueDate: input.dueDate,
    designImagePath: '/tmp/design.png',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece: input.unitPrice,
    approveImmediately: input.approve === true,
    matrix: [{ size: 'M', garmentColor: 'أسود', qty: input.qty, blanksSource: 'customer' }],
    positions: [
      {
        positionType: 'front',
        widthCm: 28,
        heightCm: 32,
        offsetFromCollarCm: 8,
        offsetFromCenterCm: 0,
        referencePoint: 'collar'
      }
    ],
    colors: [
      {
        colorName: 'أحمر',
        isUnderbase: false,
        inkTypeId: 1,
        meshCount: 55,
        areaCm2: 300,
        coveragePct: 40,
        screenMode: 'new'
      }
    ]
  })
}

describe('تنبيهات الشيكات والتحصيل (حل 18)', () => {
  it('ينبّه على الشيك القريب من الاستحقاق والمتأخر، وبيسيب البعيد', () => {
    const { sqlite } = setup()
    const insert = sqlite.prepare(
      `INSERT INTO acc_cheques
       (cheque_number, direction, bank_name, due_date, drawer_name, customer_id, supplier_id,
        amount_int, status, bounce_fee_int, bank_account_code, created_at)
       VALUES (?, ?, 'بنك مصر', ?, ?, ?, NULL, ?, ?, 0, '1110', ?)`
    )
    const now = new Date().toISOString()
    const shiftDate = (days: number): string =>
      (
        sqlite
          .prepare(`SELECT date('now', 'localtime', ?) AS d`)
          .get(`${days >= 0 ? '+' : ''}${days} days`) as { d: string }
      ).d

    insert.run('CH-1001', 'received', shiftDate(3), 'عميل', 1, 5_000_000, 'under_collection', now)
    insert.run('CH-1002', 'issued', shiftDate(40), 'مورد', null, 3_000_000, 'issued', now)
    insert.run('CH-1003', 'received', shiftDate(-2), 'عميل', 1, 7_000_000, 'deposited', now)

    const alerts = getSmartAlerts(sqlite).filter((a) => a.type === 'cheque_due')
    expect(alerts).toHaveLength(2)
    const late = alerts.find((a) => a.title.includes('CH-1003'))
    const soon = alerts.find((a) => a.title.includes('CH-1001'))
    expect(late?.severity).toBe('danger')
    expect(late?.subtitle).toContain('متأخر 2 يوم')
    expect(soon?.severity).toBe('warning')
    expect(alerts.some((a) => a.title.includes('CH-1002'))).toBe(false)
  })

  it('يقرأ عدد أيام التنبيه من الإعدادات', () => {
    const { sqlite } = setup()
    sqlite.prepare(`UPDATE app_settings SET value = '0' WHERE key = 'acc_cheque_due_lead_days'`).run()
    const dueDate = (
      sqlite.prepare(`SELECT date('now', 'localtime', '+3 days') AS d`).get() as { d: string }
    ).d
    sqlite
      .prepare(
        `INSERT INTO acc_cheques
         (cheque_number, direction, bank_name, due_date, drawer_name, customer_id, supplier_id,
          amount_int, status, bounce_fee_int, bank_account_code, created_at)
         VALUES ('CH-2001', 'received', 'بنك مصر', ?, 'عميل', 1, NULL, 5000000, 'under_collection', 0, '1110', ?)`
      )
      .run(dueDate, new Date().toISOString())
    expect(getSmartAlerts(sqlite).filter((a) => a.type === 'cheque_due')).toHaveLength(0)
  })

  it('ينبّه على التحصيل المتأخر ويشيل التنبيه بعد السداد الكامل', () => {
    const { sqlite, userId } = setup()
    const unpaid = makeOrder(sqlite, userId, {
      qty: 100,
      unitPrice: 30,
      dueDate: '2020-01-01',
      approve: true
    })
    const paid = makeOrder(sqlite, userId, {
      qty: 100,
      unitPrice: 30,
      dueDate: '2020-01-01',
      approve: true
    })
    sqlite
      .prepare(
        `INSERT INTO silk_order_payments
         (production_order_id, cash_box_id, amount_int, payment_method, payment_date, notes, created_at)
         VALUES (?, 1, ?, 'cash', '2020-01-02', '', ?)`
      )
      .run(paid.id, paid.sellingPriceInt, new Date().toISOString())

    const alerts = getSmartAlerts(sqlite).filter((a) => a.type === 'collection_due')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.title).toContain(unpaid.orderNumber)
    expect(alerts[0]!.severity).toBe('danger')
    expect(alerts[0]!.subtitle).toContain('متبقي')
  })
})

describe('سجل صيانة ماكينات السلك سكرين (حل 23)', () => {
  it('يحسب القطع اللي اشتغلت من آخر صيانة ويطلع تنبيه لما تعدي الحد', () => {
    const { sqlite, userId } = setup()
    const order = makeOrder(sqlite, userId, {
      qty: 200,
      unitPrice: 30,
      dueDate: '2026-12-20',
      approve: true
    })

    sqlite.prepare(`UPDATE app_settings SET value = '100' WHERE key = 'silk_maint_interval_pieces'`).run()

    const first = recordSilkMaintenance(sqlite, userId, {
      machineType: 'press',
      maintType: 'clean',
      maintDate: '2026-12-01',
      costEgp: 150
    })
    expect(first.id).toBeGreaterThan(0)
    expect(first.costInt).toBe(1_500_000)
    expect(first.piecesSinceLastInt).toBe(0)

    const insertLog = sqlite.prepare(
      `INSERT INTO silk_stage_logs
       (production_order_id, work_date, shift_name, employee_id, good_qty, defect_qty, created_at)
       VALUES (?, ?, 'صباحي', 1, ?, 0, ?)`
    )
    insertLog.run(order.id, '2026-12-05', 80, new Date().toISOString())
    insertLog.run(order.id, '2026-12-06', 70, new Date().toISOString())

    const status = getSilkMaintenanceStatus(sqlite).find((s) => s.machineType === 'press')!
    expect(status.lastMaintDate).toBe('2026-12-01')
    expect(status.piecesSinceInt).toBe(150)
    expect(status.due).toBe(true)

    const alerts = getSmartAlerts(sqlite).filter((a) => a.type === 'maintenance_due')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]!.title).toContain('المكبس')

    // الصيانة التانية بتسجّل القطع اللي اشتغلت من اللي قبلها
    const second = recordSilkMaintenance(sqlite, userId, {
      machineType: 'press',
      maintType: 'lubricate',
      maintDate: '2026-12-07',
      costEgp: 0
    })
    expect(second.piecesSinceLastInt).toBe(150)

    const after = getSilkMaintenanceStatus(sqlite).find((s) => s.machineType === 'press')!
    expect(after.piecesSinceInt).toBe(0)
    expect(after.due).toBe(false)

    const rows = listSilkMaintenance(sqlite, { machineType: 'press' })
    expect(rows).toHaveLength(2)
    expect(rows[0]!.maintDate).toBe('2026-12-07')
  })

  it('مافيش تنبيه صيانة والحد صفر', () => {
    const { sqlite, userId } = setup()
    const order = makeOrder(sqlite, userId, {
      qty: 10,
      unitPrice: 20,
      dueDate: '2026-12-20',
      approve: true
    })
    recordSilkMaintenance(sqlite, userId, {
      machineType: 'squeegee',
      maintType: 'clean',
      maintDate: '2026-12-01',
      costEgp: 0
    })
    sqlite
      .prepare(
        `INSERT INTO silk_stage_logs
         (production_order_id, work_date, shift_name, employee_id, good_qty, defect_qty, created_at)
         VALUES (?, '2026-12-02', 'صباحي', 1, 5000, 0, ?)`
      )
      .run(order.id, new Date().toISOString())
    expect(getSmartAlerts(sqlite).filter((a) => a.type === 'maintenance_due')).toHaveLength(0)
  })
})

describe('مشاركة أمر السلك سكرين على واتساب (حل 30)', () => {
  it('تطبّع رقم الموبايل المصري لصيغة واتساب', () => {
    expect(normalizeWhatsAppPhone('01012379950')).toBe('201012379950')
    expect(normalizeWhatsAppPhone('+20 101 237 9950')).toBe('201012379950')
    expect(normalizeWhatsAppPhone('00201012379950')).toBe('201012379950')
    expect(normalizeWhatsAppPhone('')).toBe('')
  })

  it('تكوّب رسالة عرض سعر بالكمية والسعر والميعاد من الأمر نفسه', () => {
    const { sqlite, userId } = setup()
    const draft = makeOrder(sqlite, userId, { qty: 120, unitPrice: 25, dueDate: '2026-12-25' })

    const share = buildSilkOrderShareMessage(sqlite, draft.id)
    expect(share.orderNumber).toBe(draft.orderNumber)
    expect(share.text).toContain('عرض سعر')
    expect(share.text).toContain('120 قطعة')
    expect(share.text).toContain('25.00')
    expect(share.text).toContain('3,000.00')
    expect(share.text).toContain('2026-12-25')
    // العميل مالوش رقم على الملف
    expect(share.phone).toBe('')
    expect(share.url).toBe('')
  })

  it('تبني رابط واتساب برقم العميل والنص متشفّر', () => {
    const { sqlite, userId } = setup()
    sqlite.prepare(`UPDATE customers SET phone = '01012379950' WHERE id = 1`).run()
    const approved = makeOrder(sqlite, userId, {
      qty: 120,
      unitPrice: 25,
      dueDate: '2026-12-25',
      approve: true
    })

    const share = buildSilkOrderShareMessage(sqlite, approved.id)
    expect(share.text).toContain('أمر سلك سكرين')
    expect(share.phone).toBe('201012379950')
    expect(share.url.startsWith('https://wa.me/201012379950?text=')).toBe(true)
    expect(share.url).not.toContain(' ')
  })
})
