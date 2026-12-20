import { fromMoneyInt, fromQtyInt } from '@shared/money'

const moneyFormatters = new Map<number, Intl.NumberFormat>()
const qtyFormatters = new Map<number, Intl.NumberFormat>()

function getMoneyFormatter(decimals: number): Intl.NumberFormat {
  let fmt = moneyFormatters.get(decimals)
  if (!fmt) {
    fmt = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    })
    moneyFormatters.set(decimals, fmt)
  }
  return fmt
}

function getQtyFormatter(decimals: number): Intl.NumberFormat {
  let fmt = qtyFormatters.get(decimals)
  if (!fmt) {
    fmt = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals
    })
    qtyFormatters.set(decimals, fmt)
  }
  return fmt
}

/**
 * Format scaled money integer (x10000) for UI display with Western digits,
 * thousands separators, and 2 decimals. Math remains integer-based via @shared/money.
 */
export function formatMoney(scaledInt: number, decimals = 2): string {
  const num = fromMoneyInt(scaledInt).toNumber()
  return getMoneyFormatter(decimals).format(num)
}

/**
 * Format scaled quantity integer (x1000) for UI display with Western digits and thousands separators.
 */
export function formatQty(scaledInt: number, decimals = 2): string {
  const num = fromQtyInt(scaledInt).toNumber()
  return getQtyFormatter(decimals).format(num)
}

/**
 * Format scaled percentage (x10000, e.g. 250000 -> 25.00%) for UI display.
 */
export function formatPercent(scaledInt: number, decimals = 2): string {
  const num = fromMoneyInt(scaledInt).toNumber()
  return `${getMoneyFormatter(decimals).format(num)}%`
}

const intFormatter = new Intl.NumberFormat('en-US')

/** عدد صحيح بفواصل آلاف وأرقام غربية (2,300). */
export function formatInt(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return intFormatter.format(value)
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** True when an ISO string carries an explicit zone (Z or +hh:mm), i.e. it is a UTC instant. */
function hasExplicitZone(value: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim())
}

/**
 * Local calendar date (YYYY-MM-DD) for a Date, using the device time zone.
 * Replaces `new Date().toISOString().slice(0, 10)`, which returns the UTC day and
 * therefore the previous day between local midnight and the UTC offset.
 */
export function localIsoDate(value: Date | string | number = new Date()): string {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/**
 * Format ISO date string (YYYY-MM-DD or full ISO) to YYYY-MM-DD with Western digits.
 * Zone-aware timestamps (ending in Z or +hh:mm) are converted to the device time zone
 * first, so a record saved at 23:30 UTC in Cairo shows the next local day.
 */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed) && !hasExplicitZone(trimmed)) {
      return trimmed.slice(0, 10)
    }
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return localIsoDate(d)
}

/**
 * Format ISO datetime string to YYYY-MM-DD HH:mm in the device time zone.
 * Zone-aware timestamps are converted from UTC; naive local strings are shown as stored.
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed) && !hasExplicitZone(trimmed)) {
      const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(trimmed)
      if (match) return `${match[1]} ${match[2]}`
    }
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return `${localIsoDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * Wall-clock time in the device time zone (HH:mm, or HH:mm:ss with seconds).
 */
export function formatClock(value: Date | string | number = new Date(), withSeconds = true): string {
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  const base = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return withSeconds ? `${base}:${pad2(d.getSeconds())}` : base
}
