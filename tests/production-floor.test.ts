import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt, toQtyInt } from '@shared/money'
import {
  FLOOR_APPROVAL_REQUIRED_MESSAGE,
  canonicalFloorStatus,
  formatVariancePctInt,
  summarizeVariance
} from '@shared/productionWorkflow'
import {
  getOrderFloorDetail,
  getProductionBoard,
  recordOrderApproval,
  revokeOrderApproval,
  transitionFloorStatus
} from '@main/modules/production/workflow'
import {
  createMaterialIssue,
  getMaterialSummary,
  postMaterialIssue,
  cancelMaterialIssue
} from '@main/modules/production/materials'
import { createTimeTicket, getTimeSummary } from '@main/modules/production/timeTickets'
import { closeOrder, computeOrderVariance } from '@main/modules/production/variance'
import { buildVarianceReportHtml, buildVarianceWorkbookRows, collectVarianceReportData, escapeHtml, exportOrderVarianceXlsx, type VarianceReportData } from '@main/modules/production/varianceReport'

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  const sqlite = ctx.sqlite
  const nowIso = new Date().toISOString()

  // الصرف المباشر من المخزن الرئيسي مسموح في الاختبار (الإعداد بيتحكم فيه في التشغيل)
  sqlite
    .prepare(
      `INSERT OR REPLACE INTO app_settings (key, value, unit, min, max, is_example)
       VALUES ('allow_direct_issue_from_main', 'true', '', null, null, 0)`
    )
    .run()

  const mainLocId = (
    sqlite.prepare(`SELECT id FROM stock_locations WHERE code = 'MAIN'`).get() as { id: number }
  ).id

  const itemInfo = sqlite
    .prepare(
      `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
       VALUES ('INK-FLOOR-1', 'حبر بلاستيزول تجريبي', 'كجم', 'ink', 0, ?, 0, ?, ?)`
    )
    .run(toQtyInt(100), toMoneyInt(300), nowIso)
  const itemId = Number(itemInfo.lastInsertRowid)
  sqlite
    .prepare(
      `INSERT INTO stock_balances (item_id, location_id, owner_type, owner_customer_id, qty_int, updated_at)
       VALUES (?, ?, 'own', NULL, ?, ?)`
    )
    .run(itemId, mainLocId, toQtyInt(100), nowIso)

  const customerId = (
    sqlite.prepare(`SELECT id FROM customers ORDER BY id ASC LIMIT 1`).get() as { id: number }
  ).id
  const adminId = (sqlite.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: number }).id

  return { sqlite, itemId, customerId, adminId }
}

function createOrder(
  sqlite: ReturnType<typeof setup>['sqlite'],
  params: {
    customerId: number
    status?: string
    dueDate?: string
    qty?: number
    department?: string
  }
): number {
  const nowIso = new Date().toISOString()
  const info = sqlite
    .prepare(
      `INSERT INTO production_orders
        (order_number, customer_id, department, status, start_date, due_date, qty,
         estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
       VALUES (?, ?, ?, ?, '2026-12-19', ?, ?, ?, 0, ?, 0, 0, ?)`
    )
    .run(
      `PO-TEST-${Math.random().toString(36).slice(2, 8)}`,
      params.customerId,
      params.department ?? 'silk_screen',
      params.status ?? 'draft',
      params.dueDate ?? '2026-12-25',
      params.qty ?? 100,
      toMoneyInt(1000),
      toMoneyInt(2000),
      nowIso
    )
  return Number(info.lastInsertRowid)
}

function addCostLines(
  sqlite: ReturnType<typeof setup>['sqlite'],
  orderId: number,
  lines: Array<[string, number]>
): void {
  const stmt = sqlite.prepare(
    `INSERT INTO order_cost_lines (production_order_id, category, description, estimated_int, actual_int)
     VALUES (?, ?, ?, ?, 0)`
  )
  for (const [category, amount] of lines) {
    stmt.run(orderId, category, category, toMoneyInt(amount))
  }
}

function approveOrder(
  sqlite: ReturnType<typeof setup>['sqlite'],
  userId: number,
  orderId: number
): void {
  recordOrderApproval(sqlite, userId, 'manager', {
    orderId,
    approvalType: 'customer',
    approverName: 'أحمد — مسؤول العميل',
    note: '',
    approveOrder: true
  })
}

