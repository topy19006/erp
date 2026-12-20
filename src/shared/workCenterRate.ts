import Decimal from 'decimal.js'
import { MONEY_SCALE } from './money'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

/**
 * بطاقة معدل مركز العمل (الحل 1 في ورقة الحلول).
 *
 * الفكرة: سعر الساعة مش رقم بيكتبه المستخدم في كل شاشة، هو ناتج قسمة تكاليف
 * المركز الشهرية على الساعات اللي بتبيع فعلاً. تغيير الأجر أو الإيجار مرة
 * واحدة بيعدّل كل التسعيرات اللي بتستخدم المركز، ومفيش رقم ثابت في الكود.
 *
 * المعادلة (Printcore / In-Plant Impressions — Budgeted Hourly Rates):
 *   سعر الساعة = (أجر مباشر + إهلاك + صيانة + مستهلكات + مساحة) ÷ الساعات القابلة للبيع
 *
 * «الساعات القابلة للبيع» ≠ ساعات الشهر: الوقفات والصيانة والتغيير مش بتتحسب
 * على عميل، فبتتحدد من واقع الورشة مش من عدد أيام الشهر.
 */

export const WORK_CENTER_DEPARTMENTS = [
  'silk_screen',
  'dtf',
  'lc',
  'sewing',
  'embroidery',
  'finishing'
] as const
export type WorkCenterDepartment = (typeof WORK_CENTER_DEPARTMENTS)[number]

/**
 * حد أمان للتحقق، مش رقم تكلفة: المركز ممكن يكون فيه أكتر من ماكينة، فالساعات
 * القابلة للبيع بتتكتب لكل المركز (ساعات الماكينة × عدد الماكينات). السقف
 * ٧٤٤ ساعة (31 يوم × 24) × 10 ماكينات — بيمنع الغلطة المطبعية وبيسمح بمركز
 * فيه خمس ماكينات شغالة وردية كاملة.
 */
export const MAX_BILLABLE_HOURS_PER_MONTH = 7440

/** فترة تكاليف المركز: شهرية أو سنوية. لازم تتوحد مع فترة الساعات قبل القسمة. */
export type CostPeriod = 'monthly' | 'annual'
export const COST_PERIODS = ['monthly', 'annual'] as const
/** ثابت تقويمي مش رقم تسعير: عدد شهور السنة. */
const MONTHS_PER_YEAR = 12

export interface WorkCenterCostInput {
  /** أجر العمالة المباشرة للمركز في الشهر (بالجنيه). */
  monthlyDirectLaborEgp: number
  /** إهلاك ماكينات المركز في الشهر. */
  monthlyDepreciationEgp: number
  /** صيانة وقطع غيار في الشهر. */
  monthlyMaintenanceEgp: number
  /** مستهلكات عامة للمركز (منظفات، شريط، مستلزمات تشغيل) في الشهر. */
  monthlyConsumablesEgp: number
  /** نصيب المركز من الإيجار/المساحة في الشهر. */
  monthlySpaceEgp: number
  /** الساعات القابلة للبيع في الشهر (بعد خصم الوقفات والصيانة). */
  billableHoursPerMonth: number
  /**
   * الفترة اللي التكاليف مكتوبة بيها. الافتراضي شهري.
   * لو سنوي، بتتقسم على ١٢ قبل القسمة على ساعات الشهر — عشان مايطلعش سعر
   * ساعة أقل من حقيقته ١٢ مرة بصمت.
   */
  costPeriod?: CostPeriod
}

export interface WorkCenterRateResult {
  /** إجمالي تكاليف المركز زي ما اتكتبت (بالفترة المختارة). */
  totalCostEgp: number
  /** الفترة اللي التكاليف اتكتبت بيها. */
  costPeriod: CostPeriod
  /** إجمالي تكاليف المركز بعد التوحيد على الشهر. */
  totalMonthlyCostEgp: number
  billableHoursPerMonth: number
  /** سعر الساعة بالجنيه، مقرّب لأربع أرقام عشرية. */
  hourlyRateEgp: number
  /** سعر الساعة كمبلغ صحيح بمقياس النظام (×10000). */
  hourlyRateInt: number
  /** سعر الدقيقة (للمعادلات اللي بتشتغل بالدقايق). */
  minuteRateEgp: number
  /** نص المعادلة للعرض بجانب الرقم. */
  formula: string
}

function assertMoney(label: string, value: number): Decimal {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label}: لازم رقم صحيح`)
  }
  if (value < 0) {
    throw new Error(`${label}: مينفعش يكون بالسالب`)
  }
  return new Decimal(value)
}

function fmt(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
}

/**
 * يحسب سعر ساعة مركز العمل من تكاليفه الشهرية وساعاته القابلة للبيع.
 * بيرفض أي مدخل ناقص أو مستحيل بدل ما يطلع سعر غلط بصمت.
 */
export function computeWorkCenterRate(input: WorkCenterCostInput): WorkCenterRateResult {
  const labor = assertMoney('أجر العمالة المباشرة', input.monthlyDirectLaborEgp)
  const depreciation = assertMoney('الإهلاك', input.monthlyDepreciationEgp)
  const maintenance = assertMoney('الصيانة', input.monthlyMaintenanceEgp)
  const consumables = assertMoney('المستهلكات', input.monthlyConsumablesEgp)
  const space = assertMoney('المساحة', input.monthlySpaceEgp)

  const hours = input.billableHoursPerMonth
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) {
    throw new Error('الساعات القابلة للبيع لازم تكون أكبر من صفر')
  }
  if (hours > MAX_BILLABLE_HOURS_PER_MONTH) {
    throw new Error(
      `الساعات القابلة للبيع مينفعش تعدّي ${MAX_BILLABLE_HOURS_PER_MONTH} ساعة في الشهر (ساعات الماكينة × عدد الماكينات)`
    )
  }

  const total = labor.plus(depreciation).plus(maintenance).plus(consumables).plus(space)
  if (total.lessThanOrEqualTo(0)) {
    throw new Error('كل تكاليف المركز صفر: لازم تدخل تكلفة واحدة على الأقل عشان يطلع سعر ساعة')
  }

  const period: CostPeriod = input.costPeriod === 'annual' ? 'annual' : 'monthly'
  const monthly = period === 'annual' ? total.div(MONTHS_PER_YEAR) : total

  const hourly = monthly.div(hours).toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
  const hourlyInt = hourly.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

  return {
    totalCostEgp: total.toNumber(),
    costPeriod: period,
    totalMonthlyCostEgp: monthly.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber(),
    billableHoursPerMonth: hours,
    hourlyRateEgp: hourly.toNumber(),
    hourlyRateInt: hourlyInt,
    minuteRateEgp: hourly.div(60).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toNumber(),
    formula:
      `(${fmt(labor)} + ${fmt(depreciation)} + ${fmt(maintenance)} + ${fmt(consumables)} + ${fmt(space)})` +
      (period === 'annual' ? ` ÷ ${MONTHS_PER_YEAR} شهر` : '') +
      ` ÷ ${hours} ساعة`
  }
}

/**
 * نصيب دقائق من سعر ساعة المركز: الدقايق × (سعر الساعة ÷ 60).
 * بيستخدم Decimal عشان مسار الفلوس ما يمرش على float.
 */
export function minutesCost(hourlyRateEgp: number, minutes: number): Decimal {
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error('الدقائق لازم تكون صفر أو أكتر')
  return new Decimal(hourlyRateEgp).div(60).times(minutes)
}
