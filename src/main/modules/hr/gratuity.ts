import Decimal from 'decimal.js'
import type Database from 'better-sqlite3'
import { MONEY_SCALE, fromMoneyInt } from '@shared/money'

/**
 * شريحة مكافأة نهاية الخدمة: لحد كام سنة، وكام يوم أجر عن كل سنة.
 * الشرائح بيدخلها المستخدم في الإعدادات — مفيش أرقام قانونية مكتوبة في الكود.
 */
export interface GratuityTier {
  upToYears: number | null
  daysPerYear: number
}

export interface GratuitySettings {
  tiers: GratuityTier[]
  /** أساس الأجر: الأجر الأساسي بس، أو الأساسي + البدل. */
  wageBasis: 'base' | 'base_allowance'
  /** عدد أيام الشهر المستخدمة في أجر اليوم — من الإعدادات. */
  monthDays: number
}

function readSetting(sqlite: Database.Database, key: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? ''
}

export function loadGratuitySettings(sqlite: Database.Database): GratuitySettings {
  const raw = readSetting(sqlite, 'hr_gratuity_tiers_json').trim()
  let tiers: GratuityTier[] = []
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Array<{ upToYears?: number | null; daysPerYear?: number }>
      tiers = parsed
        .filter((t) => Number.isFinite(Number(t.daysPerYear)))
        .map((t) => ({
          upToYears:
            t.upToYears === null || t.upToYears === undefined || Number(t.upToYears) <= 0
              ? null
              : Number(t.upToYears),
          daysPerYear: Number(t.daysPerYear)
        }))
        .sort((a, b) => {
          const av = a.upToYears ?? Number.POSITIVE_INFINITY
          const bv = b.upToYears ?? Number.POSITIVE_INFINITY
          return av - bv
        })
    } catch {
      tiers = []
    }
  }
  const basis = readSetting(sqlite, 'hr_gratuity_wage_basis').trim().toLowerCase()
  const monthDays = Number(readSetting(sqlite, 'hr_gratuity_month_days'))
  return {
    tiers,
    wageBasis: basis === 'base_allowance' ? 'base_allowance' : 'base',
    monthDays: Number.isFinite(monthDays) && monthDays > 0 ? monthDays : 30
  }
}

/** مدة الخدمة بالمئة سنة، محسوبة بالشهور الكاملة. */
export function serviceYearsX100(hireDate: string, endDate: string): number {
  const start = new Date(`${hireDate}T00:00:00`)
  const end = new Date(`${endDate}T00:00:00`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0
  if (end < start) return 0
  let months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth())
  if (end.getDate() < start.getDate()) months -= 1
  if (months < 0) months = 0
  return Math.round((months * 100) / 12)
}

export interface GratuityBreakdownLine {
  fromYears: number
  toYears: number | null
  daysPerYear: number
  years: number
  days: number
  amountInt: number
}

/**
 * المكافأة = مجموع شرائح مدة الخدمة × أيام الأجر × أجر اليوم.
 * أجر اليوم = الأجر الشهري ÷ أيام الشهر من الإعدادات.
 */
export function computeGratuityInt(input: {
  wageInt: number
  serviceYearsX100: number
  tiers: GratuityTier[]
  monthDays: number
}): { amountInt: number; days: number; breakdown: GratuityBreakdownLine[] } {
  if (input.wageInt <= 0 || input.serviceYearsX100 <= 0 || input.tiers.length === 0) {
    return { amountInt: 0, days: 0, breakdown: [] }
  }
  const years = input.serviceYearsX100 / 100
  const dayWage = fromMoneyInt(input.wageInt).div(input.monthDays || 30)
  let prevCap = 0
  let totalDays = new Decimal(0)
  let totalAmount = new Decimal(0)
  const breakdown: GratuityBreakdownLine[] = []

  for (const tier of input.tiers) {
    const cap = tier.upToYears === null ? Number.POSITIVE_INFINITY : tier.upToYears
    const segmentYears = Math.max(0, Math.min(years, cap) - prevCap)
    if (segmentYears > 0) {
      const days = new Decimal(segmentYears).times(tier.daysPerYear)
      const amount = days.times(dayWage)
      totalDays = totalDays.plus(days)
      totalAmount = totalAmount.plus(amount)
      breakdown.push({
        fromYears: prevCap,
        toYears: tier.upToYears,
        daysPerYear: tier.daysPerYear,
        years: Number(segmentYears.toFixed(4)),
        days: Number(days.toFixed(4)),
        amountInt: amount.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
      })
    }
    if (tier.upToYears !== null) prevCap = tier.upToYears
    if (years <= prevCap) break
  }

  return {
    amountInt: totalAmount.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
    days: Number(totalDays.toFixed(4)),
    breakdown
  }
}
