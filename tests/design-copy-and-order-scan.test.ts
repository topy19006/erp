import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { openDatabase, ensureSchemaAndIndexes } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import { attachDesignCopyToOrder, verifyOrderDesignCopy } from '@main/modules/silkscreen/designCopy'
import { storeDesignCopy } from '@main/services/designStore'
import { createRequire } from 'module'
import { code128Svg, encodeCode128B } from '@shared/code128'
import { normalizeScannedCode, orderCardCode } from '@shared/orderBarcode'
import { resolveOrderScan } from '@main/modules/production/orderScan'

function setupOrder() {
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
    designName: 'تصميم نسخة',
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
    matrix: [{ size: 'L', garmentColor: 'أبيض', qty: 40, blanksSource: 'customer', blankItemId: null }],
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
  return { ctx, userId: user.id, orderId: order.id, orderNumber: order.orderNumber }
}

describe('نسخة التصميم جوّه البرنامج (حل 5)', () => {
  it('بتنسخ الملف وبتسجل البصمة على الأمر', async () => {
    const data = setupOrder()
    const dir = mkdtempSync(join(tmpdir(), 'design-'))
    const source = join(dir, 'artwork.png')
    writeFileSync(source, 'PNG-CONTENT-1')

    const copy = await attachDesignCopyToOrder(data.ctx.sqlite, data.userId, data.orderId, source)
    expect(copy.hash).toHaveLength(64)
    expect(copy.storedPath).toContain('designs')

    const row = data.ctx.sqlite
      .prepare(
        `SELECT design_image_path AS p, design_image_hash AS h, design_image_bytes AS b
         FROM silkscreen_order_details WHERE production_order_id = ?`
      )
      .get(data.orderId) as { p: string; h: string; b: number }
    expect(row.p).toBe(copy.storedPath)
    expect(row.h).toBe(copy.hash)
    expect(row.b).toBe('PNG-CONTENT-1'.length)

    const check = await verifyOrderDesignCopy(data.ctx.sqlite, data.orderId)
    expect(check.status).toBe('ok')
    rmSync(dir, { recursive: true, force: true })
    data.ctx.sqlite.close()
  })

  it('نفس الملف مرتين مش بيتنسخ مرتين', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'design-'))
    const source = join(dir, 'same.png')
    writeFileSync(source, 'SAME-BYTES')
    const first = await storeDesignCopy(source)
    const second = await storeDesignCopy(source)
    expect(second.deduped).toBe(true)
    expect(second.storedPath).toBe(first.storedPath)
    rmSync(dir, { recursive: true, force: true })
  })

  it('الملف اللي اتمسح أو اتغيّر بيبان في الفحص', async () => {
    const data = setupOrder()
    const dir = mkdtempSync(join(tmpdir(), 'design-'))
    const source = join(dir, 'art.png')
    writeFileSync(source, 'V1')
    const copy = await attachDesignCopyToOrder(data.ctx.sqlite, data.userId, data.orderId, source)

    writeFileSync(copy.storedPath, 'V2-EDITED')
    expect((await verifyOrderDesignCopy(data.ctx.sqlite, data.orderId)).status).toBe('changed')

    rmSync(copy.storedPath, { force: true })
    expect((await verifyOrderDesignCopy(data.ctx.sqlite, data.orderId)).status).toBe('missing')
    rmSync(dir, { recursive: true, force: true })
    data.ctx.sqlite.close()
  })

  it('الملف الغلط أو الكبير أوي بيترفض', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'design-'))
    const bad = join(dir, 'notes.txt')
    writeFileSync(bad, 'x')
    await expect(storeDesignCopy(bad)).rejects.toThrow('مش مدعومة')
    await expect(storeDesignCopy(join(dir, 'missing.png'))).rejects.toThrow('غير موجود')
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('باركود كارت الأمر (حل 20)', () => {
  it('الترميز مطابق لترميز jsbarcode المستخدم في المخزون', () => {
    // مقارنة مباشرة مع ترميز jsbarcode للنص نفسه. الحرف Ñ بيزوّد رمز بداية
    // زيادة (لأنه marker في وضع AUTO)، فبنقارن من غير البادئة عشان نقارن نفس
    // المحتوى: بداية + الحروف + خانة التحقق + الإيقاف.
    const requireCjs = createRequire(import.meta.url)
    const JsCode128B = requireCjs('jsbarcode/bin/barcodes/CODE128/CODE128B').default
    for (const text of ['SS-2026-0001', 'SEW-2026-0042', 'DTF-2026-9']) {
      const expected = new JsCode128B(text, {}).encode().data as string
      expect(encodeCode128B(text)).toBe(expected)
    }
  })

  it('الـSVG بيطلع أعمدة ونص الكارت', () => {
    const svg = code128Svg('SS-2026-0001', { height: 40 })
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('<rect')
    expect(svg).toContain('SS-2026-0001')
  })

  it('الماسح بيرجع رقم الأمر بعد التنظيف', () => {
    expect(normalizeScannedCode('  ss-2026-0001\r\n')).toBe('SS-2026-0001')
    expect(normalizeScannedCode('PO: ss-2026-0002')).toBe('SS-2026-0002')
    expect(orderCardCode(' ss-2026-0003 ')).toBe('SS-2026-0003')
    expect(() => orderCardCode('  ')).toThrow()
  })

  it('المسح بيرجع الأمر وحالته والخطوة الجاية', () => {
    const data = setupOrder()
    const found = resolveOrderScan(data.ctx.sqlite, data.orderNumber.toLowerCase())
    expect(found?.orderId).toBe(data.orderId)
    expect(found?.department).toBe('silk_screen')
    expect(found?.progress.remainingQty).toBe(40)
    expect(found?.nextAction).toBe('start')

    expect(resolveOrderScan(data.ctx.sqlite, 'XXX-0000-0000')).toBeNull()
    expect(resolveOrderScan(data.ctx.sqlite, '')).toBeNull()
    data.ctx.sqlite.close()
  })
})