describe('الحل 19 — أمر تشغيل بحالات وسير عمل', () => {
  it('١) المسار الكامل: مسودة ← معتمد ← على الماكينة ← تشطيب ← مسلَّم، وكل خطوة بتتسجل بمين عملها', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId })
    approveOrder(sqlite, adminId, orderId)
    transitionFloorStatus(sqlite, adminId, 'manager', orderId, 'on_machine', 'بدأ الطباعة')
    transitionFloorStatus(sqlite, adminId, 'operator', orderId, 'finishing', '')
    const finalDetail = transitionFloorStatus(sqlite, adminId, 'manager', orderId, 'delivered', '')

    expect(finalDetail.order.status).toBe('delivered')
    const steps = finalDetail.events.map((e) => e.toStatus)
    expect(steps).toEqual(['approved', 'on_machine', 'finishing', 'delivered'])
    expect(finalDetail.events[1]!.actorRole).toBe('manager')
    expect(finalDetail.events[1]!.note).toBe('بدأ الطباعة')
    expect(finalDetail.events.every((e) => e.createdAt.length > 0)).toBe(true)
    sqlite.close()
  })

  it('٢) انتقال ممنوع بيترفض (مسودة ← تشطيب) والأمر بيفضل زي ما هو', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId })
    expect(() => transitionFloorStatus(sqlite, adminId, 'admin', orderId, 'finishing')).toThrow(
      'انتقال غير مسموح'
    )
    const status = (
      sqlite.prepare(`SELECT status FROM production_orders WHERE id = ?`).get(orderId) as { status: string }
    ).status
    expect(status).toBe('draft')
    sqlite.close()
  })

  it('٣) الأدوار: المشغّل مش بيعتمد أمر، وأمين المخزن مش بيحرّك حالة', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId })
    expect(() =>
      recordOrderApproval(sqlite, adminId, 'operator', {
        orderId,
        approvalType: 'manager',
        approverName: 'مشرف',
        note: '',
        approveOrder: true
      })
    ).toThrow('مش مسموح')
    expect(() => transitionFloorStatus(sqlite, adminId, 'storekeeper', orderId, 'approved')).toThrow(
      'مش مسموح'
    )
    sqlite.close()
  })

  it('٤) الأوامر القديمة (in_progress / completed) بتتعرض على المسار الجديد من غير ما تتغير في القاعدة', () => {
    const { sqlite, customerId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'in_progress' })
    const detail = getOrderFloorDetail(sqlite, 'admin', orderId)
    expect(detail.order.status).toBe('on_machine')
    expect(detail.order.rawStatus).toBe('in_progress')
    expect(canonicalFloorStatus('completed')).toBe('finishing')
    expect(canonicalFloorStatus('new')).toBe('draft')
    sqlite.close()
  })
})

describe('الحل 21 — بوابة موافقة قبل الطباعة', () => {
  it('١) مفيش بدء تشغيل على الماكينة قبل موافقة مسجّلة', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    expect(() => transitionFloorStatus(sqlite, adminId, 'manager', orderId, 'on_machine')).toThrow(
      FLOOR_APPROVAL_REQUIRED_MESSAGE
    )
    sqlite.close()
  })

  it('٢) الموافقة بتتسجل باسم المعتمد وتاريخه، وبعدها التشغيل بيفتح', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    const detail = recordOrderApproval(sqlite, adminId, 'manager', {
      orderId,
      approvalType: 'customer',
      approverName: 'شركة النيل — م. سامي',
      note: 'العميل وافق على التصميم',
      approveOrder: false
    })
    expect(detail.hasActiveApproval).toBe(true)
    expect(detail.approvals[0]!.approverName).toBe('شركة النيل — م. سامي')
    expect(detail.approvals[0]!.approvedAt).toBeTruthy()
    expect(detail.approvals[0]!.active).toBe(true)

    const started = transitionFloorStatus(sqlite, adminId, 'manager', orderId, 'on_machine')
    expect(started.order.status).toBe('on_machine')
    sqlite.close()
  })

  it('٣) إلغاء الموافقة بيقفل بوابة التشغيل تاني', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    const detail = recordOrderApproval(sqlite, adminId, 'manager', {
      orderId,
      approvalType: 'manager',
      approverName: 'مدير المصنع',
      note: '',
      approveOrder: false
    })
    revokeOrderApproval(sqlite, adminId, 'admin', detail.approvals[0]!.id, 'العميل غيّر التصميم')
    expect(() => transitionFloorStatus(sqlite, adminId, 'manager', orderId, 'on_machine')).toThrow(
      FLOOR_APPROVAL_REQUIRED_MESSAGE
    )
    sqlite.close()
  })
})

