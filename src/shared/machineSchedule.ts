/**
 * جدولة الآلات: خط زمني تقديري لأوامر التشغيل على ماكينات وأقسام الورشة.
 *
 * الحساب هنا **تقدير للتخطيط بس**: مدة كل مرحلة بتطلع من كمية الأمر ومعدل
 * تقديري للقطعة في الساعة (المستخدم بيعدّله)، ومفيش أي وعد ميعاد للعميل.
 * الشاشة بتعرض وتخطّط؛ تواريخ التسليم في أوامر التشغيل ما بتتغيّرش من هنا خالص.
 *
 * الترتيب: مراحل القسم بتتنفذ ورا بعضها لنفس الأمر، وكل مرحلة بتستنى الماكينة
 * تخلص اللي قبلها. المستخدم يقدر يسحب الأمر ويغيّر ترتيبه على الماكينة،
 * والترتيب اليدوي بيتحفظ ويُعاد الحساب عليه.
 */

export const SCHEDULE_DEPARTMENTS = ['silk_screen', 'dtf', 'lc', 'sewing'] as const
export type ScheduleDepartment = (typeof SCHEDULE_DEPARTMENTS)[number]

/** أقسام أوامر التشغيل في البرنامج ومقابلها في الجدولة. */
export function scheduleDepartmentOf(orderDepartment: string): ScheduleDepartment {
  switch (orderDepartment) {
    case 'silk_screen':
      return 'silk_screen'
    case 'dtf':
      return 'dtf'
    case 'lc':
      return 'lc'
    case 'sewing_own':
    case 'sewing_cmt':
    case 'sewing':
      return 'sewing'
    default:
      return 'silk_screen'
  }
}

export interface ScheduleStageDef {
  key: string
  labelAr: string
  department: ScheduleDepartment
  /** قطع في الساعة (تقديري، قابل للتعديل من الشاشة). */
  defaultPiecesPerHour: number
  /** دقائق تحضير ثابتة لكل أمر على المرحلة. */
  defaultSetupMinutes: number
}

/**
 * مراحل كل قسم. الأرقام مبدئية لتشغيل يدوي في ورشة صغيرة،
 * وأول ما المستخدم يعدّلها من الشاشة بتتحفظ في الإعدادات وتغلب الافتراضي.
 */
export const SCHEDULE_STAGES: readonly ScheduleStageDef[] = [
  {
    key: 'screen_prep',
    labelAr: 'تجهيز الشبلونات والفيلم',
    department: 'silk_screen',
    defaultPiecesPerHour: 0,
    defaultSetupMinutes: 90
  },
  {
    key: 'print',
    labelAr: 'الطباعة',
    department: 'silk_screen',
    defaultPiecesPerHour: 150,
    defaultSetupMinutes: 20
  },
  {
    key: 'cure',
    labelAr: 'التجفيف والكبس',
    department: 'silk_screen',
    defaultPiecesPerHour: 300,
    defaultSetupMinutes: 10
  },
  {
    key: 'finish',
    labelAr: 'التشطيب والفرز',
    department: 'silk_screen',
    defaultPiecesPerHour: 200,
    defaultSetupMinutes: 10
  },
  {
    key: 'dtf_print',
    labelAr: 'طباعة الفيلم',
    department: 'dtf',
    defaultPiecesPerHour: 45,
    defaultSetupMinutes: 15
  },
  {
    key: 'dtf_powder',
    labelAr: 'البودرة والتسوية',
    department: 'dtf',
    defaultPiecesPerHour: 120,
    defaultSetupMinutes: 10
  },
  {
    key: 'dtf_press',
    labelAr: 'الكبس الحراري',
    department: 'dtf',
    defaultPiecesPerHour: 60,
    defaultSetupMinutes: 10
  },
  {
    key: 'lc_cut',
    labelAr: 'القص',
    department: 'lc',
    defaultPiecesPerHour: 90,
    defaultSetupMinutes: 15
  },
  {
    key: 'lc_finish',
    labelAr: 'تشطيب القص',
    department: 'lc',
    defaultPiecesPerHour: 120,
    defaultSetupMinutes: 10
  },
  {
    key: 'sew_cut',
    labelAr: 'القص',
    department: 'sewing',
    defaultPiecesPerHour: 200,
    defaultSetupMinutes: 15
  },
  {
    key: 'sew_sew',
    labelAr: 'الخياطة',
    department: 'sewing',
    defaultPiecesPerHour: 12,
    defaultSetupMinutes: 20
  },
  {
    key: 'sew_finish',
    labelAr: 'الكي والتشطيب',
    department: 'sewing',
    defaultPiecesPerHour: 40,
    defaultSetupMinutes: 10
  },
  {
    key: 'sew_pack',
    labelAr: 'التغليف',
    department: 'sewing',
    defaultPiecesPerHour: 100,
    defaultSetupMinutes: 10
  }
] as const

