import Decimal from 'decimal.js'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

/**
 * Explicit unit conversion helpers (weights in grams, areas in cm2, time in minutes).
 * Never perform implicit unit math.
 */
export function gramsToKg(grams: Decimal.Value): Decimal {
  return new Decimal(grams).div(1000)
}

export function kgToGrams(kg: Decimal.Value): Decimal {
  return new Decimal(kg).times(1000)
}

export function cm2ToM2(cm2: Decimal.Value): Decimal {
  return new Decimal(cm2).div(10000)
}

export function m2ToCm2(m2: Decimal.Value): Decimal {
  return new Decimal(m2).times(10000)
}

export function minutesToHours(minutes: Decimal.Value): Decimal {
  return new Decimal(minutes).div(60)
}

export function hoursToMinutes(hours: Decimal.Value): Decimal {
  return new Decimal(hours).times(60)
}

export function perHourToPerMinute(ratePerHour: Decimal.Value): Decimal {
  return new Decimal(ratePerHour).div(60)
}

export function cmToMeters(cm: Decimal.Value): Decimal {
  return new Decimal(cm).div(100)
}

export function metersToCm(meters: Decimal.Value): Decimal {
  return new Decimal(meters).times(100)
}

export function mlToLiters(ml: Decimal.Value): Decimal {
  return new Decimal(ml).div(1000)
}

export function secondsToMinutes(seconds: Decimal.Value): Decimal {
  return new Decimal(seconds).div(60)
}

export function mmToCm(mm: Decimal.Value): Decimal {
  return new Decimal(mm).div(10)
}

export function mmToMeters(mm: Decimal.Value): Decimal {
  return new Decimal(mm).div(1000)
}

export function mm2ToCm2(mm2: Decimal.Value): Decimal {
  return new Decimal(mm2).div(100)
}

export function mm2ToM2(mm2: Decimal.Value): Decimal {
  return new Decimal(mm2).div(1_000_000)
}

/**
 * Explicit unit conversion with ROUND_HALF_UP policy.
 * Example: 1 roll = 50 m -> factorToBase = 50.
 * - to_base: 2 rolls -> 100 m
 * - from_base: 75 m -> 1.5 rolls
 */
export function convertUnitQty(
  qty: Decimal.Value,
  factorToBase: Decimal.Value,
  direction: 'to_base' | 'from_base' = 'to_base',
  decimalPlaces = 3
): Decimal {
  const q = new Decimal(qty)
  const f = new Decimal(factorToBase)
  if (f.lte(0)) throw new Error('معامل تحويل الوحدة يجب أن يكون أكبر من صفر')
  const res = direction === 'to_base' ? q.times(f) : q.div(f)
  return res.toDecimalPlaces(decimalPlaces, Decimal.ROUND_HALF_UP)
}

export function convertUnitCostToBase(
  unitPrice: Decimal.Value,
  factorToBase: Decimal.Value,
  decimalPlaces = 4
): Decimal {
  const p = new Decimal(unitPrice)
  const f = new Decimal(factorToBase)
  if (f.lte(0)) throw new Error('معامل تحويل الوحدة يجب أن يكون أكبر من صفر')
  return p.div(f).toDecimalPlaces(decimalPlaces, Decimal.ROUND_HALF_UP)
}