describe('الحل 22 — صرف المواد للأمر', () => {
  it('١) ترحيل الإذن بيخصم من المخزون ويثبت التكلفة الفعلية من متوسط تكلفة الصنف', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 10, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    expect(issue.status).toBe('draft')
    expect(issue.issueNumber).toMatch(/^MI-\d{4}-\d{4}$/)

    const posted = postMaterialIssue(sqlite, adminId, 'admin', issue.id)
    expect(posted.status).toBe('posted')
    // 10 كجم × 300 ج = 3000 ج
    expect(posted.totalActualInt).toBe(toMoneyInt(3000))

    const balance = (
      sqlite
        .prepare(
          `SELECT COALESCE(SUM(qty_int), 0) AS q FROM stock_balances WHERE item_id = ? AND owner_type = 'own'`
        )
        .get(itemId) as { q: number }
    ).q
    expect(balance).toBe(toQtyInt(90))
    sqlite.close()
  })

  it('٢) الإذن المُرحّل مش بيتلغي، والمعلّق بيتلغي عادي', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    const draftIssue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 2, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    expect(cancelMaterialIssue(sqlite, adminId, 'storekeeper', draftIssue.id).status).toBe('cancelled')

    const postedIssue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 2, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    postMaterialIssue(sqlite, adminId, 'admin', postedIssue.id)
    expect(() => cancelMaterialIssue(sqlite, adminId, 'storekeeper', postedIssue.id)).toThrow(
      'مش ينفع يتلغى'
    )
    sqlite.close()
  })

  it('٣) الفعلي المصروف بيتقارن بالمقدّر من نسخة التكلفة، والأمر بيتعلّم «مستني مواد» لو الصرف ناقص', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    // المقدّر للمواد 10,000 ج من نسخة التكلفة
    sqlite
      .prepare(
        `INSERT INTO cost_snapshots (ref_type, ref_id, department, qty, material_cost_int, total_cost_int, created_at)
         VALUES ('order', ?, 'silk_screen', 100, ?, ?, ?)`
      )
      .run(orderId, toMoneyInt(10000), toMoneyInt(12000), new Date().toISOString())

    const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 10, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    postMaterialIssue(sqlite, adminId, 'storekeeper', issue.id)

    const summary = getMaterialSummary(sqlite, 'admin', orderId)
    expect(summary.estimatedInt).toBe(toMoneyInt(10000))
    expect(summary.issuedInt).toBe(toMoneyInt(3000))
    expect(summary.issuedPctInt).toBe(3000)
    expect(summary.ready).toBe(false)

    const board = getProductionBoard(sqlite, '2026-12-19')
    const row = board.waitingMaterials.find((r) => r.id === orderId)
    expect(row?.waitingReason).toBe('shortfall')
    sqlite.close()
  })
})