export function stagesOfDepartment(department: ScheduleDepartment): ScheduleStageDef[] {
  return SCHEDULE_STAGES.filter((stage) => stage.department === department)
}

export function stageDefinition(key: string): ScheduleStageDef | null {
  return SCHEDULE_STAGES.find((stage) => stage.key === key) ?? null
}

/** إعدادات الجدولة الافتراضية: يوم عمل من ٩ صباحًا، ٨ ساعات، وتنبيه طابور بعد ٤ ساعات انتظار. */
export const SCHEDULE_DEFAULTS = {
  workdayStartHour: 9,
  workdayMinutes: 480,
  queueAlertMinutes: 240,
  horizonDays: 21
} as const

export interface ScheduleConfig {
  workdayStartHour: number
  workdayMinutes: number
  queueAlertMinutes: number
  /** معدلات القطع/الساعة لكل مرحلة (بتغلب الافتراضي). */
  piecesPerHour: Record<string, number>
  /** دقائق التحضير لكل مرحلة (بتغلب الافتراضي). */
  setupMinutes: Record<string, number>
}

export function defaultScheduleConfig(): ScheduleConfig {
  return {
    workdayStartHour: SCHEDULE_DEFAULTS.workdayStartHour,
    workdayMinutes: SCHEDULE_DEFAULTS.workdayMinutes,
    queueAlertMinutes: SCHEDULE_DEFAULTS.queueAlertMinutes,
    piecesPerHour: {},
    setupMinutes: {}
  }
}

export interface ScheduleOrderInput {
  id: number
  orderNumber: string
  customerName: string
  department: string
  qty: number
  startDate: string
  dueDate: string
  status: string
  priority: string
}

export interface ScheduleLane {
  key: string
  label: string
  department: ScheduleDepartment
}

export interface ScheduleOverride {
  productionOrderId: number
  stage: string
  laneKey: string
  seq: number
}

export interface ScheduleStageBar {
  orderId: number
  orderNumber: string
  customerName: string
  department: ScheduleDepartment
  stage: string
  stageLabel: string
  laneKey: string
  seq: number
  startIso: string
  endIso: string
  minutes: number
  /** خلص بعد تاريخ التسليم. */
  late: boolean
  /** دقائق انتظار في طابور الماكينة قبل ما تبدأ. */
  queueMinutes: number
  status: string
}

export interface ScheduleLaneResult extends ScheduleLane {
  bars: ScheduleStageBar[]
  /** إجمالي دقائق الشغل المحجوزة على الماكينة. */
  busyMinutes: number
  /** آخر لحظة شغل على الماكينة (ISO) أو null لو فاضية. */
  lastEndIso: string | null
}

export type ScheduleAlertKind = 'late' | 'queue' | 'overlap'

export interface ScheduleAlert {
  kind: ScheduleAlertKind
  orderId: number | null
  orderNumber: string
  laneKey: string
  message: string
}

export interface MachineScheduleResult {
  lanes: ScheduleLaneResult[]
  alerts: ScheduleAlert[]
  rangeStartIso: string
  rangeEndIso: string
  /** إجمالي الأوامر اللي دخلت الجدولة. */
  orderCount: number
}

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

function dayStart(date: Date, cfg: ScheduleConfig): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    cfg.workdayStartHour,
    0,
    0,
    0
  )
}

function dayEnd(date: Date, cfg: ScheduleConfig): Date {
  return new Date(dayStart(date, cfg).getTime() + cfg.workdayMinutes * MINUTE_MS)
}

/** أقرب لحظة شغل صالحة: لو بعد آخر اليوم تروح لبكرة، ولو قبل البداية تبدأ بداية اليوم. */
export function alignToWorkday(when: Date, cfg: ScheduleConfig): Date {
  const day = startOfDay(when)
  if (when < dayStart(day, cfg)) return dayStart(day, cfg)
  if (when >= dayEnd(day, cfg)) return dayStart(new Date(day.getTime() + DAY_MS), cfg)
  return when
}

/** بيستهلك دقائق شغل من لحظة البداية ويرجّع لحظة النهاية (بيتخطى بره ساعات العمل). */
export function addWorkingMinutes(from: Date, minutes: number, cfg: ScheduleConfig): Date {
  let cursor = alignToWorkday(from, cfg)
  let remaining = Math.max(0, Math.round(minutes))
  // سقف أمان: ٣٦٥ يوم شغل — يمنع أي لوب لا نهائي لو الإعدادات غلط.
  for (let guard = 0; remaining > 0 && guard < 365; guard += 1) {
    const available = Math.floor((dayEnd(cursor, cfg).getTime() - cursor.getTime()) / MINUTE_MS)
    if (remaining <= available) {
      return new Date(cursor.getTime() + remaining * MINUTE_MS)
    }
    remaining -= available
    cursor = dayStart(new Date(startOfDay(cursor).getTime() + DAY_MS), cfg)
  }
  return cursor
}

