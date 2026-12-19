import { expect, it } from 'vitest'
import { writeFileSync } from 'fs'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt, toQtyInt } from '@shared/money'
import { formatVariancePctInt } from '@shared/productionWorkflow'
import { createMaterialIssue, postMaterialIssue } from '@main/modules/production/materials'
import { createTimeTicket } from '@main/modules/production/timeTickets'
import { collectVarianceReportData, buildVarianceReportHtml } from '@main/modules/production/varianceReport'

/**
 * مولّد صور المعاينة: بيبني تقرير الـPDF من **بيانات حقيقية** في قاعدة بيانات مؤقتة،
 * مش من أرقام مكتوبة بالإيد (ده اللي خلّى فيكست غلط يوصل لصورة قبل كده).
 * بيتشغّل بس لما PREVIEW=1 عشان ما يزحمش CI.
 *
 *   PREVIEW=1 npx vitest run tests/preview-artifacts.test.ts
 */
const preview = process.env.PREVIEW === '1' ? it : it.skip

preview('يكتب /tmp/variance.html من بيانات حقيقية بعد التحقق من تماسكها', () => {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite
  const nowIso = new Date().toISOString()

  sqlite
    .prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
       VALUES ('allow_direct_issue_from_main', 'true', '', null, null, 0)`
    )
    .run()
  const mainLoc = (sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN'`).get() as { id: number }).id
  const item = Number(
    sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
         VALUES ('INK-PREVIEW', 'حبر بلاستيزول', 'كجم', 'ink', 0, ?, 0, ?, ?)`
      )
      .run(toQtyInt(200), toMoneyInt(300), nowIso).lastInsertRowid
  )
  sqlite
    .prepare(
      `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
       VALUES (?, ?, 'own', NULL, ?, ?)`
    )
    .run(item, mainLoc, toQtyInt(200), nowIso)

  const customerId = (sqlite.prepare(`SELECT id FROM customers ORDER BY id ASC LIMIT 1`).get() as { id: number }).id
  const adminId = (sqlite.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number }).id

  const orderId = Number(
    sqlite
      .prepare(
        `INSERT INTO production_orders
          (order_number, customer_id, department, status, start_date, due_date, qty,
           estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
         VALUES ('PO-2026-0101', ?, 'silk_screen', 'completed', '2026-12-10', '2026-12-14', 1200, ?, ?, ?, 0, 0, ?)`
      )
      .run(customerId, toMoneyInt(7200), toMoneyInt(6880), toMoneyInt(9600), nowIso).lastInsertRowid
  )
  const addLine = sqlite.prepare(
    `INSERT INTO order_cost_lines (production_order_id, category, description, estimated_int, actual_int)
     VALUES (?, ?, ?, ?, 0)`
  )
  addLine.run(orderId, 'ink', 'أحبار', toMoneyInt(3000))
  addLine.run(orderId, 'labor', 'عمالة', toMoneyInt(3200))
  addLine.run(orderId, 'overhead', 'مصاريف غير مباشرة', toMoneyInt(1000))

  // صرف مواد حقيقي: 9.5 كجم × 300 = 2,850 ج
  const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
    orderId,
    issueDate: '2026-12-11',
    notes: '',
    lines: [
      { itemId: item, qty: 5, ownerType: 'own', locationCode: 'MAIN', note: 'دفعة أولى' },
      { itemId: item, qty: 4.5, ownerType: 'own', locationCode: 'MAIN', note: 'دفعة تانية' }
    ]
  })
  postMaterialIssue(sqlite, adminId, 'admin', issue.id)

  // تذاكر وقت حقيقية: 8 ساعات × 60 ج = 480، و1,200 قطعة × 0.3 = 360
  createTimeTicket(sqlite, adminId, 'operator', {
    orderId,
    workerName: 'محمود',
    department: 'silk_screen',
    stage: 'سحب',
    workDate: '2026-12-11',
    minutes: 480,
    pieces: 0,
    hourlyCost: 60,
    pieceRate: 0
  })
  createTimeTicket(sqlite, adminId, 'operator', {
    orderId,
    workerName: 'سيد',
    department: 'silk_screen',
    stage: 'تشطيب',
    workDate: '2026-12-12',
    minutes: 0,
    pieces: 1200,
    hourlyCost: 0,
    pieceRate: 0.3
  })

  const data = collectVarianceReportData(sqlite, 'admin', orderId)

  // التحقق من تماسك البيانات نفسها قبل أي صورة: فرق = فعلي − مقدّر، ونسبة = فرق/مقدّر ×10000
  for (const line of data.variance.lines) {
    expect(line.varianceInt).toBe(line.actualInt - line.estimatedInt)
    if (line.estimatedInt > 0) {
      expect(line.variancePctInt).toBe(Math.round((line.varianceInt * 10000) / line.estimatedInt))
    }
  }
  const estimatedSum = data.variance.lines.reduce((sum, line) => sum + line.estimatedInt, 0)
  const actualSum = data.variance.lines.reduce((sum, line) => sum + line.actualInt, 0)
  expect(data.variance.estimatedInt).toBe(estimatedSum)
  expect(data.variance.actualInt).toBe(actualSum)
  for (const issueRow of data.issues) {
    expect(issueRow.totalActualInt).toBe(
      issueRow.lines.reduce((sum, line) => sum + (line.actualCostInt ?? 0), 0)
    )
  }

  // القيم المعروفة من البيانات اللي فوق
  const other = data.variance.lines.find((line) => line.category === 'other')!
  expect(data.material.issuedInt).toBe(toMoneyInt(2850))
  expect(data.time.actualLaborCostInt).toBe(toMoneyInt(840))
  expect(other.estimatedInt).toBe(toMoneyInt(1000))
  expect(other.actualInt).toBe(toMoneyInt(3190))
  expect(formatVariancePctInt(other.variancePctInt)).toBe('+219.0%')

  writeFileSync('/tmp/variance.html', buildVarianceReportHtml(data), 'utf8')
  sqlite.close()
})
