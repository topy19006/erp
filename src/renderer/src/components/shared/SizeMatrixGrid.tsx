import { matrixTotals, normalizeQty } from '@shared/sizeMatrix'

export interface SizeMatrixGridProps {
  /** المقاسات بالترتيب (S / M / L / XL ...). */
  sizes: readonly string[]
  /** ألوان القطعة. */
  colors: readonly string[]
  /** القيم كمفاتيح «مقاس|لون». */
  values: Record<string, string>
  onChange: (key: string, value: string) => void
  /** تعطيل الإدخال (بعد الاعتماد مثلاً). */
  disabled?: boolean
}

/**
 * شبكة إدخال المقاسات (حل 13): المستخدم بيكتب الكمية في خلية المقاس × اللون،
 * والإجماليات بتظهر تحت كل عمود وفي آخر صف — من غير ما يجمع بإيده.
 */
export function SizeMatrixGrid({ sizes, colors, values, onChange, disabled }: SizeMatrixGridProps) {
  const cells = colors.flatMap((color) =>
    sizes.map((size) => ({ size, color, qty: normalizeQty(values[`${size}|${color}`]) }))
  )
  const totals = matrixTotals(cells)

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-xs text-right border-collapse">
        <thead>
          <tr className="bg-surface-subtle text-text-muted">
            <th className="p-2 border-b border-border">المقاس</th>
            {colors.map((color) => (
              <th key={color} className="p-2 border-b border-border">
                {color}
              </th>
            ))}
            <th className="p-2 border-b border-border">إجمالي المقاس</th>
          </tr>
        </thead>
        <tbody>
          {sizes.map((size) => (
            <tr key={size} className="border-b border-border/40">
              <td className="p-2 font-semibold">{size}</td>
              {colors.map((color) => {
                const key = `${size}|${color}`
                return (
                  <td key={key} className="p-1">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      disabled={disabled}
                      value={values[key] ?? ''}
                      onChange={(e) => onChange(key, e.target.value)}
                      className="w-20 rounded border border-border bg-surface px-2 py-1 text-center tabular-nums"
                      aria-label={`${size} ${color}`}
                    />
                  </td>
                )
              })}
              <td className="p-2 font-bold tabular-nums">{totals.bySize[size] ?? 0}</td>
            </tr>
          ))}
          <tr className="bg-surface-subtle font-bold">
            <td className="p-2">إجمالي اللون</td>
            {colors.map((color) => (
              <td key={color} className="p-2 tabular-nums">
                {totals.byColor[color] ?? 0}
              </td>
            ))}
            <td className="p-2 tabular-nums">{totals.total}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
