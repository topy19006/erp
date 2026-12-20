import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import { buildDailyWorkPlan, renderDailyWorkPlanHtml } from '@main/modules/silkscreen/dailyPlan'
import {
  getSilkQualitySummary,
  listSilkQualityIssues,
  recordSilkQualityIssue
} from '@main/modules/silkscreen/quality'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  const ink = ctx.sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }

  const order = createSilkOrderV2(ctx.sqlite, user.id, 'admin', {
    sourceType: 'external',
    customerId: customer.id,
    productName: 'تيشيرت',
    designName: 'خطة اليوم',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-15',
    dueDate: '2026-12-20',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece: 100,
    approveImmediately: true,
    matrix: [{ size: 'L', garmentColor: 'أبيض', qty: 40, blanksSource: 'customer', blankItemId: null }],
    colors: [
      {
        colorName: 'أحمر',
        isUnderbase: false,
        inkTypeId: ink.id,
        meshCount: 55,
        areaCm2: 300,
        coveragePct: 60,
        screenMode: 'new'
      }
    ]
  } as never)

  return { ctx, userId: user.id, orderId: order.id, customerId: customer.id }
}

function actualCost(ctx: ReturnType<typeof setup>['ctx'], orderId: number): number {
  const row = ctx.sqlite
    .prepare(`SELECT actual_cost_int AS cost FROM production_orders WHERE id = ?`)
    .get(orderId) as { cost: number }
  return row.cost
}

describe('خطة التشغيل اليومية (حل 22)', () => {
  it('بتجمع كل أوامر اليوم في ورقة واحدة مع الألوان والحبر والشبلونات', () => {
    const { ctx, orderId } = setup()
    const plan = buildDailyWorkPlan(ctx.sqlite, '2026-12-18')

    expect(plan.orders.map((o) => o.orderId)).toContain(orderId)
    const order = plan.orders.find((o) => o.orderId === orderId)!
    expect(order.colors).toHaveLength(1)
    expect(order.colors[0]!.colorName).toBe('أحمر')
    expect(order.colors[0]!.meshCount).toBe(55)
    expect(order.remainingQty).toBe(40)
    expect(plan.totals.orders).toBe(plan.orders.length)
  })

  it('بتحط الأمر المتأخر في خطة النهاردة، ومش بتعرض اللي لسه ما بدأش', () => {
    const { ctx, orderId } = setup()
    const latePlan = buildDailyWorkPlan(ctx.sqlite, '2026-12-25')
    expect(latePlan.orders.some((o) => o.orderId === orderId)).toBe(true)

    const beforeStart = buildDailyWorkPlan(ctx.sqlite, '2026-12-01')
    expect(beforeStart.orders.some((o) => o.orderId === orderId)).toBe(false)
  })

  it('الورقة المطبوعة فيها الأوامر والألوان والشبلونات ومفيهاش أي أسعار', () => {
    const { ctx, orderId } = setup()
    const plan = buildDailyWorkPlan(ctx.sqlite, '2026-12-18')
    const html = renderDailyWorkPlanHtml(plan, { name: 'مطبعة علام' })
    const order = plan.orders.find((o) => o.orderId === orderId)!
    expect(html).toContain(order.orderNumber)
    expect(html).toContain('أحمر')
    expect(html).toContain('خطة التشغيل اليومية')
    expect(html).not.toContain('سعر')
  })
})

describe('شكاوى وإعادة التشغيل بتكلفتها (حل 27)', () => {
  it('إعادة التشغيل على الورشة بتتضاف على التكلفة الفعلية للأمر', () => {
    const { ctx, userId, orderId } = setup()
    const before = actualCost(ctx, orderId)

    recordSilkQualityIssue(ctx.sqlite, userId, {
      productionOrderId: orderId,
      kind: 'rework',
      issueDate: '2026-12-18',
      reason: 'تسريب حبر',
      qty: 5,
      costInt: 250000,
      chargedTo: 'shop',
      note: ''
    })

    expect(actualCost(ctx, orderId)).toBe(before + 250000)
    const issues = listSilkQualityIssues(ctx.sqlite, orderId)
    expect(issues).toHaveLength(1)
    expect(issues[0]!.reason).toBe('تسريب حبر')
  })

  it('الشكوى اللي على العميل بتتسجل من غير ما تزوّد تكلفة الورشة', () => {
    const { ctx, userId, orderId } = setup()
    const before = actualCost(ctx, orderId)

    recordSilkQualityIssue(ctx.sqlite, userId, {
      productionOrderId: orderId,
      kind: 'complaint',
      issueDate: '2026-12-18',
      reason: 'لون مش مطابق',
      qty: 2,
      costInt: 100000,
      chargedTo: 'customer',
      note: 'اتعوض بخصم'
    })

    expect(actualCost(ctx, orderId)).toBe(before)
    const summary = getSilkQualitySummary(ctx.sqlite, {
      fromDate: '2026-12-01',
      toDate: '2026-12-31'
    })
    expect(summary.totals.customerCostInt).toBe(100000)
    expect(summary.totals.shopCostInt).toBe(0)
  })

  it('الملخص بيكشف العميل اللي شكاويه متكررة', () => {
    const { ctx, userId, orderId, customerId } = setup()
    for (const date of ['2026-12-16', '2026-12-17']) {
      recordSilkQualityIssue(ctx.sqlite, userId, {
        productionOrderId: orderId,
        kind: 'complaint',
        issueDate: date,
        reason: 'لون باهت',
        qty: 1,
        costInt: 50000,
        chargedTo: 'shop',
        note: ''
      })
    }

    const summary = getSilkQualitySummary(ctx.sqlite, {
      fromDate: '2026-12-01',
      toDate: '2026-12-31'
    })
    const row = summary.byCustomer.find((c) => c.customerId === customerId)!
    expect(row.complaints).toBe(2)
    expect(row.repeated).toBe(true)
    expect(summary.byReason[0]!.reason).toBe('لون باهت')
    expect(summary.totals.shopCostInt).toBe(100000)
  })

  it('بترفض تسجيل مشكلة على أمر مسودة', () => {
    const { ctx, userId } = setup()
    ctx.sqlite
      .prepare(`UPDATE production_orders SET status = 'draft' WHERE department = 'silk_screen'`)
      .run()
    const orderId = (
      ctx.sqlite.prepare(`SELECT id FROM production_orders WHERE department = 'silk_screen' LIMIT 1`).get() as {
        id: number
      }
    ).id

    expect(() =>
      recordSilkQualityIssue(ctx.sqlite, userId, {
        productionOrderId: orderId,
        kind: 'complaint',
        issueDate: '2026-12-18',
        reason: '',
        qty: 1,
        costInt: 1000,
        chargedTo: 'shop',
        note: ''
      })
    ).toThrow()
  })
})