describe('الحل 23 — تذاكر وقت العمالة', () => {
  it('١) التذكرة بتحسب تكلفة العمالة بالساعة وبالقطعة، والملخص بيجمع الفعلي', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'in_progress' })

    createTimeTicket(sqlite, adminId, 'operator', {
      orderId,
      workerName: 'محمود',
      department: 'silk_screen',
      stage: 'سحب',
      workDate: '2026-12-19',
      minutes: 90,
      pieces: 0,
      hourlyCost: 60,
      pieceRate: 0
    })
    createTimeTicket(sqlite, adminId, 'operator', {
      orderId,
      workerName: 'سيد',
      department: 'silk_screen',
      stage: 'تشطيب',
      workDate: '2026-12-19',
      minutes: 0,
      pieces: 200,
      hourlyCost: 0,
      pieceRate: 1.5
    })

    const summary = getTimeSummary(sqlite, 'admin', orderId)
    expect(summary.actualMinutes).toBe(90)
    // 90 دقيقة × 60 ج/ساعة = 90 ج، و 200 قطعة × 1.5 = 300 ج
    expect(summary.actualLaborCostInt).toBe(toMoneyInt(390))
    sqlite.close()
  })

  it('٢) تذكرة من غير وقت ولا كمية بتترفض', () => {
    const { sqlite, customerId, adminId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'in_progress' })
    expect(() =>
      createTimeTicket(sqlite, adminId, 'operator', {
        orderId,
        workerName: 'محمود',
        department: 'silk_screen',
        stage: '',
        workDate: '2026-12-19',
        minutes: 0,
        pieces: 0,
        hourlyCost: 0,
        pieceRate: 0
      })
    ).toThrow('وقت أو كمية')
    sqlite.close()
  })

  it('٣) الزمن المقدّر بيتقرأ من عمليات وصفة المنتج (زمن القطعة × الكمية + زمن الأمر)', () => {
    const { sqlite, customerId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'in_progress', qty: 100 })
    const nowIso = new Date().toISOString()
    const recipeInfo = sqlite
      .prepare(
        `INSERT INTO cost_recipes (department, name_ar, name_en, labor_minutes_per_piece_x1000, labor_rate_per_hour_int,
           waste_pct_x100, overhead_per_piece_int, overhead_per_order_int, margin_pct_x100, note, created_at, updated_at)
         VALUES ('silk_screen', 'وصفة اختبار', 'test', 0, 0, 0, 0, 0, 0, '', ?, ?)`
      )
      .run(nowIso, nowIso)
    const recipeId = Number(recipeInfo.lastInsertRowid)
    sqlite
      .prepare(
        `INSERT INTO recipe_operations (recipe_id, seq, name, minutes_per_piece_x1000, minutes_per_order_x1000)
         VALUES (?, 1, 'سحب', 500, 30000)`
      )
      .run(recipeId)
    sqlite
      .prepare(
        `INSERT INTO cost_snapshots (ref_type, ref_id, department, recipe_id, qty, material_cost_int, total_cost_int, created_at)
         VALUES ('order', ?, 'silk_screen', ?, 100, 0, 0, ?)`
      )
      .run(orderId, recipeId, nowIso)

    // 100 قطعة × 0.5 دقيقة + 30 دقيقة تحضير = 80 دقيقة
    expect(getTimeSummary(sqlite, 'admin', orderId).estimatedMinutes).toBe(80)
    sqlite.close()
  })
})

