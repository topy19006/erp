import { z } from 'zod'
import { DEPARTMENTS } from './constants'

/**
 * تقرير الهالك الموحّد (بند 8 من قائمة النواقص).
 *
 * الهالك بيتجمّع من كل المصادر اللي بتسجّل حركات فعلية في البرنامج:
 * السلك سكرين، شكاوى/إعادة تشغيل السلك، DTF، القص، الخياطة، القص بالليزر (LC)،
 * والمخزن (حركات stock_movements من نوع waste).
 *
 * قواعد ثابتة:
 *  1. كل رقم جاي من صف مسجّل — مفيش تقدير ولا نسبة افتراضية.
 *  2. أي بُعد مش مسجّل في المصدر (ماكينة/وردية/عامل/سبب/تكلفة) بيتعرض
 *     «غير مسجل»، ومش بيتحسب صفر.
 *  3. نسبة الهالك = الهالك ÷ (السليم + الهالك) لكل مصدر بيفرّق سليم عن هالك.
 *     المصادر اللي بتسجّل هالك بس (المخزن، الشكاوى) بتظهر بالكمية والتكلفة
 *     من غير نسبة، وبيبان في التغطية إنها مش بتقيس إنتاج.
 */

export const WASTE_SOURCES = [
  'silk_screen',
  'silk_quality',
  'dtf',
  'cutting',
  'sewing',
  'lc',
  'warehouse'
] as const
export type WasteSourceKey = (typeof WASTE_SOURCES)[number]

export const WASTE_UNITS = ['piece', 'meter', 'unit'] as const
export type WasteUnit = (typeof WASTE_UNITS)[number]

/** أساس تقييم تكلفة الهالك — كل أساس جاي من رقم مسجّل في قاعدة البيانات. */
export const WASTE_COST_BASES = ['movement', 'quality_issue', 'item_avg_cost'] as const
export type WasteCostBasis = (typeof WASTE_COST_BASES)[number]

export const WasteReportInputSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  department: z.enum(DEPARTMENTS).optional()
})
export type WasteReportInput = z.infer<typeof WasteReportInputSchema>

export const WasteReportExportSchema = WasteReportInputSchema.extend({
  format: z.enum(['excel', 'pdf'])
})
export type WasteReportExportInput = z.infer<typeof WasteReportExportSchema>

/** صف هالك خام من مصدر واحد قبل التجميع. */
export interface WasteSourceRow {
  source: WasteSourceKey
  workDate: string
  machine: string | null
  shift: string | null
  worker: string | null
  item: string | null
  reason: string | null
  unit: WasteUnit
  unitLabel: string
  goodQty: number
  wasteQty: number
  reworkQty: number
  /** true لو المصدر بيسجّل كمية سليمة جنب الهالك، فالنسبة ممكن تتحسب. */
  ratioEligible: boolean
  costInt: number | null
  costBasis: WasteCostBasis | null
}

export interface WasteBreakdownRow {
  key: string
  label: string
  unit: WasteUnit
  unitLabel: string
  goodQty: number
  wasteQty: number
  wastePctInt: number | null
  costInt: number | null
  unknownCostQty: number
  prevWasteQty: number
  prevWastePctInt: number | null
  prevCostInt: number | null
  wasteDeltaPctInt: number | null
}

export interface WasteUnitTotals {
  unit: WasteUnit
  unitLabel: string
  goodQty: number
  wasteQty: number
  wastePctInt: number | null
  costInt: number | null
  unknownCostQty: number
  prevGoodQty: number
  prevWasteQty: number
  prevWastePctInt: number | null
  prevCostInt: number | null
  wasteDeltaPctInt: number | null
}

export interface WasteCoverageRow {
  source: WasteSourceKey
  label: string
  rows: number
  wasteQty: number
  unitLabels: string[]
  machineRecorded: boolean
  shiftRecorded: boolean
  workerRecorded: boolean
  reasonRecorded: boolean
  costBasisLabels: string[]
  /** recorded = كل الأبعاد والتكلفة مسجّلة، partial = بعضها ناقص، missing = مفيش حركات. */
  status: 'recorded' | 'partial' | 'missing'
  missingFields: string[]
}

export interface WasteReportSummary {
  units: WasteUnitTotals[]
  totalCostInt: number | null
  unknownCostQty: number
  reworkQty: number
  rowsCount: number
  /** مصادر مالهاش أي حركة مسجّلة في الفترة (بتتعرض «غير مسجل» مش صفر). */
  missingSources: string[]
  /** مصادر مسجّلة بس التكلفة مش مسجّلة فيها. */
  costMissingSources: string[]
}

export interface WasteReportResult {
  from: string
  to: string
  prevFrom: string
  prevTo: string
  summary: WasteReportSummary
  bySource: WasteBreakdownRow[]
  byMachine: WasteBreakdownRow[]
  byShift: WasteBreakdownRow[]
  byWorker: WasteBreakdownRow[]
  byItem: WasteBreakdownRow[]
  byReason: WasteBreakdownRow[]
  coverage: WasteCoverageRow[]
  redactedCostFields: boolean
  generatedAt: string
}

export const WASTE_SOURCE_LABELS: Record<WasteSourceKey, string> = {
  silk_screen: 'سلك سكرين (سجل الإنتاج)',
  silk_quality: 'السلك سكرين (شكاوى وإعادة تشغيل)',
  dtf: 'طباعة DTF',
  cutting: 'القص (هوالك أطراف القماش)',
  sewing: 'الخياطة',
  lc: 'القص بالليزر (LC)',
  warehouse: 'المخزن (حركات الهالك)'
}

export const WASTE_COST_BASIS_LABELS: Record<WasteCostBasis, string> = {
  movement: 'تكلفة الوحدة على حركة المخزن',
  quality_issue: 'تكلفة شكوى مسجّلة على الأمر',
  item_avg_cost: 'متوسط تكلفة الصنف'
}

export const WASTE_UNIT_LABELS: Record<WasteUnit, string> = {
  piece: 'قطعة',
  meter: 'متر',
  unit: 'وحدة'
}

/** النص الموحّد لأي بُعد مش مسجّل في المصدر. */
export const WASTE_NOT_RECORDED = 'غير مسجل'
