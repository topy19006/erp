/**
 * قراءة الجدول المعروض على الشاشة كبيانات قابلة للتصدير.
 * بنختار أكبر جدول في الصفحة (الأكثر صفوفاً) عشان نصدّر اللي المستخدم شايفه بالظبط،
 * والأعمدة بتتاخد من رأس الجدول نفسه، فاللي بيتصدّر هو نفسه اللي على الشاشة.
 */
export interface DatasetShape {
  columns: string[]
  rows: string[][]
}

function cellText(cell: Element): string {
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim()
}

export function readVisibleTable(): DatasetShape | null {
  const tables = [...document.querySelectorAll('table')]
  if (tables.length === 0) return null
  const scored = tables
    .map((table) => {
      const bodyRows = [...table.querySelectorAll('tbody tr')].filter(
        (row) => row.querySelectorAll('td').length > 0
      )
      return { table, bodyRows }
    })
    .sort((a, b) => b.bodyRows.length - a.bodyRows.length)
  const best = scored[0]
  if (!best || best.bodyRows.length === 0) return null

  const headRow =
    best.table.querySelector('thead tr') ?? best.table.querySelector('tr')
  const columns = headRow
    ? [...headRow.querySelectorAll('th,td')].map(cellText).filter((label) => label.length > 0)
    : []
  if (columns.length === 0) return null
  const rows = best.bodyRows.map((row) => [...row.querySelectorAll('td')].map(cellText))
  return { columns, rows }
}

/** بيانات صفحة مش جدول: قائمة مفتاح/قيمة من الكروت الظاهرة. */
export function readKeyValueCards(): DatasetShape | null {
  const cards = [...document.querySelectorAll('[data-kpi], .kpi, .stat-card')]
  if (cards.length === 0) return null
  const rows = cards.map((card) => [cellText(card), '']).filter((row) => (row[0] ?? '').length > 0)
  if (rows.length === 0) return null
  return { columns: ['البند', 'القيمة'], rows }
}

/**
 * بديل للشاشات اللي مش جداول (كروت/بطاقات): بنجمع أي عنصر فيه عنوان وقيمة
 * جنب بعضه، ولو مفيش بنصدّر نص الصفحة سطر لكل بند — عشان التصدير مايطلعش فاضي أبدًا.
 */
export function readFallbackDataset(): DatasetShape {
  const pairs: string[][] = []
  const candidates = [...document.querySelectorAll('div,li,section')].slice(0, 400)
  for (const el of candidates) {
    if (el.children.length !== 2) continue
    const a = el.children[0]
    const b = el.children[1]
    if (!a || !b) continue
    const label = (a.textContent ?? '').replace(/\s+/g, ' ').trim()
    const value = (b.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!label || !value) continue
    if (label.length > 60 || value.length > 120) continue
    if (a.children.length > 0 || b.children.length > 0) continue
    pairs.push([label, value])
  }
  if (pairs.length > 0) return { columns: ['البند', 'القيمة'], rows: pairs.slice(0, 300) }

  const main = document.querySelector('main') ?? document.body
  const lines = (main.textContent ?? '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 1)
    .slice(0, 300)
  return { columns: ['البيان'], rows: lines.map((line) => [line]) }
}