describe('الحل 24 — التكلفة الفعلية مقابل المقدّرة', () => {
  it('١) الفرق والنسبة بيتحسبوا لكل بند (مواد/عمالة/غيرها)', () => {
    const summary = summarizeVariance([
      { category: 'materials', estimatedInt: 10000, actualInt: 12000 },
      { category: 'labor', estimatedInt: 5000, actualInt: 4000 },
      { category: 'other', estimatedInt: 2000, actualInt: 2000 }
    ])
    expect(summary.estimatedInt).toBe(17000)
    expect(summary.actualInt).toBe(18000)
    expect(summary.varianceInt).toBe(1000)
    expect(summary.lines[0]!.variancePctInt).toBe(2000)
    expect(summary.lines[1]!.variancePctInt).toBe(-2000)
    expect(summary.overBudget).toBe(true)
  })

  it('٢) مقارنة الأمر بتجمع صرف المواد وتذاكر الوقت على بنود دفتر الأمر', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'completed' })
    addCostLines(sqlite, orderId, [
      ['ink', 1000],
      ['labor', 500],
      ['overhead', 200]
    ])

    const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 4, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    postMaterialIssue(sqlite, adminId, 'admin', issue.id) // 4 × 300 = 1200

    createTimeTicket(sqlite, adminId, 'operator', {
      orderId,
      workerName: 'محمود',
      department: 'silk_screen',
      stage: 'سحب',
      workDate: '2026-12-19',
      minutes: 120,
      pieces: 0,
      hourlyCost: 50,
      pieceRate: 0
    }) // 100 ج

    const variance = computeOrderVariance(sqlite, 'admin', orderId)
    expect(variance.estimatedInt).toBe(toMoneyInt(1700))
    expect(variance.actualInt).toBe(toMoneyInt(1300))
    expect(variance.varianceInt).toBe(toMoneyInt(-400))
    const materialsLine = variance.lines.find((l) => l.category === 'materials')!
    expect(materialsLine.varianceInt).toBe(toMoneyInt(200))
    const laborLine = variance.lines.find((l) => l.category === 'labor')!
    expect(laborLine.varianceInt).toBe(toMoneyInt(-400))
    sqlite.close()
  })

  it('٣) الإغلاق بيثبّت الفعلي والفرق ويقفل الأمر، ومش بيقبل قبل التشطيب', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'confirmed' })
    addCostLines(sqlite, orderId, [['ink', 1000]])

    expect(() => closeOrder(sqlite, adminId, 'manager', orderId, '')).toThrow('بعد التشطيب أو التسليم')

    sqlite.prepare(`UPDATE production_orders SET status = 'completed' WHERE id = ?`).run(orderId)
    const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 2, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    postMaterialIssue(sqlite, adminId, 'admin', issue.id) // 600 ج

    const closed = closeOrder(sqlite, adminId, 'manager', orderId, 'إغلاق بعد المراجعة')
    expect(closed.closedAt).toBeTruthy()
    expect(closed.actualInt).toBe(toMoneyInt(600))
    expect(closed.varianceInt).toBe(toMoneyInt(-400))

    const stored = sqlite
      .prepare(
        `SELECT actual_cost_int AS actualInt, variance_int AS varianceInt, closed_at AS closedAt
         FROM production_orders WHERE id = ?`
      )
      .get(orderId) as { actualInt: number; varianceInt: number; closedAt: string | null }
    expect(stored.actualInt).toBe(toMoneyInt(600))
    expect(stored.varianceInt).toBe(toMoneyInt(-400))
    expect(stored.closedAt).toBeTruthy()

    expect(() => closeOrder(sqlite, adminId, 'manager', orderId, '')).toThrow('مقفول بالفعل')
    sqlite.close()
  })
})

describe('الحل 20 — لوحة الإنتاج والتأخير', () => {
  it('١) بتفرز المتأخر واللي على الماكينة واللي مستني مواد', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const lateOrder = createOrder(sqlite, { customerId, status: 'in_progress', dueDate: '2026-12-10' })
    const machineOrder = createOrder(sqlite, { customerId, status: 'in_progress', dueDate: '2026-12-30' })
    const waitingOrder = createOrder(sqlite, { customerId, status: 'confirmed', dueDate: '2026-12-30' })
    sqlite
      .prepare(
        `INSERT INTO cost_snapshots (ref_type, ref_id, department, qty, material_cost_int, total_cost_int, created_at)
         VALUES ('order', ?, 'silk_screen', 100, ?, ?, ?)`
      )
      .run(waitingOrder, toMoneyInt(5000), toMoneyInt(6000), new Date().toISOString())
    void adminId
    void itemId

    const board = getProductionBoard(sqlite, '2026-12-19')
    expect(board.overdue.map((r) => r.id)).toContain(lateOrder)
    expect(board.overdue.find((r) => r.id === lateOrder)?.daysLate).toBe(9)
    expect(board.onMachine.map((r) => r.id)).toEqual(expect.arrayContaining([lateOrder, machineOrder]))
    expect(board.waitingMaterials.map((r) => r.id)).toContain(waitingOrder)
    expect(board.waitingMaterials.find((r) => r.id === waitingOrder)?.waitingReason).toBe('no_issue')
    expect(board.counts.overdue).toBe(1)
    sqlite.close()
  })
})


/** الشعار base64 ممكن يحتوي حرفياً على "NaN" جوه السلسلة، فبنشيل الـdata URLs قبل الفحص. */
function withoutDataUrls(html: string): string {
  return html.replace(/src="data:[^"]*"/g, 'src=""')
}

