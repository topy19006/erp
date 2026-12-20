import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  createSilkOrderV2,
  duplicateSilkOrder,
  getSilkOrderDetailV2,
  searchSilkOrdersV2
} from '@main/modules/silkscreen/orders'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('operator', 'عامل', 0)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_sr', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)

  for (const [code, name] of [
    ['C-SR1', 'شركة النصر للنسيج'],
    ['C-SR2', 'مصنع الدلتا للتريكو']
  ] as const) {
    ctx.sqlite
      .prepare(`INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES (?, ?, '', 0, ?)`)
      .run(code, name, nowIso)
  }

  ctx.sqlite
    .prepare(`UPDATE app_settings SET value = 'false' WHERE key = 'silk_require_print_sheet_fields'`)
    .run()

  return { sqlite: ctx.sqlite, userId: 1 }
}

type Db = ReturnType<typeof setup>['sqlite']

function makeOrder(
  sqlite: Db,
  userId: number,
  input: {
    customerId: number
    designName: string
    startDate: string
    dueDate: string
    qty: number
    unitPrice: number
    approve?: boolean
  }
) {
  return createSilkOrderV2(sqlite, userId, 'admin', {
    sourceType: 'external',
    customerId: input.customerId,
    productName: 'تيشيرت',
    designName: input.designName,
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: input.startDate,
    dueDate: input.dueDate,
    designImagePath: '/tmp/design.png',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece: input.unitPrice,
    approveImmediately: input.approve === true,
    matrix: [
      { size: 'M', garmentColor: 'أسود', qty: input.qty, blanksSource: 'customer' }
    ],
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

describe('بحث وفلترة وصفحات أوامر السلك سكرين (حل 13)', () => {
  it('يفلتر بالحالة والعميل والتاريخ ويعيد الإجمالي الصح', () => {
    const { sqlite, userId } = setup()
    const a = makeOrder(sqlite, userId, {
      customerId: 1,
      designName: 'شعار النادي',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      qty: 100,
      unitPrice: 30
    })
    makeOrder(sqlite, userId, {
      customerId: 2,
      designName: 'خط عربي',
      startDate: '2026-12-05',
      dueDate: '2026-12-20',
      qty: 50,
      unitPrice: 40,
      approve: true
    })

    expect(searchSilkOrdersV2(sqlite, 'admin').total).toBe(2)

    const byStatus = searchSilkOrdersV2(sqlite, 'admin', { status: 'draft' })
    expect(byStatus.total).toBe(1)
    expect(byStatus.rows[0]!.id).toBe(a.id)

    expect(searchSilkOrdersV2(sqlite, 'admin', { customerId: 2 }).total).toBe(1)

    // الفلتر على تاريخ الميعاد: الأمر الأول ميعاده 2026-12-10 فيطلع بره المدى ده
    const byDate = searchSilkOrdersV2(sqlite, 'admin', { fromDate: '2026-12-11', toDate: '2026-12-31' })
    expect(byDate.total).toBe(1)
    expect(byDate.rows[0]!.customerName).toBe('مصنع الدلتا للتريكو')
  })

  it('يبحث بالعربي متجاهل التشكيل والهمزات واسم العميل', () => {
    const { sqlite, userId } = setup()
    makeOrder(sqlite, userId, {
      customerId: 1,
      designName: 'شعار النادي',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      qty: 100,
      unitPrice: 30
    })
    makeOrder(sqlite, userId, {
      customerId: 2,
      designName: 'خط عربي',
      startDate: '2026-12-05',
      dueDate: '2026-12-20',
      qty: 50,
      unitPrice: 40
    })

    expect(searchSilkOrdersV2(sqlite, 'admin', { search: 'النصر' }).total).toBe(1)
    expect(searchSilkOrdersV2(sqlite, 'admin', { search: 'شعـار' }).total).toBe(1)
    expect(searchSilkOrdersV2(sqlite, 'admin', { search: 'SS-2026' }).total).toBe(2)
    expect(searchSilkOrdersV2(sqlite, 'admin', { search: 'حاجة مش موجودة' }).total).toBe(0)
  })

  it('يقسّم النتائج لصفحات والإجمالي بيفضل إجمالي المطابق', () => {
    const { sqlite, userId } = setup()
    for (let i = 1; i <= 5; i += 1) {
      makeOrder(sqlite, userId, {
        customerId: 1,
        designName: `تصميم ${i}`,
        startDate: '2026-12-01',
        dueDate: `2026-12-${String(10 + i).padStart(2, '0')}`,
        qty: 10 * i,
        unitPrice: 20
      })
    }

    const first = searchSilkOrdersV2(sqlite, 'admin', { page: 1, pageSize: 2 })
    expect(first.total).toBe(5)
    expect(first.rows).toHaveLength(2)
    expect(first.page).toBe(1)

    const third = searchSilkOrdersV2(sqlite, 'admin', { page: 3, pageSize: 2 })
    expect(third.total).toBe(5)
    expect(third.rows).toHaveLength(1)
    expect(third.rows[0]!.id).toBeLessThan(first.rows[0]!.id)
  })

  it('يخفي التكلفة عن دور مش مسموح له بيها', () => {
    const { sqlite, userId } = setup()
    makeOrder(sqlite, userId, {
      customerId: 1,
      designName: 'شعار النادي',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      qty: 100,
      unitPrice: 30
    })
    const operatorView = searchSilkOrdersV2(sqlite, 'operator')
    expect(operatorView.rows[0]!.estimatedCostInt).toBeNull()
    expect(operatorView.rows[0]!.sellingPriceInt).toBeNull()
  })
})

describe('تكرار أمر من أمر قديم (حل 19)', () => {
  it('ينسخ العميل والتصميم والمقاسات والألوان ويبدأ مسودة برقم جديد', () => {
    const { sqlite, userId } = setup()
    const source = makeOrder(sqlite, userId, {
      customerId: 2,
      designName: 'خط عربي',
      startDate: '2026-12-01',
      dueDate: '2026-12-11',
      qty: 120,
      unitPrice: 25,
      approve: true
    })

    const copy = duplicateSilkOrder(sqlite, userId, 'admin', {
      sourceOrderId: source.id,
      startDate: '2027-01-05'
    })

    expect(copy.id).not.toBe(source.id)
    expect(copy.orderNumber).not.toBe(source.orderNumber)
    expect(copy.status).toBe('draft')
    expect(copy.customerId).toBe(source.customerId)
    expect(copy.designName).toBe(source.designName)
    expect(copy.productName).toBe(source.productName)
    expect(copy.qty).toBe(source.qty)
    // نفس المدة بين البداية والميعاد بتتحفظ: 10 أيام
    expect(copy.dueDate).toBe('2027-01-15')

    const detail = getSilkOrderDetailV2(sqlite, 'admin', copy.id)
    expect(detail.matrix).toHaveLength(source.matrix.length)
    expect(detail.matrix[0]!.qty).toBe(120)
    expect(detail.matrix[0]!.issuedQty).toBe(0)
    expect(detail.colors).toHaveLength(source.colors.length)
    expect(detail.colors[0]!.colorName).toBe(source.colors[0]!.colorName)

    const positions = sqlite
      .prepare(`SELECT COUNT(*) AS cnt FROM silk_order_positions WHERE production_order_id = ?`)
      .get(copy.id) as { cnt: number }
    expect(positions.cnt).toBe(1)

    // الأمر الجديد بياخد نفس سعر القطعة من الأمر الأصلي
    expect(detail.sellingPriceInt).toBe(source.sellingPriceInt)
  })

  it('يعتمد الأمر الجديد على طول لو المستخدم طلب كده', () => {
    const { sqlite, userId } = setup()
    const source = makeOrder(sqlite, userId, {
      customerId: 1,
      designName: 'شعار',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      qty: 10,
      unitPrice: 20
    })
    const copy = duplicateSilkOrder(sqlite, userId, 'admin', {
      sourceOrderId: source.id,
      startDate: '2027-02-01',
      dueDate: '2027-02-03',
      approveImmediately: true
    })
    expect(copy.status).toBe('approved')
    expect(copy.dueDate).toBe('2027-02-03')
  })

  it('مايكررش أمر محذوف', () => {
    const { sqlite, userId } = setup()
    const source = makeOrder(sqlite, userId, {
      customerId: 1,
      designName: 'شعار',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      qty: 10,
      unitPrice: 20
    })
    sqlite
      .prepare(`UPDATE production_orders SET deleted_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), source.id)
    expect(() =>
      duplicateSilkOrder(sqlite, userId, 'admin', { sourceOrderId: source.id })
    ).toThrow(/محذوف/)
  })
})
