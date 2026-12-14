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

/**
 * Format ISO date string (YYYY-MM-DD or full ISO) to YYYY-MM-DD with Western digits.
 */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())
    if (match?.[1]) return match[1]
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Format ISO datetime string to YYYY-MM-DD HH:mm with Western digits.
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—'
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(value.trim())
    if (match) return `${match[1]} ${match[2]}`
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${formatDate(d)} ${hh}:${mm}`
}
