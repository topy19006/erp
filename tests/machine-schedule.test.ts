import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import {
  addWorkingMinutes,
  buildMachineSchedule,
  defaultScheduleConfig,
  stageMinutes,
  stagesOfDepartment
} from '@shared/machineSchedule'
import { getMachineSchedule, saveSchedulePlan } from '@main/modules/scheduling/gantt'

/**
 * جدولة الآلات: تقدير وترتيب بس.
 * الاختبارات بتثبت تلات حاجات: المدد بتيجي من الكمية والمعدل، الأوامر على نفس
 * الماكينة مابيتداخلوش، والترتيب اليدوي بيتحفظ — وتواريخ التسليم مابتتغيّرش.
 */

function setup() {
  const ctx = openDatabase(':memory:')
  ensureSchemaAndIndexes(ctx.sqlite)
  seedDatabaseIfEmpty(ctx.sqlite)
  return ctx
}

function insertOrder(
  sqlite: ReturnType<typeof setup>['sqlite'],
  input: { orderNumber: string; department: string; qty: number; dueDate: string; status?: string }
): number {
  const info = sqlite
    .prepare(
      `INSERT INTO production_orders
       (order_number, customer_id, department, status, start_date, due_date, qty, created_at)
       VALUES (?, 1, ?, ?, '2026-12-20', ?, ?, ?)`
    )
    .run(
      input.orderNumber,
      input.department,
      input.status ?? 'in_progress',
      input.dueDate,
      input.qty,
      '2026-12-20T08:00:00.000Z'
    )
  return Number(info.lastInsertRowid)
}

describe('حساب مدة المرحلة', () => {
  it('المدة = تحضير ثابت + الكمية ÷ المعدل', () => {
    const cfg = defaultScheduleConfig()
    const print = stagesOfDepartment('silk_screen').find((stage) => stage.key === 'print')!
    // ٣٠٠ قطعة ÷ ١٥٠/ساعة = ١٢٠ دقيقة + ٢٠ تحضير
    expect(stageMinutes(print, 300, cfg)).toBe(140)
    // المستخدم عدّل المعدل: ١٠٠/ساعة ⇒ ١٨٠ + ٢٠
    expect(stageMinutes(print, 300, { ...cfg, piecesPerHour: { print: 100 } })).toBe(200)
    // مرحلة تجهيز من غير معدل: تحضير بس
    const prep = stagesOfDepartment('silk_screen').find((stage) => stage.key === 'screen_prep')!
    expect(stageMinutes(prep, 5000, cfg)).toBe(prep.defaultSetupMinutes)
  })

  it('دقائق الشغل بتتخطى بره يوم العمل', () => {
    const cfg = { ...defaultScheduleConfig(), workdayStartHour: 9, workdayMinutes: 480 }
    const start = new Date(2026, 11, 20, 16, 0, 0)
    const end = addWorkingMinutes(start, 120, cfg)
    // من ٤ لـ ٥ = ٦٠ دقيقة، والباقي بكرة الصبح ٩:٠٠ + ٦٠
    expect(end.getDate()).toBe(21)
    expect(end.getHours()).toBe(10)
    expect(end.getMinutes()).toBe(0)
  })
})

describe('خط الجدولة', () => {
  it('أمرين على نفس الماكينة: ترتيب تسلسلي من غير تداخل، والمتأخر بيتعلّم', () => {
    const cfg = defaultScheduleConfig()
    const result = buildMachineSchedule({
      orders: [
        {
          id: 1,
          orderNumber: 'PO-1',
          customerName: 'عميل أول',
          department: 'silk_screen',
          qty: 300,
          startDate: '2026-12-20',
          dueDate: '2026-12-21',
          status: 'in_progress',
          priority: 'normal'
        },
        {
          id: 2,
          orderNumber: 'PO-2',
          customerName: 'عميل تاني',
          department: 'silk_screen',
          qty: 1500,
          startDate: '2026-12-20',
          dueDate: '2026-12-22',
          status: 'in_progress',
          priority: 'normal'
        }
      ],
      lanes: [{ key: 'work_center:1', label: 'ساقية ١', department: 'silk_screen' }],
      overrides: [],
      config: cfg,
      now: '2026-12-20T09:00:00'
    })

    const lane = result.lanes[0]!
    expect(lane.bars.length).toBeGreaterThan(2)
    // مفيش تداخل على الماكينة
    for (let i = 1; i < lane.bars.length; i += 1) {
      expect(Date.parse(lane.bars[i]!.startIso)).toBeGreaterThanOrEqual(
        Date.parse(lane.bars[i - 1]!.endIso)
      )
    }
    // الأمر الكبير مش هيلحق التسليم ⇒ تنبيه تأخير
    expect(
      result.alerts.some((alert) => alert.kind === 'late' && alert.orderNumber === 'PO-2')
    ).toBe(true)
    // كل أمر بيمر على مراحل قسمه بالترتيب
    const po1Stages = lane.bars.filter((bar) => bar.orderNumber === 'PO-1').map((bar) => bar.stage)
    expect(po1Stages).toEqual(stagesOfDepartment('silk_screen').map((stage) => stage.key))
  })

  it('الترتيب اليدوي بيفضّل أمر على التاني على نفس الماكينة', () => {
    const cfg = defaultScheduleConfig()
    const orders = [
      {
        id: 1,
        orderNumber: 'PO-1',
        customerName: 'أ',
        department: 'dtf',
        qty: 100,
        startDate: '2026-12-20',
        dueDate: '2026-12-20',
        status: 'in_progress',
        priority: 'normal'
      },
      {
        id: 2,
        orderNumber: 'PO-2',
        customerName: 'ب',
        department: 'dtf',
        qty: 100,
        startDate: '2026-12-20',
        dueDate: '2026-12-25',
        status: 'in_progress',
        priority: 'normal'
      }
    ]
    const lanes = [{ key: 'work_center:9', label: 'طابعة DTF', department: 'dtf' as const }]
    const first = buildMachineSchedule({
      orders,
      lanes,
      overrides: [],
      config: cfg,
      now: '2026-12-20T09:00:00'
    })
    expect(first.lanes[0]!.bars[0]!.orderNumber).toBe('PO-1')

    const reordered = buildMachineSchedule({
      orders,
      lanes,
      overrides: [
        { productionOrderId: 1, stage: 'dtf_print', laneKey: 'work_center:9', seq: 1 },
        { productionOrderId: 2, stage: 'dtf_print', laneKey: 'work_center:9', seq: 0 }
      ],
      config: cfg,
      now: '2026-12-20T09:00:00'
    })
    expect(reordered.lanes[0]!.bars[0]!.orderNumber).toBe('PO-2')
  })
})

