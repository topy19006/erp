/**
 * مصفوفة المقاسات (حل 13): شبكة مقاس × لون قطعة، والإجماليات بتتحسب لوحدها.
 *
 * الشاشة بتدخل أرقام في خلايا، والملفات دي بتحوّل الشبكة لمصفوفة الأمر
 * (سطر لكل خلية فيها كمية) وترجّع إجمالي كل مقاس وكل لون والإجمالي العام.
 */

export const DEFAULT_SIZES = ['S', 'M', 'L', 'XL', '2XL', '3XL'] as const

export interface SizeMatrixCell {
  size: string
  color: string
  qty: number
}

export interface SizeMatrixTotals {
  bySize: Record<string, number>
  byColor: Record<string, number>
  total: number
}

/** كمية الخلية: رقم صحيح غير سالب، وأي مدخل غلط بيتقرا صفر. */
export function normalizeQty(raw: string | number | null | undefined): number {
  const value = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d.-]/g, ''))
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.round(value)
}

/** إجمالي كل مقاس، وكل لون، والإجمالي العام — من غير أي تكرار. */
export function matrixTotals(cells: SizeMatrixCell[]): SizeMatrixTotals {
  const bySize: Record<string, number> = {}
  const byColor: Record<string, number> = {}
  let total = 0
  for (const cell of cells) {
    const qty = normalizeQty(cell.qty)
    if (qty === 0) continue
    bySize[cell.size] = (bySize[cell.size] ?? 0) + qty
    byColor[cell.color] = (byColor[cell.color] ?? 0) + qty
    total += qty
  }
  return { bySize, byColor, total }
}

/** الشبكة → مصفوفة الأمر: الخلايا الفاضية بتتشال، والترتيب ثابت. */
export function gridToMatrix(
  cells: SizeMatrixCell[],
  options: { sizes?: readonly string[]; colors?: readonly string[] } = {}
): SizeMatrixCell[] {
  const sizeOrder = options.sizes ?? DEFAULT_SIZES
  const colorOrder = options.colors ?? Array.from(new Set(cells.map((c) => c.color)))
  const rank = (list: readonly string[], value: string): number => {
    const index = list.indexOf(value)
    return index === -1 ? list.length : index
  }
  return cells
    .filter((cell) => normalizeQty(cell.qty) > 0)
    .map((cell) => ({ ...cell, qty: normalizeQty(cell.qty) }))
    .sort(
      (a, b) =>
        rank(colorOrder, a.color) - rank(colorOrder, b.color) ||
        rank(sizeOrder, a.size) - rank(sizeOrder, b.size)
    )
}

/** قراءة خلية من خريطة الإدخال «مقاس|لون» → كمية. */
export function cellQty(values: Record<string, string>, size: string, color: string): number {
  return normalizeQty(values[`${size}|${color}`])
}
