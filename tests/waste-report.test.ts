import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt, toQtyInt } from '@shared/money'
import { getWasteReport, wasteReportWindow } from '@main/modules/reports/waste'

/**
 * تقرير الهالك (بند 8): لازم يجمع الهالك من كل المصادر المسجّلة، ويحسب
 * التكلفة من أرقام مسجّلة بس، ويعرض اللي مش مسجّل «غير مسجل» مش صفر.
 */

const FROM = '2026-12-10'
const TO = '2026-12-19'
const NOW = '2026-12-20T08:00:00.000Z'

interface Fixture {
  sqlite: Database.Database
  silkOrderId: number
  sewOrderId: number
  dtfOrderId: number
  lcOrderId: number
  employeeA: number
  employeeB: number
  fabricItem: number
  printerId: number
  lcMachineId: number
}

function setup(): Fixture {
  const { sqlite } = openDatabase(':memory:')
  ensureSchemaAndIndexes(sqlite)
  seedDatabaseIfEmpty(sqlite)

  // بنفضّي حركات المصادر عشان أرقام الاختبار تبقى محسوبة بالظبط.
  for (const table of [
    'silk_stage_logs',
    'silk_quality_issues',
    'dtf_sheet_logs',
    'dtf_sheet_orders',
    'dtf_sheets',
    'sewing_cutting_logs',
    'sewing_operation_logs',
    'lc_shopfloor_logs',
    'lc_sheets',
    'stock_movements'
  ]) {
    sqlite.prepare(`DELETE FROM ${table}`).run()
  }

  const customerId = Number(
    sqlite
      .prepare(`INSERT INTO customers (code, name, created_at) VALUES ('WST-C1', 'عميل الهالك', ?)`)
      .run(NOW).lastInsertRowid
  )

  const employeeA = Number(
    sqlite
      .prepare(
        `INSERT INTO employees (code, full_name, department, pay_type, created_at)
         VALUES ('WST-E1', 'عامل أ', 'sewing', 'piecework', ?)`
      )
      .run(NOW).lastInsertRowid
  )
  const employeeB = Number(
    sqlite
      .prepare(
        `INSERT INTO employees (code, full_name, department, pay_type, created_at)
         VALUES ('WST-E2', 'عامل ب', 'sewing', 'piecework', ?)`
      )
      .run(NOW).lastInsertRowid
  )

  const fabricItem = Number(
    sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, avg_cost_int, created_at)
         VALUES ('WST-FAB', 'قماش قطن', 'متر', ?, ?)`
      )
      .run(toMoneyInt(60), NOW).lastInsertRowid
  )
  const inkItem = Number(
    sqlite
      .prepare(`INSERT INTO items (sku, name, unit, created_at) VALUES ('WST-INK', 'حبر بلاستزول', 'كجم', ?)`)
      .run(NOW).lastInsertRowid
  )

  const insertOrder = (number: string, department: string): number =>
    Number(
      sqlite
        .prepare(
          `INSERT INTO production_orders
            (order_number, customer_id, department, status, start_date, due_date, qty, created_at)
           VALUES (?, ?, ?, 'in_progress', ?, ?, 100, ?)`
        )
        .run(number, customerId, department, FROM, TO, NOW).lastInsertRowid
    )

  const silkOrderId = insertOrder('WST-PO-SILK', 'silk_screen')
  const sewOrderId = insertOrder('WST-PO-SEW', 'sewing_own')
  const dtfOrderId = insertOrder('WST-PO-DTF', 'dtf')
  const lcOrderId = insertOrder('WST-PO-LC', 'lc')

  // ── السلك سكرين: ورديتين وعاملين، وعيوب + تالف ملك الورشة + تالف العميل ──
  const silkLog = sqlite.prepare(
    `INSERT INTO silk_stage_logs
      (production_order_id, work_date, shift_name, employee_id, good_qty, defect_qty,
       spoiled_own_qty, spoiled_customer_qty, defect_reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  silkLog.run(silkOrderId, '2026-12-12', 'صباحي', employeeA, 60, 3, 2, 0, 'ترحيل حبر', NOW)
  silkLog.run(silkOrderId, '2026-12-13', 'مسائي', employeeB, 40, 1, 0, 2, '', NOW)
  // حركة في الفترة السابقة للمقارنة
  silkLog.run(silkOrderId, '2026-12-01', 'صباحي', employeeA, 50, 4, 0, 0, 'ترحيل حبر', NOW)

  const quality = sqlite.prepare(
    `INSERT INTO silk_quality_issues
      (production_order_id, kind, issue_date, reason, qty, cost_int, charged_to, created_at)
     VALUES (?, 'rework', ?, ?, ?, ?, ?, ?)`
  )
  quality.run(silkOrderId, '2026-12-14', 'طبعة ناقصة', 2, toMoneyInt(150), 'shop', NOW)
  quality.run(silkOrderId, '2026-12-14', 'شكوى عميل', 1, toMoneyInt(80), 'customer', NOW)

  // ── DTF: ماكينة مسجّلة، وردية مش مسجّلة ──────────────────────────────────
  const printerId = Number(
    sqlite
      .prepare(`INSERT INTO dtf_printers (code, name) VALUES ('WST-P1', 'Epson DTF 60')`)
      .run().lastInsertRowid
  )
  const sheetId = Number(
    sqlite
      .prepare(`INSERT INTO dtf_sheets (sheet_number, printer_id, created_at) VALUES ('WST-SH1', ?, ?)`)
      .run(printerId, NOW).lastInsertRowid
  )
  sqlite
    .prepare(
      `INSERT INTO dtf_sheet_orders (sheet_id, production_order_id) VALUES (?, ?)`
    )
    .run(sheetId, dtfOrderId)
  sqlite
    .prepare(
      `INSERT INTO dtf_sheet_logs
        (sheet_id, work_date, employee_id, meters_printed_int, meters_spoiled_int,
         pressed_good_qty, pressed_defect_qty, spoiled_own_garments, spoil_reason, created_at)
       VALUES (?, '2026-12-15', ?, ?, ?, 100, 2, 1, 'فيلم اتقطع', ?)`
    )
    .run(sheetId, employeeA, toQtyInt(20), toQtyInt(0.5), NOW)

  // ── القص: هوالك أطراف بمتوسط تكلفة الصنف ────────────────────────────────
  sqlite
    .prepare(
      `INSERT INTO sewing_cutting_logs
        (production_order_id, cut_date, item_id, meters_consumed_int, end_bits_waste_int,
         total_cut_qty, created_at)
       VALUES (?, '2026-12-11', ?, ?, ?, 200, ?)`
    )
    .run(sewOrderId, fabricItem, toQtyInt(100), toQtyInt(0.5), NOW)

  // ── الخياطة: عيوب + إعادة تشغيل + سبب من الجدول ─────────────────────────
  const reasonId = Number(
    sqlite
      .prepare(
        `INSERT INTO sewing_defect_reasons (code, name_ar, is_active) VALUES ('WST-R1', 'خياطة مفتوحة', 1)`
      )
      .run().lastInsertRowid
  )
  sqlite
    .prepare(
      `INSERT INTO sewing_operation_logs
        (production_order_id, work_date, stage, employee_id, qty_good, qty_defect, qty_rework,
         defect_reason_id, created_at)
       VALUES (?, '2026-12-12', 'sewing', ?, 90, 5, 2, ?, ?)`
    )
    .run(sewOrderId, employeeA, reasonId, NOW)

  // ── الليزر: ماكينة ومشغّل مسجّلين كنص ────────────────────────────────────
  const materialId = Number(
    sqlite
      .prepare(
        `INSERT INTO lc_materials (sku, name, category) VALUES ('WST-MAT1', 'أكريليك 3مم', 'acrylic')`
      )
      .run().lastInsertRowid
  )
  const lcMachineId = Number(
    sqlite
      .prepare(
        `INSERT INTO lc_machines (code, machine_type, name) VALUES ('WST-LC1', 'co2_laser', 'ليزر CO2')`
      )
      .run().lastInsertRowid
  )
  const lcSheetId = Number(
    sqlite
      .prepare(
        `INSERT INTO lc_sheets (sheet_number, machine_id, material_id, created_at)
         VALUES ('WST-LCS1', ?, ?, ?)`
      )
      .run(lcMachineId, materialId, NOW).lastInsertRowid
  )
  sqlite
    .prepare(
      `INSERT INTO lc_shopfloor_logs
        (sheet_id, production_order_id, machine_id, operator_name, started_at,
         good_pieces, defect_pieces, spoiled_pieces, spoil_reason, created_at)
       VALUES (?, ?, ?, 'مشغل الليزر', '2026-12-16 09:00', 40, 2, 1, 'حرق زيادة', ?)`
    )
    .run(lcSheetId, lcOrderId, lcMachineId, NOW)

  // ── المخزن: حركة هالك بتكلفة وحدة مسجّلة + حركة صرف عادية (مش هالك) ──────
  const movement = sqlite.prepare(
    `INSERT INTO stock_movements
      (item_id, movement_type, qty_int, unit_cost_int, reason, department, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  movement.run(inkItem, 'waste', toQtyInt(2.5), toMoneyInt(40), 'حبر جاف', 'silk_screen', '2026-12-17T10:00:00.000Z')
  movement.run(inkItem, 'issue_to_order', toQtyInt(5), toMoneyInt(100), '', 'silk_screen', '2026-12-17T11:00:00.000Z')

  return {
    sqlite,
    silkOrderId,
    sewOrderId,
    dtfOrderId,
    lcOrderId,
    employeeA,
    employeeB,
    fabricItem,
    printerId,
    lcMachineId
  }
}

describe('تقرير الهالك — فترة المقارنة', () => {
  it('الفترة السابقة بنفس عدد الأيام وبتنتهي قبل بداية الفترة', () => {
    const win = wasteReportWindow('2026-12-10', '2026-12-19')
    expect(win.prevTo).toBe('2026-12-09')
    expect(win.prevFrom).toBe('2026-11-30')
  })
})

describe('تقرير الهالك — الجمع من الحركات المسجّلة', () => {
  let f: Fixture
  beforeEach(() => {
    f = setup()
  })

  it('بيجمع عيوب وتالف السلك سكرين ويحسب النسبة من السليم + الهالك', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const silk = report.bySource.find((r) => r.label === 'سلك سكرين (سجل الإنتاج)')
    expect(silk).toBeDefined()
    expect(silk!.goodQty).toBe(100)
    expect(silk!.wasteQty).toBe(8)
    // 8 ÷ 108 = 7.4074% → مخزّنة ×100
    expect(silk!.wastePctInt).toBe(741)
  })

  it('تكلفة الهالك من حركة المخزن = الكمية × تكلفة الوحدة المسجّلة', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const warehouse = report.bySource.find((r) => r.label === 'المخزن (حركات الهالك)')
    expect(warehouse).toBeDefined()
    // 2.5 × 40 = 100 ج.م — وحركة الصرف مش هالك فمش داخلة
    expect(warehouse!.wasteQty).toBe(2.5)
    expect(warehouse!.costInt).toBe(toMoneyInt(100))
  })

  it('هوالك أطراف القماش بتتقيّم بمتوسط تكلفة الصنف', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const cutting = report.bySource.find((r) => r.label === 'القص (هوالك أطراف القماش)')
    expect(cutting).toBeDefined()
    // 0.5 متر × 60 ج.م = 30 ج.م
    expect(cutting!.wasteQty).toBe(0.5)
    expect(cutting!.costInt).toBe(toMoneyInt(30))
  })

  it('المصادر اللي مش بتسجّل تكلفة بتظهر «غير مسجل» مش صفر', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const sewing = report.bySource.find((r) => r.label === 'الخياطة')
    expect(sewing).toBeDefined()
    expect(sewing!.wasteQty).toBe(5)
    expect(sewing!.costInt).toBeNull()
    expect(sewing!.unknownCostQty).toBe(5)
    expect(report.summary.costMissingSources).toContain('الخياطة')
  })

  it('الشكوى المحمّلة على العميل بتتسجّل كمية بس مش تكلفة على الورشة', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const quality = report.bySource.find((r) => r.label === 'السلك سكرين (شكاوى وإعادة تشغيل)')
    expect(quality).toBeDefined()
    expect(quality!.wasteQty).toBe(3)
    expect(quality!.costInt).toBe(toMoneyInt(150))
  })

  it('الماكينة والوردية بيتعرضوا بالاسم، واللي مش مسجّل بيتعرض «غير مسجل»', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const machineLabels = report.byMachine.map((r) => r.label)
    expect(machineLabels).toContain('Epson DTF 60')
    expect(machineLabels).toContain('ليزر CO2')
    expect(machineLabels).toContain('غير مسجل')

    const shiftLabels = report.byShift.map((r) => r.label)
    expect(shiftLabels).toContain('صباحي')
    expect(shiftLabels).toContain('مسائي')
    expect(shiftLabels).toContain('غير مسجل')
  })

  it('كل ماكينة ليها كمية الهالك بتاعتها لوحدها', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const lc = report.byMachine.find((r) => r.label === 'ليزر CO2')
    expect(lc).toBeDefined()
    expect(lc!.wasteQty).toBe(3) // 2 معيب + 1 تالف
    const dtfPieces = report.byMachine.find((r) => r.label === 'Epson DTF 60' && r.unit === 'piece')
    expect(dtfPieces).toBeDefined()
    expect(dtfPieces!.wasteQty).toBe(3) // 2 معيب + 1 تالف
  })

  it('العامل والصنف وسبب العيب بيتجمّعوا من كل المصادر', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    expect(report.byWorker.map((r) => r.label)).toContain('عامل أ')
    expect(report.byWorker.map((r) => r.label)).toContain('عامل ب')
    expect(report.byWorker.map((r) => r.label)).toContain('مشغل الليزر')
    expect(report.byItem.map((r) => r.label)).toContain('قماش قطن')
    expect(report.byReason.map((r) => r.label)).toContain('ترحيل حبر')
    expect(report.byReason.map((r) => r.label)).toContain('خياطة مفتوحة')
    expect(report.byReason.map((r) => r.label)).toContain('حرق زيادة')
  })

  it('المقارنة بالفترة السابقة بتطلع على نفس البُعد', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const silk = report.bySource.find((r) => r.label === 'سلك سكرين (سجل الإنتاج)')
    expect(silk!.prevWasteQty).toBe(4)
    // من 4 لـ 8 = +100%
    expect(silk!.wasteDeltaPctInt).toBe(10000)
  })

  it('الفلترة بالقسم بتحصر التقرير في قسم واحد', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO, department: 'dtf' })
    expect(Array.from(new Set(report.bySource.map((r) => r.label)))).toEqual(['طباعة DTF'])
    expect(report.summary.rowsCount).toBe(2) // أمتار + قطع
  })

  it('فترة من غير أي حركة: كل المصادر «غير مسجل» والتكلفة null مش صفر', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: '2025-01-01', to: '2025-01-10' })
    expect(report.summary.rowsCount).toBe(0)
    expect(report.summary.totalCostInt).toBeNull()
    expect(report.summary.missingSources.length).toBe(report.coverage.length)
    expect(report.coverage.every((c) => c.status === 'missing')).toBe(true)
    expect(report.bySource).toHaveLength(0)
  })

  it('جدول التغطية بيقول بالظبط إيه الناقص في كل مصدر', () => {
    const report = getWasteReport(f.sqlite, 'admin', { from: FROM, to: TO })
    const dtf = report.coverage.find((c) => c.source === 'dtf')
    expect(dtf).toBeDefined()
    expect(dtf!.machineRecorded).toBe(true)
    expect(dtf!.shiftRecorded).toBe(false)
    expect(dtf!.missingFields).toContain('الوردية')
    expect(dtf!.status).toBe('partial')

    const silk = report.coverage.find((c) => c.source === 'silk_screen')
    expect(silk!.shiftRecorded).toBe(true)
    expect(silk!.missingFields).toContain('الماكينة')
    expect(silk!.missingFields).toContain('تكلفة الهالك')
  })

  it('صلاحية مش من حقها التكلفة: الأرقام بتتحجب ومفيش تسريب', () => {
    const report = getWasteReport(f.sqlite, 'operator', { from: FROM, to: TO })
    expect(report.redactedCostFields).toBe(true)
    expect(report.summary.totalCostInt).toBeNull()
    expect(report.bySource.every((r) => r.costInt === null)).toBe(true)
    expect(report.summary.units.every((u) => u.costInt === null)).toBe(true)
    // الكميات لسه ظاهرة — الحجب على الفلوس بس
    expect(report.bySource.find((r) => r.label === 'الخياطة')!.wasteQty).toBe(5)
  })
})