/** دقائق الشغل الفعلية بين لحظتين (بتخصم الوقت اللي بره ساعات العمل). */
export function workingMinutesBetween(from: Date, to: Date, cfg: ScheduleConfig): number {
  if (to <= from) return 0
  let total = 0
  let cursor = alignToWorkday(from, cfg)
  for (let guard = 0; cursor < to && guard < 365; guard += 1) {
    const segmentEnd = new Date(Math.min(dayEnd(cursor, cfg).getTime(), to.getTime()))
    total += Math.max(0, Math.floor((segmentEnd.getTime() - cursor.getTime()) / MINUTE_MS))
    if (segmentEnd >= to) break
    cursor = dayStart(new Date(startOfDay(cursor).getTime() + DAY_MS), cfg)
  }
  return total
}

/** مدة المرحلة: تحضير ثابت + وقت القطع حسب المعدل (صفر معدل = مرحلة تحضير بس). */
export function stageMinutes(stage: ScheduleStageDef, qty: number, cfg: ScheduleConfig): number {
  const rate = cfg.piecesPerHour[stage.key] ?? stage.defaultPiecesPerHour
  const setup = cfg.setupMinutes[stage.key] ?? stage.defaultSetupMinutes
  const run = rate > 0 ? (Math.max(0, qty) / rate) * 60 : 0
  return Math.max(0, Math.round(setup + run))
}

const PRIORITY_RANK: Record<string, number> = { critical: 0, urgent: 1, high: 1, normal: 2, low: 3 }

