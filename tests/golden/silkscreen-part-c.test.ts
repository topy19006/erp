import { mkdtempSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { createSilkOrderV2, transitionSilkOrderStatus } from '@main/modules/silkscreen/orders'
import { buildTechnicianPrintSheetData } from '@main/modules/silkscreen/printSheet'
import { renderTechnicianPrintSheetHtml } from '@main/services/silkPrintExport'

function setupPartCDb() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  const nowIso = new Date().toISOString()

  ctx.sqlite
    .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
    .run()
  ctx.sqlite
    .prepare(
      `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
       VALUES ('admin_ssc', 'hash', 'Admin', 'admin', 0, ?)`
    )
    .run(nowIso)
  ctx.sqlite
    .prepare(
      `INSERT INTO customers (code, name, phone, balance_int, created_at)
       VALUES ('C-SSC', 'شركة النيل للملابس', '01000000010', 0, ?)`
    )
    .run(nowIso)

  return { ctx, userId: 1 }
}

describe('Silk Screen Part C — Technician Print Sheet (A4 Arabic PDF)', () => {
  it('enforces whitelisted DTO (zero cost/price fields), underbase-first colors, matrix totals, per-size placement, multi-position page count, and Arabic sample output', async () => {
    const { ctx, userId } = setupPartCDb()

    const order = createSilkOrderV2(ctx.sqlite, userId, 'admin', {
      sourceType: 'external',
      customerId: 1,
      productName: 'تيشيرت قطن دائري',
      designName: 'شعار الصقر الذهبي',
      positionsText: 'صدر + ظهر',
      pressType: 'automatic',
      fabricType: 'cotton',
      priority: 'critical',
      startDate: '2026-12-01',
      dueDate: '2026-12-08',
      designImagePath: 'C:/designs/falcon.png',
      designVersion: 'v2',
      customerApproved: true,
      curingTempC: 165,
      curingTimeSec: 95,
      squeegeeNotes: 'ضغط قوي - زاوية 70',
      isRush: true,
      sellingPricePerPiece: 45,
      approveImmediately: true,
      matrix: [
        { size: 'M', garmentColor: 'أسود', garmentHex: '#111827', rollBoxRef: 'BOX-1', qty: 120, blanksSource: 'customer' },
        { size: 'XL', garmentColor: 'أسود', garmentHex: '#111827', rollBoxRef: 'BOX-2', qty: 80, blanksSource: 'customer' }
      ],
      positions: [
        {
          positionType: 'front',
          widthCm: 28,
          heightCm: 32,
          offsetFromCollarCm: 8,
          offsetFromCenterCm: 0,
          referencePoint: 'collar',
          perSizeOverridesJson: JSON.stringify({ XL: { widthCm: 32, heightCm: 36, offsetFromCollarCm: 9 } }),
          rotationDeg: 0,
          notes: 'توسيط دقيق'
        },
        {
          positionType: 'back',
          widthCm: 34,
          heightCm: 40,
          offsetFromCollarCm: 10,
          offsetFromCenterCm: 0,
          referencePoint: 'collar',
          rotationDeg: 0,
          notes: 'طباعة كبيرة'
        }
      ],
      colors: [
        {
          colorName: 'ذهبي لامع',
          hexCode: '#d97706',
          pantoneCode: '871 C',
          isUnderbase: false,
          inkTypeId: 1,
          meshCount: 55,
          areaCm2: 350,
          coveragePct: 45,
          screenMode: 'new',
          flashAfter: false,
          notes: 'وجه واحد'
        },
        {
          colorName: 'أرضية بيضاء',
          hexCode: '#ffffff',
          pantoneCode: 'White',
          isUnderbase: true,
          inkTypeId: 1,
          meshCount: 43,
          areaCm2: 350,
          coveragePct: 80,
          screenMode: 'new',
          flashAfter: true,
          notes: 'تجفيف فلاش 5 ثواني'
        }
      ]
    })

    const sheet = await buildTechnicianPrintSheetData(ctx.sqlite, order.id)
    const keys = Object.keys(sheet)
    expect(keys).not.toContain('sellingPriceInt')
    expect(keys).not.toContain('estimatedCostInt')
    expect(keys).not.toContain('actualCostInt')
    expect(keys).not.toContain('profitInt')
    expect(keys).not.toContain('profitMarginPctInt')

    expect(sheet.colors[0]!.isUnderbase).toBe(true)
    expect(sheet.colors[0]!.colorName).toBe('أرضية بيضاء')
    expect(sheet.matrix.reduce((acc, m) => acc + m.qty, 0)).toBe(sheet.goodQty)
    expect(sheet.positions.length).toBe(2)
    expect(sheet.missingWarnings.length).toBe(0)
    expect(sheet.code128Svg).toContain('<svg')

    const html = renderTechnicianPrintSheetHtml(sheet)
    // 2 positions -> 2 pages + repeating headers
    expect(html.match(/class="page /g)?.length).toBe(2)
    expect(html.match(/class="hdr"/g)?.length).toBe(2)
    // Per-size override printed
    expect(html).toContain('32×36 سم')
    // Spoilage text
    expect(html).toContain(`طباعة <strong>${sheet.grossQty}</strong> لتسليم <strong>${sheet.goodQty}</strong> سليمة`)
    // No price/cost words leaked
    expect(html).not.toContain('45.00')

    // Write Arabic connected-letters sample HTML for visual check (in a temp dir, not the repo)
    const outDir = mkdtempSync(join(tmpdir(), 'allam-silk-sample-'))
    const samplePath = join(outDir, 'silkscreen-tech-sheet-sample.html')
    writeFileSync(samplePath, html, 'utf8')
    expect(statSync(samplePath).size).toBeGreaterThan(2000)

    // Customer name hidden when setting = false
    ctx.sqlite
      .prepare(`UPDATE app_settings SET value = 'false' WHERE key = 'silk_print_show_customer_name'`)
      .run()
    const hiddenCust = await buildTechnicianPrintSheetData(ctx.sqlite, order.id)
    expect(hiddenCust.customerName).toBe('عميل سري')
  })

  it('produces missing-field warnings and blocks in_progress transition when require_print_sheet_fields is true', async () => {
    const { ctx, userId } = setupPartCDb()

    const incomplete = createSilkOrderV2(ctx.sqlite, userId, 'admin', {
      sourceType: 'external',
      customerId: 1,
      productName: 'تيشيرت',
      designName: 'تصميم بدون صورة',
      positionsText: 'صدر',
      pressType: 'manual_carousel',
      fabricType: 'cotton',
      priority: 'normal',
      startDate: '2026-12-01',
      dueDate: '2026-12-05',
      designImagePath: '',
      designVersion: 'v1',
      customerApproved: false,
      isRush: false,
      sellingPricePerPiece: 25,
      approveImmediately: true,
      matrix: [{ size: 'M', garmentColor: 'أبيض', qty: 50, blanksSource: 'customer' }],
      colors: [
        {
          colorName: 'أزرق',
          isUnderbase: false,
          inkTypeId: 1,
          meshCount: 55,
          areaCm2: 250,
          coveragePct: 40,
          screenMode: 'new'
        }
      ]
    })

    const sheet = await buildTechnicianPrintSheetData(ctx.sqlite, incomplete.id)
    expect(sheet.missingWarnings).toContain('صورة التصميم غير مرفقة')
    expect(sheet.missingWarnings).toContain('أبعاد موضع السقوط غير مسجلة')

    const html = renderTechnicianPrintSheetHtml(sheet)
    expect(html).toContain('missing-box')

    // Transition to in_progress blocked by silk_require_print_sheet_fields = 'true'
    expect(() =>
      transitionSilkOrderStatus(ctx.sqlite, userId, 'admin', {
        orderId: incomplete.id,
        nextStatus: 'in_progress'
      })
    ).toThrow(/صورة التصميم/)
  })
})