describe('تقرير PDF — الفعلي مقابل المقدّر', () => {
  function fixture(overBudget: boolean): VarianceReportData {
    return {
      order: {
        orderNumber: 'PO-2026-0101',
        customerName: 'شركة النيل <للملابس>',
        departmentLabel: 'silk_screen',
        status: 'completed',
        qty: 1200,
        startDate: '2026-12-10',
        dueDate: '2026-12-14'
      },
      variance: {
        orderId: 101,
        orderNumber: 'PO-2026-0101',
        status: 'finishing',
        rawStatus: 'completed',
        estimatedInt: toMoneyInt(7200),
        actualInt: toMoneyInt(overBudget ? 8000 : 6880),
        varianceInt: toMoneyInt(overBudget ? 800 : -320),
        variancePctInt: overBudget ? 1111 : -444,
        overBudget,
        lines: [
          {
            category: 'materials',
            estimatedInt: toMoneyInt(3000),
            actualInt: toMoneyInt(2850),
            varianceInt: toMoneyInt(-150),
            variancePctInt: -500,
            over: false
          },
          {
            category: 'labor',
            estimatedInt: toMoneyInt(3200),
            actualInt: toMoneyInt(840),
            varianceInt: toMoneyInt(-2360),
            variancePctInt: -7375,
            over: false
          },
          {
            category: 'other',
            estimatedInt: toMoneyInt(1000),
            actualInt: toMoneyInt(overBudget ? 4310 : 3190),
            varianceInt: toMoneyInt(overBudget ? 3310 : 2190),
            variancePctInt: overBudget ? 3310 : 2190,
            over: true
          }
        ],
        closedAt: '2026-12-19T10:00:00.000Z',
        materialIssueCount: 1,
        ticketCount: 2
      },
      material: { estimatedInt: toMoneyInt(3000), issuedInt: toMoneyInt(2850), issuedPctInt: 9500 },
      time: {
        estimatedMinutes: 960,
        actualMinutes: 480,
        actualVsEstimatedPctInt: 5000,
        actualLaborCostInt: toMoneyInt(840)
      },
      issues: [
        {
          id: 1,
          issueNumber: 'MI-2026-0001',
          issueDate: '2026-12-11',
          status: 'posted',
          notes: '',
          postedAt: '2026-12-11T08:05:00.000Z',
          totalEstimatedInt: toMoneyInt(3000),
          totalActualInt: toMoneyInt(2850),
          lines: []
        }
      ],
      tickets: [
        { workerName: 'محمود', stage: 'سحب', workDate: '2026-12-11', minutes: 480, pieces: 0, laborCostInt: toMoneyInt(480) }
      ],
      branding: {
        companyName: 'مطبعة علام',
        companyPhone: '01012379950',
        companyAddress: 'بلبيس - الشرقية',
        logoDataUrl: '',
        footerNote: 'تقرير داخلي'
      },
      generatedAt: '2026-12-19T21:00:00.000Z'
    }
  }

  it('١) التقرير بيطلع عربي RTL وفيه كل أرقام المقارنة', () => {
    const html = buildVarianceReportHtml(fixture(false))
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('PO-2026-0101')
    expect(html).toContain('7,200.00')
    expect(html).toContain('6,880.00')
    expect(html).toContain('-320.00')
    expect(html).toContain('-4.4%')
    expect(html).toContain('MI-2026-0001')
    expect(html).toContain('محمود')
    expect(html).toContain('مفيش تجاوز')
  })

  it('٢) أسماء العملاء بتتهرّب من HTML، ومفيش NaN ولا undefined في التقرير', () => {
    const html = buildVarianceReportHtml(fixture(true))
    expect(html).toContain('&lt;للملابس&gt;')
    expect(html).not.toContain('<للملابس>')
    expect(withoutDataUrls(html)).not.toContain('NaN')
    expect(html).not.toContain('undefined')
    expect(html).toContain('تجاوز التكلفة المقدّرة')
    expect(escapeHtml('a & b')).toBe('a &amp; b')
  })
})


