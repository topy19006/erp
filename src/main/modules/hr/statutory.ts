import type Database from 'better-sqlite3'
import { MONEY_SCALE, fromMoneyInt } from '@shared/money'
import Decimal from 'decimal.js'

/**
 * التأمينات وضريبة المرتبات: إعدادات يدخلها المستخدم فقط.
 * مفيش أي نسبة أو شريحة أو حد أجر مكتوب هنا كرقم جاهز — المرجع القانوني في التعليقات
 * والأرقام كلها من `app_settings` (قانون 148/2019 م.3 للتأمينات، قانون 91/2005 م.8 لضريبة المرتبات).
 */

export interface TaxBracketInput {
  fromInt: number
  toInt: number | null
  pct: number
}

export interface StatutorySettings {
  employeePct: number | null
  employerPct: number | null
  wageMinInt: number | null
  wageMaxInt: number | null
  brackets: TaxBracketInput[]
}

export interface StatutoryResult {
  configured: boolean
  insuranceBaseInt: number
  employeeInsuranceInt: number
  employerInsuranceInt: number
  taxableAnnualInt: number
  incomeTaxInt: number
}

function readSetting(sqlite: Database.Database, key: string): string | null {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  if (!row) return null
  const v = String(row.value ?? '').trim()
  return v === '' ? null : v
}

function readNum(sqlite: Database.Database, key: string): number | null {
  const raw = readSetting(sqlite, key)
  if (raw === null) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function readInt(sqlite: Database.Database, key: string): number | null {
  const raw = readSetting(sqlite, key)
  if (raw === null) return null
  const n = Number(raw)
  return Number.isFinite(n) ? Math.round(n) : null
}

export function loadStatutorySettings(sqlite: Database.Database): StatutorySettings {
  const wageMinEgp = readInt(sqlite, 'hr_insurance_wage_min_int')
  const wageMaxEgp = readInt(sqlite, 'hr_insurance_wage_max_int')
  const rawBrackets = readSetting(sqlite, 'hr_tax_brackets_json')
  let brackets: TaxBracketInput[] = []
  if (rawBrackets) {
    try {
      const parsed = JSON.parse(rawBrackets) as unknown
      if (Array.isArray(parsed)) {
        brackets = parsed
          .map((b) => {
            const o = b as { fromInt?: unknown; toInt?: unknown; pct?: unknown }
            const fromInt = Number(o.fromInt)
            const pct = Number(o.pct)
            const toRaw = o.toInt === null || o.toInt === undefined ? null : Number(o.toInt)
            if (!Number.isFinite(fromInt) || !Number.isFinite(pct)) return null
            // الشرائح بتتخزن بالجنيه في السنة، وبتتحول للمقياس الداخلي (×100) هنا
            return {
              fromInt: Math.max(0, Math.round(fromInt)) * MONEY_SCALE,
              toInt:
                toRaw === null || !Number.isFinite(toRaw) ? null : Math.round(toRaw) * MONEY_SCALE,
              pct
            }
          })
          .filter((b): b is TaxBracketInput => b !== null)
          .sort((a, b) => a.fromInt - b.fromInt)
      }
    } catch {
      brackets = []
    }
  }

  return {
    employeePct: readNum(sqlite, 'hr_insurance_employee_pct'),
    employerPct: readNum(sqlite, 'hr_insurance_employer_pct'),
    // الحدين بالجنيه في الإعدادات، وبيتحولوا للمقياس الداخلي هنا
    wageMinInt: wageMinEgp === null ? null : wageMinEgp * MONEY_SCALE,
    wageMaxInt: wageMaxEgp === null ? null : wageMaxEgp * MONEY_SCALE,
    brackets
  }
}

/** ضريبة تصاعدية على دخل سنوي بالشرائح اللي المستخدم دخلها. */
export function progressiveTaxInt(taxableAnnualInt: number, brackets: TaxBracketInput[]): number {
  if (taxableAnnualInt <= 0 || brackets.length === 0) return 0
  let tax = new Decimal(0)
  for (const b of brackets) {
    const from = b.fromInt
    const to = b.toInt ?? Number.POSITIVE_INFINITY
    if (taxableAnnualInt <= from) break
    const slice = Math.min(taxableAnnualInt, to) - from
    if (slice > 0) tax = tax.plus(new Decimal(slice).times(b.pct).div(100))
  }
  return tax.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
}

/**
 * @param grossMonthlyInt إجمالي المستحق الشهري (أساسي + قطعة + إضافي + بدلات + مكافآت)
 * الأجر الخاضع للتأمين بيتحدد بالحد الأدنى والأقصى لو المستخدم دخّلهم،
 * والضريبة على الدخل السنوي = (الإجمالي − تأمين العامل) × 12، والشهري = السنوي ÷ 12.
 */
export function computeStatutory(grossMonthlyInt: number, s: StatutorySettings): StatutoryResult {
  const gross = new Decimal(fromMoneyInt(grossMonthlyInt))
  const configured = s.employeePct !== null || s.employerPct !== null || s.brackets.length > 0

  let base = gross
  if (s.wageMinInt !== null && base.lessThan(fromMoneyInt(s.wageMinInt))) base = fromMoneyInt(s.wageMinInt)
  if (s.wageMaxInt !== null && base.greaterThan(fromMoneyInt(s.wageMaxInt))) base = fromMoneyInt(s.wageMaxInt)

  const employeeInsurance = s.employeePct === null ? new Decimal(0) : base.times(s.employeePct).div(100)
  const employerInsurance = s.employerPct === null ? new Decimal(0) : base.times(s.employerPct).div(100)

  const taxableAnnual = Decimal.max(0, gross.minus(employeeInsurance)).times(12)
  const annualTaxInt = progressiveTaxInt(
    taxableAnnual.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
    s.brackets
  )
  // annualTaxInt محسوبة بالقيمة المضروبة في MONEY_SCALE خلاص، فالقسمة على 12 بتفضل بنفس المقياس
  const monthlyTaxScaled = new Decimal(annualTaxInt).div(12)

  const toInt = (d: Decimal) => d.times(MONEY_SCALE).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()

  return {
    configured,
    insuranceBaseInt: toInt(base),
    employeeInsuranceInt: toInt(employeeInsurance),
    employerInsuranceInt: toInt(employerInsurance),
    taxableAnnualInt: toInt(taxableAnnual),
    incomeTaxInt: monthlyTaxScaled.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
  }
}
