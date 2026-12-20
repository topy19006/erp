import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { ensureDefaultChartOfAccounts } from '@main/modules/accounting/service'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import { toQtyInt } from '@shared/money'
import {
  getSilkMaterialForecast,
  inkGramsForColor,
  stockBalanceToKg
} from '@main/modules/silkscreen/materialForecast'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  ensureDefaultChartOfAccounts(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  return { ctx, userId: user.id, customerId: customer.id }
}

function createOrder(
  data: ReturnType<typeof setup>,
  options: {
    qty?: number
    dueDate?: string
    meshCount?: number
    inkTypeId?: number
    areaCm2?: number
    coveragePct?: number
    screenMode?: 'new' | 'reuse'
    garmentColor?: string
  } = {}
) {
  const qty = options.qty ?? 120
  return createSilkOrderV2(data.ctx.sqlite, data.userId, 'admin', {
    sourceType: 'direct',
    customerId: data.customerId,
    productName: 'تيشيرت',
    designName: 'شعار',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-15',
    dueDate: options.dueDate ?? '2026-12-20',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece: 25,
    approveImmediately: true,
    matrix: [
      { size: 'L', garmentColor: 'أبيض', qty, blanksSource: 'customer', blankItemId: null }
    ],
    colors: [
      {
        colorName: 'أسود',
        garmentColor: options.garmentColor ?? '',
        isUnderbase: false,
        inkTypeId: options.inkTypeId ?? 1,
        meshCount: options.meshCount ?? 55,
        areaCm2: options.areaCm2 ?? 300,
        coveragePct: options.coveragePct ?? 60,
        screenMode: options.screenMode ?? 'new'
      }
    ]
  } as never)
}