describe('تقرير PDF — تماسك عدد البنود مع التكلفة (باج محتمل)', () => {
  it('٤) عدد بنود الإذن في التقرير = سطور الصرف الحقيقية، وتكلفته = مجموع سطوره', () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'completed' })

    const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [
        { itemId, qty: 4, ownerType: 'own', locationCode: 'MAIN', note: '' },
        { itemId, qty: 2, ownerType: 'own', locationCode: 'MAIN', note: '' }
      ]
    })
    postMaterialIssue(sqlite, adminId, 'admin', issue.id) // 6 × 300 = 1800

    const data = collectVarianceReportData(sqlite, 'admin', orderId)
    expect(data.issues).toHaveLength(1)
    const postedIssue = data.issues[0]!
    expect(postedIssue.lines).toHaveLength(2)
    expect(postedIssue.totalActualInt).toBe(toMoneyInt(1800))
    expect(postedIssue.totalActualInt).toBe(
      postedIssue.lines.reduce((sum, line) => sum + (line.actualCostInt ?? 0), 0)
    )

    // الثابت اللي التقرير بيعتمد عليه: مفيش إذن بتكلفة موجبة وبنود صفر
    for (const issueRow of data.issues) {
      if ((issueRow.totalActualInt ?? 0) > 0) {
        expect(issueRow.lines.length).toBeGreaterThan(0)
      }
    }

    const html = buildVarianceReportHtml(data)
    expect(html).toContain('MI-')
    expect(html).toContain('1,800.00')
    expect(withoutDataUrls(html)).not.toContain('NaN')
  })
})


describe('تصدير Excel — جدول الفعلي مقابل المقدّر', () => {
  it('٥) الصفوف فيها بيانات الأمر والبنود والإجمالي بأرقام مش نصوص منسّقة', () => {
    const data: VarianceReportData = {
      order: {
        orderNumber: 'PO-2026-0202',
        customerName: 'مصنع الدلتا',
        departmentLabel: 'dtf',
        status: 'completed',
        qty: 500,
        startDate: '2026-12-01',
        dueDate: '2026-12-08'
      },
      variance: {
        orderId: 202,
        orderNumber: 'PO-2026-0202',
        status: 'finishing',
        rawStatus: 'completed',
        estimatedInt: toMoneyInt(1000),
        actualInt: toMoneyInt(1200),
        varianceInt: toMoneyInt(200),
        variancePctInt: 2000,
        overBudget: true,
        lines: [
          {
            category: 'materials',
            estimatedInt: toMoneyInt(600),
            actualInt: toMoneyInt(700),
            varianceInt: toMoneyInt(100),
            variancePctInt: 1667,
            over: true
          }
        ],
        closedAt: null,
        materialIssueCount: 1,
        ticketCount: 0
      },
      material: { estimatedInt: toMoneyInt(600), issuedInt: toMoneyInt(700), issuedPctInt: 11667 },
      time: { estimatedMinutes: 120, actualMinutes: 90, actualVsEstimatedPctInt: 7500, actualLaborCostInt: toMoneyInt(300) },
      issues: [
        {
          id: 5,
          issueNumber: 'MI-2026-0005',
          issueDate: '2026-12-02',
          status: 'posted',
          notes: '',
          postedAt: null,
          totalEstimatedInt: toMoneyInt(600),
          totalActualInt: toMoneyInt(700),
          lines: []
        }
      ],
      tickets: [],
      branding: { companyName: 'مطبعة علام', companyPhone: '', companyAddress: '', logoDataUrl: '', footerNote: '' },
      generatedAt: '2026-12-19T21:00:00.000Z'
    }

    const rows = buildVarianceWorkbookRows(data)
    const flat = rows.map((row) => row.join('|'))
    expect(flat).toContain('أمر التشغيل|PO-2026-0202')
    expect(flat).toContain('العميل|مصنع الدلتا')
    expect(flat).toContain('القسم|طباعة DTF')

    const headerIndex = rows.findIndex((row) => row[0] === 'البند')
    expect(headerIndex).toBeGreaterThan(0)
    expect(rows[headerIndex]).toEqual(['البند', 'المقدّر (ج.م)', 'الفعلي (ج.م)', 'الفرق (ج.م)', 'النسبة %'])
    expect(rows[headerIndex + 1]).toEqual(['مواد', 600, 700, 100, 16.67])
    expect(rows[headerIndex + 2]).toEqual(['الإجمالي', 1000, 1200, 200, 20])

    // الأرقام بتطلع أرقام مش نصوص، ومفيش NaN
    const numericCells = rows.flat().filter((cell) => typeof cell === 'number')
    expect(numericCells.length).toBeGreaterThan(5)
    expect(rows.flat().join('|')).not.toContain('NaN')

    const issueRow = rows.find((row) => row[0] === 'MI-2026-0005')
    expect(issueRow).toEqual(['MI-2026-0005', '2026-12-02', 'مُرحّل', 0, 700])
  })
})


