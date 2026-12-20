import { describe, expect, it } from 'vitest'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import { recordSilkStageLog, getSilkShopFloorSnapshot } from '@main/modules/silkscreen/shopfloor'
import {
  getSilkDefectBreakdown,
  listSilkDefectReasons,
  resolveSilkDefectReason,
  saveSilkDefectReason
} from '@main/modules/silkscreen/defects'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const user = ctx.sqlite.prepare(`SELECT id FROM users LIMIT 1`).get() as { id: number }
  const customer = ctx.sqlite.prepare(`SELECT id FROM customers LIMIT 1`).get() as { id: number }
  const employee = ctx.sqlite.prepare(`SELECT id FROM employees LIMIT 1`).get() as { id: number }
  const ink = ctx.sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
  const order = createSilkOrderV2(ctx.sqlite, user.id, 'admin', {
    sourceType: 'external',
    customerId: customer.id,
    productName: 'تيشيرت',
    designName: 'تصميم عيوب',
    positionsText: 'صدر',
    pressType: 'manual_carousel',
    fabricType: 'cotton',
    priority: 'normal',
    startDate: '2026-12-15',
    dueDate: '2026-12-25',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: false,
    isRush: false,
    sellingPricePerPiece: 120,
    approveImmediately: true,
    matrix: [{ size: 'L', garmentColor: 'أبيض', qty: 100, blanksSource: 'customer', blankItemId: null }],
    colors: [
      {
        colorName: 'أسود',
        isUnderbase: false,
        inkTypeId: ink.id,
        meshCount: 55,
        areaCm2: 300,
        coveragePct: 60,
        screenMode: 'new'
      }
    ]
  } as never)
  return { ctx, userId: user.id, orderId: order.id, employeeId: employee.id }
}

function stageLog(orderId: number, employeeId: number, defectQty: number, defectReasonId?: number | null) {
  return {
    productionOrderId: orderId,
    workDate: '2026-12-20',
    shiftName: 'صباحي',
    employeeId,
    goodQty: 50,
    defectQty,
    setupMinutes: 10,
    printMinutes: 60,
    cureMinutes: 10,
    finishingMinutes: 10,
    inkOutG: 300,
    inkReturnedG: 50,
    spoiledOwnQty: 0,
    spoiledCustomerQty: 0,
    defectReasonId: defectReasonId ?? null,
    defectReason: ''
  }
}

describe('أسباب عيوب السلك سكرين (حل 16)', () => {
  it('القائمة الثابتة موجودة وجاهزة من أول تنصيب', () => {
    const { ctx } = setup()
    const reasons = listSilkDefectReasons(ctx.sqlite)
    expect(reasons.length).toBeGreaterThanOrEqual(10)
    expect(reasons.every((r) => r.code.startsWith('SDF-'))).toBe(true)
    expect(reasons.every((r) => r.isActive)).toBe(true)
    ctx.sqlite.close()
  })

  it('تسجيل عيوب بدون سبب من القائمة بيترفض', () => {
    const { ctx, orderId, employeeId, userId } = setup()
    expect(() => recordSilkStageLog(ctx.sqlite, userId, stageLog(orderId, employeeId, 5))).toThrow(
      'اختار سبب العيب'
    )
    ctx.sqlite.close()
  })

  it('السبب المسجل بيتحفظ بالكود والاسم وبيظهر في التوزيع', () => {
    const { ctx, orderId, employeeId, userId } = setup()
    const reason = listSilkDefectReasons(ctx.sqlite).find((r) => r.code === 'SDF-04')!
    recordSilkStageLog(ctx.sqlite, userId, stageLog(orderId, employeeId, 6, reason.id))
    recordSilkStageLog(ctx.sqlite, userId, stageLog(orderId, employeeId, 2, reason.id))

    const row = ctx.sqlite
      .prepare(
        `SELECT defect_reason AS text, defect_reason_id AS id FROM silk_stage_logs
         WHERE production_order_id = ? ORDER BY id LIMIT 1`
      )
      .get(orderId) as { text: string; id: number }
    expect(row.id).toBe(reason.id)
    expect(row.text).toBe(reason.nameAr)

    const breakdown = getSilkDefectBreakdown(ctx.sqlite, orderId)
    expect(breakdown).toHaveLength(1)
    expect(breakdown[0]!.defectQty).toBe(8)
    expect(breakdown[0]!.sharePctInt).toBe(10000)

    const snap = getSilkShopFloorSnapshot(ctx.sqlite, orderId)
    expect(snap.defectsByReason[0]!.code).toBe('SDF-04')
    ctx.sqlite.close()
  })

  it('السبب الموقوف مايتسجلش عليه عيب', () => {
    const { ctx, orderId, employeeId, userId } = setup()
    const created = saveSilkDefectReason(ctx.sqlite, userId, 'manager', {
      code: 'SDF-T9',
      nameAr: 'سبب تجريبي',
      isActive: false
    })
    expect(() => resolveSilkDefectReason(ctx.sqlite, created.id)).toThrow('موقوف')
    expect(() => recordSilkStageLog(ctx.sqlite, userId, stageLog(orderId, employeeId, 3, created.id))).toThrow(
      'موقوف'
    )
    ctx.sqlite.close()
  })

  it('إضافة وتعديل الأسباب للمدير بس، والكود ما يتكررش', () => {
    const { ctx, userId } = setup()
    expect(() =>
      saveSilkDefectReason(ctx.sqlite, userId, 'operator', { code: 'SDF-X1', nameAr: 'سبب' })
    ).toThrow('للمدير')

    const created = saveSilkDefectReason(ctx.sqlite, userId, 'admin', {
      code: 'SDF-X1',
      nameAr: 'سبب جديد'
    })
    expect(created.isActive).toBe(true)

    const updated = saveSilkDefectReason(ctx.sqlite, userId, 'admin', {
      id: created.id,
      code: 'SDF-X1',
      nameAr: 'سبب معدّل',
      isActive: false
    })
    expect(updated.nameAr).toBe('سبب معدّل')
    expect(updated.isActive).toBe(false)

    expect(() =>
      saveSilkDefectReason(ctx.sqlite, userId, 'admin', { code: 'SDF-01', nameAr: 'مكرر' })
    ).toThrow('مستخدم')
    ctx.sqlite.close()
  })
})
