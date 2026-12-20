import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE } from '@shared/money'

export type HrDayType = 'weekday' | 'weekend' | 'holiday'

export interface OvertimeFactors {
  /** معامل اليوم العادي. */
  weekday: number
  /** معامل يوم العطلة الأسبوعية. */
  weekend: number
  /** معامل العطلة الرسمية. */
  holiday: number
  /** أيام العطلة الأسبوعية بصيغة 0..6 والأحد = 0. */
  weekendDays: number[]
  /** هل المستخدم دخّل المعاملات؟ لو لأ بنرجع للمعامل القديم overtime_multiplier. */
  configured: boolean
}

export function parseWeekendDays(raw: string | null | undefined): number[] {
  if (raw === null || raw === undefined || !raw.trim()) return []
  const out: number[] = []
  for (const part of raw.split(',')) {
    const n = Number(part.trim())
    if (Number.isInteger(n) && n >= 0 && n <= 6 && !out.includes(n)) out.push(n)
  }
  return out.sort((a, b) => a - b)
}

export function loadHolidayDates(
  sqlite: Database.Database,
  fromDate: string,
  toDate: string
): Set<string> {
  const rows = sqlite
    .prepare(`SELECT holiday_date AS holidayDate FROM hr_holidays WHERE holiday_date BETWEEN ? AND ?`)
    .all(fromDate, toDate) as Array<{ holidayDate: string }>
  return new Set(rows.map((r) => r.holidayDate))
}

function readSetting(sqlite: Database.Database, key: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? ''
}

/**
 * معاملات الإضافي بتيجي من الإعدادات اللي المستخدم بيدخلها.
 * لو مفيش معاملات مدخلة، بنرجع للمعامل الواحد القديم عشان المسير ميتغيرش لوحده.
 */
export function loadOvertimeFactors(sqlite: Database.Database): OvertimeFactors {
  const weekdayRaw = readSetting(sqlite, 'hr_overtime_multiplier_weekday').trim()
  const weekendRaw = readSetting(sqlite, 'hr_overtime_multiplier_weekend').trim()
  const holidayRaw = readSetting(sqlite, 'hr_overtime_multiplier_holiday').trim()
  const legacyRaw = readSetting(sqlite, 'overtime_multiplier').trim()
  const legacy = Number(legacyRaw)
  const fallback = Number.isFinite(legacy) && legacy > 0 ? legacy : 1.5

  const pick = (raw: string): number | null => {
    if (raw === '') return null
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? n : null
  }
  const weekday = pick(weekdayRaw)
  const weekend = pick(weekendRaw)
  const holiday = pick(holidayRaw)
  const configured = weekday !== null || weekend !== null || holiday !== null

  return {
    weekday: weekday ?? fallback,
    weekend: weekend ?? weekday ?? fallback,
    holiday: holiday ?? weekend ?? weekday ?? fallback,
    weekendDays: parseWeekendDays(readSetting(sqlite, 'hr_weekend_days')),
    configured
  }
}

/** نوع اليوم: عطلة رسمية أو عطلة أسبوعية أو يوم عادي. */
export function resolveDayType(
  dateIso: string,
  weekendDays: number[],
  holidays: Set<string>
): HrDayType {
  if (holidays.has(dateIso)) return 'holiday'
  const d = new Date(`${dateIso}T00:00:00`)
  if (!Number.isNaN(d.getTime()) && weekendDays.includes(d.getDay())) return 'weekend'
  return 'weekday'
}

export function factorForDayType(dayType: HrDayType, factors: OvertimeFactors): number {
  if (dayType === 'holiday') return factors.holiday
  if (dayType === 'weekend') return factors.weekend
  return factors.weekday
}

/**
 * قيمة الإضافي = مجموع ساعات كل يوم × أجر الساعة × معامل نوع اليوم.
 * كل يوم بيتحسب بمعامله هو، مش بمعامل واحد للشهر كله.
 */
export function computeOvertimeAmountInt(
  rows: Array<{ workDate: string; hours: number }>,
  factors: OvertimeFactors,
  holidays: Set<string>,
  hourlyRateEgp: number
): { amountInt: number; hours: number; byDayType: Record<HrDayType, number> } {
  const byDayType: Record<HrDayType, number> = { weekday: 0, weekend: 0, holiday: 0 }
  let total = new Decimal(0)
  let hours = 0
  for (const row of rows) {
    const h = Number(row.hours)
    if (!Number.isFinite(h) || h <= 0) continue
    const dayType = resolveDayType(row.workDate, factors.weekendDays, holidays)
    const factor = factorForDayType(dayType, factors)
    total = total.plus(new Decimal(h).times(hourlyRateEgp).times(factor))
    byDayType[dayType] += h
    hours += h
  }
  return {
    amountInt: total.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
    hours,
    byDayType
  }
}
