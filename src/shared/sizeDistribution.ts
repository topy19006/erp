/**
 * توزيع الكمية على المقاسات بنسبة مئوية.
 * النسب متخزنة كأرقام عادية (٢٠ يعني ٢٠٪) وبتتحوّل لكميات صح صحيحة،
 * وآخر مقاس بياخد الباقي عشان مجموع المقاسات يساوي الكمية الإجمالية بالظبط.
 */
export interface SizeDistributionRow {
  size: string
  pct: number
  qty: number
}

export const DEFAULT_SIZE_PRESET: Array<{ size: string; pct: number }> = [
  { size: 'S', pct: 20 },
  { size: 'M', pct: 30 },
  { size: 'L', pct: 30 },
  { size: 'XL', pct: 20 }
]

export const ALL_SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL']

/** بيوزّع الإجمالي على النسب؛ آخر صف سليم بياخد الباقي. */
export function applyDistribution(totalQty: number, rows: Array<{ size: string; pct: number }>): SizeDistributionRow[] {
  const total = Math.max(0, Math.round(totalQty))
  const sumPct = rows.reduce((s, r) => s + Math.max(0, r.pct), 0)
  let assigned = 0
  const lastPositive = rows.reduce((last, r, i) => (Math.max(0, r.pct) > 0 ? i : last), -1)
  return rows.map((r, i) => {
    const pct = Math.max(0, r.pct)
    let qty: number
    if (sumPct <= 0) qty = 0
    else if (i === lastPositive) qty = Math.max(0, total - assigned)
    else qty = Math.round((total * pct) / sumPct)
    if (i !== lastPositive) assigned += qty
    return { size: r.size, pct, qty }
  })
}

/** بيحسب النسب من الكميات المكتوبة (بترجع ٠ لكل الصفوف لو الإجمالي صفر). */
export function pctsFromQtys(rows: Array<{ size: string; qty: number }>): SizeDistributionRow[] {
  const total = rows.reduce((s, r) => s + Math.max(0, Math.round(r.qty)), 0)
  if (total <= 0) return rows.map((r) => ({ size: r.size, pct: 0, qty: Math.max(0, r.qty) }))
  let pctSum = 0
  const lastPositive = rows.reduce((last, r, i) => (Math.max(0, r.qty) > 0 ? i : last), -1)
  return rows.map((r, i) => {
    const qty = Math.max(0, Math.round(r.qty))
    const pct =
      i === lastPositive ? Math.max(0, 100 - pctSum) : Math.round((qty / total) * 100)
    if (i !== lastPositive) pctSum += pct
    return { size: r.size, pct, qty }
  })
}

/** تعديل نسبة صف واحد وإعادة توزيع الكمية. */
export function setRowPct(
  totalQty: number,
  rows: Array<{ size: string; pct: number }>,
  index: number,
  pct: number
): SizeDistributionRow[] {
  const next = rows.map((r, i) => (i === index ? { ...r, pct: Math.max(0, Math.min(100, pct)) } : r))
  return applyDistribution(totalQty, next)
}

export function totalPct(rows: Array<{ pct: number }>): number {
  return rows.reduce((s, r) => s + Math.max(0, r.pct), 0)
}