function dateMs(value: string, fallback: number): number {
  const parsed = Date.parse(value.length <= 10 ? `${value}T00:00:00` : value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * بيبني الجدولة كاملة من الأوامر + الماكينات + الترتيب اليدوي.
 * الدالة نقية: نفس المدخلات بتطلع نفس الجدولة، ومفيش أي كتابة في الداتابيز.
 */
export function buildMachineSchedule(input: {
  orders: ScheduleOrderInput[]
  lanes: ScheduleLane[]
  overrides: ScheduleOverride[]
  config: ScheduleConfig
  now?: string
}): MachineScheduleResult {
  const cfg = input.config
  const nowMs = dateMs(input.now ?? new Date().toISOString(), Date.now())
  const overrideKey = new Map<string, ScheduleOverride>()
  for (const ov of input.overrides) overrideKey.set(`${ov.productionOrderId}:${ov.stage}`, ov)

  const lanesByDept = new Map<ScheduleDepartment, ScheduleLane[]>()
  for (const lane of input.lanes) {
    const list = lanesByDept.get(lane.department) ?? []
    list.push(lane)
    lanesByDept.set(lane.department, list)
  }

  const laneState = new Map<string, { cursor: Date; busy: number; bars: ScheduleStageBar[] }>()
  for (const lane of input.lanes) {
    laneState.set(lane.key, { cursor: new Date(nowMs), busy: 0, bars: [] })
  }

  const orders = input.orders.filter(
    (order) => order.status !== 'delivered' && order.status !== 'cancelled'
  )
  const orderStageEnd = new Map<string, Date>()
  const stageBars: ScheduleStageBar[] = []

  const maxStages = Math.max(
    0,
    ...orders.map((o) => stagesOfDepartment(scheduleDepartmentOf(o.department)).length)
  )

  for (let stageIndex = 0; stageIndex < maxStages; stageIndex += 1) {
    const perDepartment = new Map<ScheduleDepartment, ScheduleOrderInput[]>()
    for (const order of orders) {
      const dept = scheduleDepartmentOf(order.department)
      const stage = stagesOfDepartment(dept)[stageIndex]
      if (!stage) continue
      const list = perDepartment.get(dept) ?? []
      list.push(order)
      perDepartment.set(dept, list)
    }

    for (const [dept, deptOrders] of perDepartment) {
      const stage = stagesOfDepartment(dept)[stageIndex]
      if (!stage) continue
      const deptLanes = lanesByDept.get(dept) ?? []
      if (deptLanes.length === 0) continue

      const ordered = [...deptOrders].sort((a, b) => {
        const ovA = overrideKey.get(`${a.id}:${stage.key}`)
        const ovB = overrideKey.get(`${b.id}:${stage.key}`)
        if (ovA && ovB && ovA.seq !== ovB.seq) return ovA.seq - ovB.seq
        if (ovA && !ovB) return -1
        if (!ovA && ovB) return 1
        const dueA = dateMs(a.dueDate, Number.MAX_SAFE_INTEGER)
        const dueB = dateMs(b.dueDate, Number.MAX_SAFE_INTEGER)
        if (dueA !== dueB) return dueA - dueB
        const rankA = PRIORITY_RANK[a.priority] ?? 2
        const rankB = PRIORITY_RANK[b.priority] ?? 2
        if (rankA !== rankB) return rankA - rankB
        return a.id - b.id
      })

      ordered.forEach((order, index) => {
        const override = overrideKey.get(`${order.id}:${stage.key}`)
        const lane =
          (override && deptLanes.find((l) => l.key === override.laneKey)) ??
          // مفيش ترتيب يدوي: الماكينة الأقل شغل في القسم
          deptLanes.reduce((best, current) =>
            (laneState.get(current.key)?.cursor.getTime() ?? 0) <
            (laneState.get(best.key)?.cursor.getTime() ?? 0)
              ? current
              : best
          )
        const state = laneState.get(lane.key)!
        const prevEnd = orderStageEnd.get(`${order.id}:${stageIndex - 1}`)
        const earliest = Math.max(
          nowMs,
          dateMs(order.startDate, nowMs),
          prevEnd ? prevEnd.getTime() : 0
        )
        const startMs = Math.max(earliest, state.cursor.getTime())
        const start = alignToWorkday(new Date(startMs), cfg)
        const minutes = stageMinutes(stage, order.qty, cfg)
        const end = addWorkingMinutes(start, minutes, cfg)
        const queueMinutes = workingMinutesBetween(new Date(earliest), start, cfg)
        const dueEnd = dayEnd(new Date(dateMs(order.dueDate, nowMs)), cfg)

        const bar: ScheduleStageBar = {
          orderId: order.id,
          orderNumber: order.orderNumber,
          customerName: order.customerName,
          department: dept,
          stage: stage.key,
          stageLabel: stage.labelAr,
          laneKey: lane.key,
          seq: override?.seq ?? index,
          startIso: start.toISOString(),
          endIso: end.toISOString(),
          minutes,
          late: end.getTime() > dueEnd.getTime(),
          queueMinutes,
          status: order.status
        }
        state.bars.push(bar)
        state.cursor = end
        state.busy += minutes
        stageBars.push(bar)
        orderStageEnd.set(`${order.id}:${stageIndex}`, end)
      })
    }
  }

  const lanes: ScheduleLaneResult[] = input.lanes.map((lane) => {
    const state = laneState.get(lane.key)!
    const bars = [...state.bars].sort((a, b) => a.startIso.localeCompare(b.startIso))
    return {
      ...lane,
      bars,
      busyMinutes: state.busy,
      lastEndIso: bars.length > 0 ? bars[bars.length - 1]!.endIso : null
    }
  })

  const alerts: ScheduleAlert[] = []
  for (const bar of stageBars) {
    if (bar.late) {
      alerts.push({
        kind: 'late',
        orderId: bar.orderId,
        orderNumber: bar.orderNumber,
        laneKey: bar.laneKey,
        message: `الأمر ${bar.orderNumber} — مرحلة «${bar.stageLabel}» بتخلص بعد تاريخ التسليم`
      })
    }
    if (bar.queueMinutes >= cfg.queueAlertMinutes) {
      const hours = Math.round(bar.queueMinutes / 60)
      alerts.push({
        kind: 'queue',
        orderId: bar.orderId,
        orderNumber: bar.orderNumber,
        laneKey: bar.laneKey,
        message: `الأمر ${bar.orderNumber} مستني ${hours} ساعة على ماكينة «${bar.stageLabel}»`
      })
    }
  }

  // تداخل على نفس الماكينة: مش المفروض يحصل مع الترتيب التسلسلي،
  // بس بنفحصه عشان لو الترتيب اليدوي اتغيّر يبان فورًا.
  for (const lane of lanes) {
    for (let i = 1; i < lane.bars.length; i += 1) {
      const prev = lane.bars[i - 1]!
      const current = lane.bars[i]!
      if (Date.parse(current.startIso) < Date.parse(prev.endIso)) {
        alerts.push({
          kind: 'overlap',
          orderId: current.orderId,
          orderNumber: current.orderNumber,
          laneKey: lane.key,
          message: `تزاحم على ماكينة «${lane.label}» بين ${prev.orderNumber} و${current.orderNumber}`
        })
      }
    }
  }

  const allStarts = stageBars.map((bar) => Date.parse(bar.startIso))
  const allEnds = stageBars.map((bar) => Date.parse(bar.endIso))
  const rangeStart = allStarts.length > 0 ? Math.min(...allStarts) : nowMs
  const rangeEnd =
    allEnds.length > 0 ? Math.max(...allEnds) : nowMs + SCHEDULE_DEFAULTS.horizonDays * DAY_MS

  return {
    lanes,
    alerts,
    rangeStartIso: new Date(rangeStart).toISOString(),
    rangeEndIso: new Date(rangeEnd).toISOString(),
    orderCount: orders.length
  }
}