describe('الجدولة على قاعدة البيانات', () => {
  it('بتحسب من أوامر التشغيل المفتوحة، والترتيب بيتحفظ من غير لمس تواريخ التسليم', () => {
    const { sqlite } = setup()
    const workCenter = sqlite
      .prepare(
        `INSERT INTO work_centers (code, name, department, created_at)
         VALUES ('WC-SILK-1', 'ساقية ١', 'silk_screen', '2026-12-20T00:00:00.000Z')`
      )
      .run()
    const laneKey = `work_center:${Number(workCenter.lastInsertRowid)}`

    // البذرة بتعمل أوامر تشغيل مفتوحة كمان، فالمتوقع = الموجود قبل الإضافة + ٢
    const seededOpen = (
      sqlite
        .prepare(`SELECT COUNT(*) AS c FROM production_orders WHERE status NOT IN ('delivered', 'cancelled')`)
        .get() as { c: number }
    ).c
    const first = insertOrder(sqlite, {
      orderNumber: 'PO-100',
      department: 'silk_screen',
      qty: 200,
      dueDate: '2026-12-22'
    })
    const second = insertOrder(sqlite, {
      orderNumber: 'PO-101',
      department: 'silk_screen',
      qty: 400,
      dueDate: '2026-12-23'
    })

    const schedule = getMachineSchedule(sqlite, { now: '2026-12-20T09:00:00' })
    const lane = schedule.lanes.find((item) => item.key === laneKey)
    expect(lane).toBeDefined()
    expect(schedule.orderCount).toBe(seededOpen + 2) // الموجود من البذرة + الأمرين الجداد
    expect(lane!.bars.length).toBeGreaterThan(0)

    const dueBefore = sqlite
      .prepare(`SELECT id, due_date AS dueDate FROM production_orders ORDER BY id`)
      .all() as Array<{ id: number; dueDate: string }>

    const saved = saveSchedulePlan(sqlite, 1, [
      { productionOrderId: second, stage: 'screen_prep', laneKey, seq: 0 },
      { productionOrderId: first, stage: 'screen_prep', laneKey, seq: 1 }
    ])
    expect(saved.saved).toBe(2)

    const after = getMachineSchedule(sqlite, { now: '2026-12-20T09:00:00' })
    const prepOrder = after.lanes
      .find((item) => item.key === laneKey)!
      .bars.filter((bar) => bar.stage === 'screen_prep')
      .map((bar) => bar.orderNumber)
      // أوامر البذرة بتقع على نفس الماكينة كمان؛ بنقارن ترتيب أمرينا بس
      .filter((orderNumber) => orderNumber === 'PO-100' || orderNumber === 'PO-101')
    expect(prepOrder).toEqual(['PO-101', 'PO-100'])

    const dueAfter = sqlite
      .prepare(`SELECT id, due_date AS dueDate FROM production_orders ORDER BY id`)
      .all() as Array<{ id: number; dueDate: string }>
    expect(dueAfter).toEqual(dueBefore)
  })

  it('قسم من غير ماكينة مسجّلة بيظهر كخط باسم القسم', () => {
    const { sqlite } = setup()
    insertOrder(sqlite, {
      orderNumber: 'PO-200',
      department: 'sewing_own',
      qty: 50,
      dueDate: '2026-12-28'
    })
    const schedule = getMachineSchedule(sqlite, { now: '2026-12-20T09:00:00' })
    const sewingLane = schedule.lanes.find((lane) => lane.department === 'sewing')
    expect(sewingLane?.key).toBe('dept:sewing')
    expect(sewingLane?.bars.length).toBeGreaterThan(0)
  })
})