describe('توقع احتياج الخامات للسلك سكرين (حل 24)', () => {
  it('بيحسب الحبر بنفس معادلة محرك التكلفة', () => {
    // 120 قطعة، هالك 3%، مساحة 300، تغطية 60%، كثافة 0.0045، فاقد 5%، حبر ثابت 25 جم
    const grams = inkGramsForColor({
      pieces: 120,
      areaCm2: 300,
      coveragePct: 60,
      depositGPerCm2: 0.0045,
      inkLossPct: 5,
      fixedInkPerScreenG: 25,
      defectRatePct: 3
    }).toNumber()
    // الكمية الإجمالية = ceil(120 / 0.97) = 124
    expect(grams).toBeCloseTo(124 * 300 * 0.6 * 0.0045 * 1.05 + 25, 3)
  })

  it('بيحوّل رصيد المخزون للكيلو حسب الوحدة', () => {
    expect(stockBalanceToKg(toQtyInt(20), 'كجم')).toBeCloseTo(20, 3)
    expect(stockBalanceToKg(toQtyInt(500), 'جم')).toBeCloseTo(0.5, 3)
    expect(stockBalanceToKg(toQtyInt(3), 'بكرة')).toBeNull()
  })

  it('بيجمع احتياج الأوامر المستحقة ويقارنه بالرصيد', () => {
    const data = setup()
    // نوع الحبر مربوط بصنف الحبر الأبيض (20 كجم في البذرة)
    data.ctx.sqlite.prepare(`UPDATE silk_ink_types SET item_id = ? WHERE id = 1`).run(2)
    createOrder(data, { qty: 120, dueDate: '2026-12-20' })

    const forecast = getSilkMaterialForecast(data.ctx.sqlite, {
      fromDate: '2026-12-15',
      days: 7
    })

    expect(forecast.orders).toHaveLength(1)
    expect(forecast.orders[0]!.remainingQty).toBe(120)
    expect(forecast.inks).toHaveLength(1)
    const ink = forecast.inks[0]!
    expect(ink.inkTypeName).toContain('بلاستيزول')
    expect(ink.needGrams).toBeCloseTo(124 * 300 * 0.6 * 0.0045 * 1.05 + 25, 1)
    const itemRow = data.ctx.sqlite
      .prepare(`SELECT current_qty_int AS qtyInt, unit FROM items WHERE id = 2`)
      .get() as { qtyInt: number; unit: string }
    expect(ink.balanceKg).toBeCloseTo(stockBalanceToKg(itemRow.qtyInt, itemRow.unit)!, 3)
    expect(ink.status).toBe('ok')
    // لون واحد جديد على شبكة 55 → شبلونة واحدة وفيلم واحد
    expect(forecast.totals.newScreens).toBe(1)
    expect(forecast.totals.films).toBe(1)
    expect(forecast.screens[0]!).toMatchObject({ meshCount: 55, newScreens: 1, films: 1 })
  })

  it('بيقول النقص لما الرصيد أقل من الاحتياج', () => {
    const data = setup()
    data.ctx.sqlite.prepare(`UPDATE silk_ink_types SET item_id = ? WHERE id = 1`).run(2)
    data.ctx.sqlite.prepare(`UPDATE items SET current_qty_int = ? WHERE id = 2`).run(toQtyInt(0.05))
    createOrder(data, { qty: 120 })

    const forecast = getSilkMaterialForecast(data.ctx.sqlite, {
      fromDate: '2026-12-15',
      days: 7
    })
    const ink = forecast.inks[0]!
    expect(ink.status).toBe('short')
    expect(ink.shortfallKg).toBeCloseTo(ink.needKg - 0.05, 3)
    expect(forecast.totals.inkShortfallKg).toBeGreaterThan(0)
  })

  it('بيعلّم نوع الحبر غير المربوط بدل ما يفترض رصيد', () => {
    const data = setup()
    createOrder(data, { qty: 60 })
    const forecast = getSilkMaterialForecast(data.ctx.sqlite, {
      fromDate: '2026-12-15',
      days: 7
    })
    const ink = forecast.inks[0]!
    expect(ink.status).toBe('unlinked')
    expect(ink.balanceKg).toBeNull()
    expect(ink.shortfallKg).toBeNull()
    expect(forecast.warnings.some((w) => w.includes('مش مربوط'))).toBe(true)
  })

  it('بيستبعد الأوامر اللي استحقاقها بعد النافذة', () => {
    const data = setup()
    createOrder(data, { qty: 100, dueDate: '2027-01-15' })
    const forecast = getSilkMaterialForecast(data.ctx.sqlite, {
      fromDate: '2026-12-15',
      days: 7
    })
    expect(forecast.orders).toHaveLength(0)
    expect(forecast.warnings.some((w) => w.includes('مفيش أوامر'))).toBe(true)
  })

  it('بيخصم الكمية اللي اتطبع فعلاً من التوقع', () => {
    const data = setup()
    data.ctx.sqlite.prepare(`UPDATE silk_ink_types SET item_id = ? WHERE id = 1`).run(2)
    const orderId = createOrder(data, { qty: 100 }) as { id: number }
    const employee = data.ctx.sqlite
      .prepare(`SELECT id FROM employees LIMIT 1`)
      .get() as { id: number } | undefined
    if (!employee) return
    data.ctx.sqlite
      .prepare(
        `INSERT INTO silk_stage_logs (production_order_id, work_date, employee_id, good_qty, created_at)
         VALUES (?, '2026-12-16', ?, 40, '2026-12-16T10:00:00Z')`
      )
      .run(orderId.id, employee.id)

    const forecast = getSilkMaterialForecast(data.ctx.sqlite, {
      fromDate: '2026-12-15',
      days: 7
    })
    expect(forecast.orders[0]!.printedQty).toBe(40)
    expect(forecast.orders[0]!.remainingQty).toBe(60)
    // الاحتياج اتحسب على الباقي: ceil(60 / 0.97) = 62
    expect(forecast.inks[0]!.needGrams).toBeCloseTo(62 * 300 * 0.6 * 0.0045 * 1.05 + 25, 1)
  })

  it('بيعد الشبلونات القابلة لإعادة الاستخدام على نفس الشبكة', () => {
    const data = setup()
    data.ctx.sqlite
      .prepare(
        `INSERT INTO silk_screens (code, mesh_count, frame_size, use_count, max_uses, status, created_at)
         VALUES ('SCR-9001', 55, '60x80', 3, 50, 'active', '2026-12-01T00:00:00Z')`
      )
      .run()
    createOrder(data, { qty: 50 })
    const forecast = getSilkMaterialForecast(data.ctx.sqlite, {
      fromDate: '2026-12-15',
      days: 7
    })
    expect(forecast.screens[0]!.activeReusable).toBeGreaterThanOrEqual(1)
  })
})
