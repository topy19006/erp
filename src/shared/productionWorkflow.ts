import type { UserRole } from './constants'

/**
 * مسار أمر التشغيل على أرض الورشة (الحل 19).
 *
 * المسار المعتمد: مسودة ← معتمد ← على الماكينة ← تشطيب ← مسلَّم، ومعاه إلغاء.
 * الأوامر القديمة في قاعدة البيانات بتستخدم أسماء تانية (new / in_progress / completed)،
 * فبنترجمها للحالة المعتمدة بدل ما نغيّر بياناتها — والاسم القديم بيفضل في العمود
 * عشان أي تقرير قديم يقرأه زي ما هو.
 */
export const FLOOR_STATUSES = [
  'draft',
  'approved',
  'on_machine',
  'finishing',
  'delivered',
  'cancelled'
] as const
export type FloorStatus = (typeof FLOOR_STATUSES)[number]

/** الحالات القديمة ومقابلها في المسار المعتمد. */
const LEGACY_FLOOR_STATUS: Record<string, FloorStatus> = {
  new: 'draft',
  confirmed: 'approved',
  in_progress: 'on_machine',
  completed: 'finishing'
}

export function canonicalFloorStatus(status: string): FloorStatus {
  if ((FLOOR_STATUSES as readonly string[]).includes(status)) return status as FloorStatus
  return LEGACY_FLOOR_STATUS[status] ?? 'draft'
}

/** الانتقالات المسموحة. الرجوع من التشطيب للماكينة مسموح (إعادة تشغيل/تعديل). */
export const FLOOR_TRANSITIONS: Record<FloorStatus, readonly FloorStatus[]> = {
  draft: ['approved', 'cancelled'],
  approved: ['on_machine', 'cancelled'],
  on_machine: ['finishing', 'cancelled'],
  finishing: ['delivered', 'on_machine', 'cancelled'],
  delivered: [],
  cancelled: []
}

/** الحالة اللي محتاجة موافقة مسجّلة قبلها (الحل 21). */
export const APPROVAL_GATED_STATUS: FloorStatus = 'on_machine'

export const FLOOR_APPROVAL_REQUIRED_MESSAGE =
  'مفيش أمر بيبدأ تشغيل على الماكينة قبل موافقة مسجّلة (العميل أو المدير) بتاريخ ومن اعتمدها'

/** مين يقدر يحرّك الأمر لكل حالة. */
const MOVE_ROLES: Record<FloorStatus, readonly UserRole[]> = {
  draft: ['admin', 'manager'],
  approved: ['admin', 'manager', 'accountant'],
  on_machine: ['admin', 'manager', 'operator'],
  finishing: ['admin', 'manager', 'operator'],
  delivered: ['admin', 'manager', 'accountant'],
  cancelled: ['admin', 'manager']
}

export function canMoveToFloorStatus(role: UserRole, next: FloorStatus): boolean {
  return MOVE_ROLES[next].includes(role)
}

export function assertFloorTransition(from: FloorStatus, to: FloorStatus): void {
  if (from === to) {
    throw new Error('الأمر على نفس الحالة بالفعل')
  }
  if (!FLOOR_TRANSITIONS[from].includes(to)) {
    throw new Error(`انتقال غير مسموح لحالة الأمر: ${from} → ${to}`)
  }
}

export function assertFloorTransitionRole(role: UserRole, next: FloorStatus): void {
  if (!canMoveToFloorStatus(role, next)) {
    throw new Error(`الدور ${role} مش مسموح له يحرّك الأمر لحالة ${next}`)
  }
}

export const FLOOR_STATUS_ORDER: readonly FloorStatus[] = [
  'draft',
  'approved',
  'on_machine',
  'finishing',
  'delivered'
]

/** نسبة التغطية اللي بعدها الأمر يُعتبر جاهز للمواد (٪ صحيحة). */
export function isMaterialReady(issuedValueInt: number, requiredValueInt: number, readyPct: number): boolean {
  if (requiredValueInt <= 0) return true
  if (issuedValueInt <= 0) return false
  return issuedValueInt * 100 >= requiredValueInt * readyPct
}