describe('تصدير Excel — الملف نفسه', () => {
  it('٦) بيكتب ملف xlsx حقيقي بورقة RTL وصفوف مطابقة للبيانات', async () => {
    const { sqlite, customerId, adminId, itemId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'completed' })
    addCostLines(sqlite, orderId, [['ink', 400]])
    const issue = createMaterialIssue(sqlite, adminId, 'storekeeper', {
      orderId,
      issueDate: '2026-12-19',
      notes: '',
      lines: [{ itemId, qty: 1, ownerType: 'own', locationCode: 'MAIN', note: '' }]
    })
    postMaterialIssue(sqlite, adminId, 'admin', issue.id) // 1 × 300 = 300

    const { tmpdir } = await import('os')
    const { join } = await import('path')
    const filePath = join(tmpdir(), `variance-${Date.now()}.xlsx`)
    await exportOrderVarianceXlsx(sqlite, 'admin', orderId, filePath)

    const ExcelJS = (await import('exceljs')).default
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(filePath)
    const sheet = workbook.getWorksheet('الفعلي مقابل المقدّر')
    expect(sheet).toBeTruthy()
    expect(sheet!.views[0]?.rightToLeft).toBe(true)
    const values: string[] = []
    sheet!.eachRow((row) => {
      const cells = row.values as unknown[]
      values.push(
        cells
          .slice(1)
          .map((cell) => String(cell ?? ''))
          .join('|')
      )
    })
    expect(values.some((line) => line.includes('أمر التشغيل'))).toBe(true)
    expect(values.some((line) => line.startsWith('مواد|'))).toBe(true)
    expect(values.some((line) => line.includes('الإجمالي'))).toBe(true)
    const { unlinkSync } = await import('fs')
    unlinkSync(filePath)
    sqlite.close()
  })
})


describe('نسبة الفرق — نفس الرقم في الشاشة والتقرير وExcel', () => {
  it('٧) صيغة العرض واحدة: الإشارة على الموجب والنسبة من المخزّن ×10000', () => {
    expect(formatVariancePctInt(21900)).toBe('+219.0%')
    expect(formatVariancePctInt(2190)).toBe('+21.9%')
    expect(formatVariancePctInt(-444)).toBe('-4.4%')
    expect(formatVariancePctInt(0)).toBe('0.0%')
    expect(formatVariancePctInt(10000)).toBe('+100.0%')
  })

  it('٨) أمر حقيقي: ١٠٠٠ مقدّر مقابل ٣١٩٠ فعلي = +٢١٩٪ في الحساب والتقرير وExcel', () => {
    const { sqlite, customerId } = setup()
    const orderId = createOrder(sqlite, { customerId, status: 'completed' })
    addCostLines(sqlite, orderId, [['overhead', 1000]])
    // مفيش صرف مواد ولا تذاكر: الفعلي كله مسجّل على الأمر (3,190 ج)
    sqlite
      .prepare(`UPDATE production_orders SET actual_cost_int = ? WHERE id = ?`)
      .run(toMoneyInt(3190), orderId)

    const variance = computeOrderVariance(sqlite, 'admin', orderId)
    const otherLine = variance.lines.find((line) => line.category === 'other')!
    expect(otherLine.estimatedInt).toBe(toMoneyInt(1000))
    expect(otherLine.actualInt).toBe(toMoneyInt(3190))
    expect(otherLine.varianceInt).toBe(toMoneyInt(2190))
    // المخزّن ×10000: 219% = 21900
    expect(otherLine.variancePctInt).toBe(21900)
    // نفس الدالة اللي الشاشة بتستخدمها
    expect(formatVariancePctInt(otherLine.variancePctInt)).toBe('+219.0%')

    // ونفس الرقم في تقرير PDF
    const html = buildVarianceReportHtml(collectVarianceReportData(sqlite, 'admin', orderId))
    expect(html).toContain('+219.0%')
    expect(html).not.toContain('+21.9%')

    // وفي صفوف Excel (رقم مش نص): 219
    const rows = buildVarianceWorkbookRows(collectVarianceReportData(sqlite, 'admin', orderId))
    const otherRow = rows.find((row) => row[0] === 'بنود أخرى')!
    expect(otherRow[4]).toBe(219)
    sqlite.close()
  })
})
