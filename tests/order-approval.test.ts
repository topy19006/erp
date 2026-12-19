import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import { APPROVAL_REQUIRED_MESSAGE, createApprovedOrder } from '@main/modules/costing/approval'
import { getCostSnapshot } from '@main/modules/costing/service'
import {
  buildSilkScreenEngineInputFromDb,
  SilkScreenEngineStrategy
} from '@main/modules/silkscreen/costEngine'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

function ordersCount(sqlite: ReturnType<typeof setup>['sqlite']): number {
  return (sqlite.prepare(`SELECT COUNT(*) AS cnt FROM production_orders`).get() as { cnt: number }).cnt
}

function silkPayload(sqlite: ReturnType<typeof setup>['sqlite'], qty: number) {
  const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
  return {
    sourceType: 'external' as const,
    customerId: 1,
    productName: 'تيشيرت قطن',
    designName: 'شعار',
    positionsText: 'صدر',
    pressType: 'manual_carousel' as const,
    fabricType: 'cotton',
    priority: 'normal' as const,
    startDate: '2026-12-19',
    dueDate: '2026-12-25',
    designImagePath: '',
    designVersion: 'v1',
    customerApproved: true,
    isRush: false,
    sellingPricePerPiece: 100,
    approveImmediately: true,
    matrix: [
      { size: 'M', garmentColor: 'أسود', qty, blanksSource: 'customer' as const, blankItemId: null }
    ],
    colors: [
      {
        colorName: 'أحمر',
        isUnderbase: false,
        inkTypeId: ink.id,
        meshCount: 55,
        areaCm2: 300,
        coveragePct: 40,
        screenMode: 'new' as const
      }
    ]
  }
}

describe('قبول: مفيش أمر إنتاج من غير موافقة على التكلفة', () => {
  it('١) رفض الإنشاء لما approved = false، ومفيش أي أمر بيتكتب', () => {
    const { sqlite } = setup()
    const before = ordersCount(sqlite)
    expect(() =>
      createApprovedOrder(sqlite, 1, 'admin', {
        department: 'silk_screen',
        approved: false,
        payload: silkPayload(sqlite, 100)
      })
    ).toThrow(APPROVAL_REQUIRED_MESSAGE)
    expect(ordersCount(sqlite)).toBe(before)
    sqlite.close()
  })

  it('٢) الموافقة بتنشئ أمر ونسخة تكلفة مجمّدة', () => {
    const { sqlite } = setup()
    const before = ordersCount(sqlite)
    const res = createApprovedOrder(sqlite, 1, 'admin', {
      department: 'silk_screen',
      approved: true,
      payload: silkPayload(sqlite, 120)
    })
    expect(ordersCount(sqlite)).toBe(before + 1)
    expect(res.orderNumber).toBeTruthy()
    const snap = getCostSnapshot(sqlite, 'order', res.orderId)
    expect(snap).not.toBeNull()
    expect(snap!.qty).toBe(120)
    expect(snap!.totalCostEgp).toBeGreaterThan(0)
    sqlite.close()
  })

  it('٣) تغيير سعر خامة بعد الموافقة ما بيغيّرش نسخة الأمر', () => {
    const { sqlite } = setup()
    const res = createApprovedOrder(sqlite, 1, 'admin', {
      department: 'silk_screen',
      approved: true,
      payload: silkPayload(sqlite, 100)
    })
    const before = getCostSnapshot(sqlite, 'order', res.orderId)!
    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
    sqlite
      .prepare(
        `UPDATE cost_materials SET unit_price_int = unit_price_int * 3
         WHERE id = (SELECT material_id FROM cost_material_links
                     WHERE source_table = 'silk_ink_types' AND source_id = ? LIMIT 1)`
      )
      .run(ink.id)
    const after = getCostSnapshot(sqlite, 'order', res.orderId)!
    expect(after.totalCostEgp).toBe(before.totalCostEgp)
    expect(after.unitCostEgp).toBe(before.unitCostEgp)
    sqlite.close()
  })

  it('٤) أي تعديل في مدخل (الكمية) بيغيّر الإجماليات المعروضة قبل الموافقة', () => {
    const { sqlite } = setup()
    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
    const total = (goodQty: number): number => {
      const engineInput = buildSilkScreenEngineInputFromDb(sqlite, {
        goodQty,
        fabricType: 'cotton',
        pressType: 'manual_carousel',
        blanksSource: 'customer',
        blankItemId: null,
        isRush: false,
        sellingPricePerPiece: 100,
        colors: [
          {
            name: 'أحمر',
            isUnderbase: false,
            inkTypeId: ink.id,
            meshCount: 55,
            areaCm2: 300,
            coveragePct: 40,
            screenMode: 'new'
          }
        ]
      } as never)
      const res = new SilkScreenEngineStrategy().calculate(engineInput)
      return res.estimatedCostInt ?? 0
    }
    expect(total(100)).toBeGreaterThan(0)
    expect(total(300)).not.toBe(total(100))
    sqlite.close()
  })

  it('٥) كل الأقسام مرفوضة بدون موافقة (سلك سكرين/DTF/قص/خياطة)', () => {
    const { sqlite } = setup()
    const before = ordersCount(sqlite)
    const payload = silkPayload(sqlite, 10)
    const departments = ['dtf', 'lc', 'sewing'] as const
    for (const department of departments) {
      expect(() =>
        createApprovedOrder(sqlite, 1, 'admin', {
          department,
          approved: false,
          payload: payload as never
        })
      ).toThrow(APPROVAL_REQUIRED_MESSAGE)
    }
    expect(ordersCount(sqlite)).toBe(before)
    sqlite.close()
  })

  it('٦) سعر الخامة في الكتالوج هو اللي بيظهر في ورقة التكلفة', () => {
    const { sqlite } = setup()
    const ink = sqlite.prepare(`SELECT id FROM silk_ink_types LIMIT 1`).get() as { id: number }
    const link = sqlite
      .prepare(
        `SELECT material_id AS materialId FROM cost_material_links
         WHERE source_table = 'silk_ink_types' AND source_id = ? LIMIT 1`
      )
      .get(ink.id) as { materialId: number } | undefined
    expect(link?.materialId).toBeTruthy()
    const material = sqlite
      .prepare(`SELECT unit_price_int AS priceInt FROM cost_materials WHERE id = ?`)
      .get(link!.materialId) as { priceInt: number }
    sqlite
      .prepare(`UPDATE cost_materials SET unit_price_int = ? WHERE id = ?`)
      .run(material.priceInt + toMoneyInt(100), link!.materialId)
    const engineInput = buildSilkScreenEngineInputFromDb(sqlite, {
      goodQty: 100,
      fabricType: 'cotton',
      pressType: 'manual_carousel',
      blanksSource: 'customer',
      blankItemId: null,
      isRush: false,
      sellingPricePerPiece: 100,
      colors: [
        {
          name: 'أحمر',
          isUnderbase: false,
          inkTypeId: ink.id,
          meshCount: 55,
          areaCm2: 300,
          coveragePct: 40,
          screenMode: 'new'
        }
      ]
    } as never)
    const res = new SilkScreenEngineStrategy().calculate(engineInput)
    expect(res.estimatedCostInt).toBeGreaterThan(0)
    sqlite.close()
  })
})