export type VarianceCategory = 'materials' | 'labor' | 'quality' | 'other'

export interface VarianceLineInput {
  category: VarianceCategory
  estimatedInt: number
  actualInt: number
}

export interface VarianceLine {
  category: VarianceCategory
  estimatedInt: number
  actualInt: number
  varianceInt: number
  /** الفرق كنسبة من المقدّر ×10000 (موجب = تجاوز). */
  variancePctInt: number
  over: boolean
}

export interface VarianceSummary {
  lines: VarianceLine[]
  estimatedInt: number
  actualInt: number
  varianceInt: number
  variancePctInt: number
  overBudget: boolean
}

/** نسبة الفرق من المقدّر ×10000. المقدّر صفر → صفر (مفيش أساس للمقارنة). */
export function computeVariancePctInt(estimatedInt: number, actualInt: number): number {
  if (estimatedInt <= 0) return 0
  return Math.round(((actualInt - estimatedInt) * 10000) / estimatedInt)
}

/**
 * عرض نسبة الفرق: القيمة مخزّنة ×10000 (100% = 10000)، والإشارة بتظهر على الموجب كمان.
 * الشاشة والتقرير وملف Excel بيستخدموا الدالة دي عشان ما يختلفوش أبداً.
 */
export function formatVariancePctInt(pctInt: number): string {
  const pct = pctInt / 100
  const sign = pctInt > 0 ? '+' : ''
  return `${sign}${pct.toFixed(1)}%`
}

export function summarizeVariance(inputs: readonly VarianceLineInput[]): VarianceSummary {
  const lines: VarianceLine[] = inputs.map((line) => {
    const varianceInt = line.actualInt - line.estimatedInt
    return {
      category: line.category,
      estimatedInt: line.estimatedInt,
      actualInt: line.actualInt,
      varianceInt,
      variancePctInt: computeVariancePctInt(line.estimatedInt, line.actualInt),
      over: varianceInt > 0
    }
  })
  const estimatedInt = lines.reduce((sum, l) => sum + l.estimatedInt, 0)
  const actualInt = lines.reduce((sum, l) => sum + l.actualInt, 0)
  const varianceInt = actualInt - estimatedInt
  return {
    lines,
    estimatedInt,
    actualInt,
    varianceInt,
    variancePctInt: computeVariancePctInt(estimatedInt, actualInt),
    overBudget: varianceInt > 0
  }
}

/** تصنيف بنود التكلفة في دفتر الأمر إلى مواد / عمالة / غيرها. */
const MATERIAL_CATEGORIES = [
  'materials',
  'material',
  'screens',
  'ink',
  'film',
  'powder',
  'chemicals',
  'blanks',
  'fabric',
  'accessories'
]
const LABOR_CATEGORIES = ['labor', 'printing_labor', 'curing_labor', 'piece_labor', 'pressing', 'setup']

export function categorizeCostLine(category: string): VarianceCategory {
  const key = category.trim().toLowerCase()
  if (MATERIAL_CATEGORIES.includes(key)) return 'materials'
  if (LABOR_CATEGORIES.includes(key)) return 'labor'
  return 'other'
}

/** تكلفة العمالة من التذكرة: بالساعة لو فيه سعر ساعة، وإلا بالقطعة. */
export function computeTicketLaborCostInt(params: {
  minutes: number
  hourlyCostInt: number
  pieces: number
  pieceRateInt: number
}): number {
  if (params.hourlyCostInt > 0) {
    return Math.round((params.hourlyCostInt * params.minutes) / 60)
  }
  if (params.pieceRateInt > 0) {
    return Math.round(params.pieceRateInt * params.pieces)
  }
  return 0
}

/** أسماء مواضع الطباعة بالعربي — مشتركة بين ورقة التشغيل والشاشة. */
export const SILK_POSITION_LABELS: Record<string, string> = {
  front: 'أمامي',
  back: 'خلفي',
  sleeve: 'كم',
  pocket: 'جيب',
  hem: 'ذيل'
}

export function silkPositionLabel(code: string): string {
  return SILK_POSITION_LABELS[code] ?? code
}
