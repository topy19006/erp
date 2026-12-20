import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readFallbackDataset, readVisibleTable } from '@renderer/lib/tableDataset'

/**
 * أزرار تصدير موحّدة لأي شاشة: PDF و Excel (و Word اختياري).
 * بتصدّر الجدول الظاهر على الشاشة بنفس أعمدته وصفوفه، فالملف مطابق للعرض.
 */
export function ExportDatasetMenu({
  title,
  subtitle,
  withWord = false,
  getData
}: {
  title: string
  subtitle?: string
  withWord?: boolean
  getData?: () => { columns: string[]; rows: string[][] } | null
}): JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (format: 'pdf' | 'xlsx' | 'docx'): Promise<void> => {
    const data = getData ? getData() : (readVisibleTable() ?? readFallbackDataset())
    if (!data || data.rows.length === 0) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: { type: 'info', message: t('common.noDataToExport') }
        })
      )
      return
    }
    setBusy(format)
    try {
      const res = await window.api.exportDataset({
        title,
        subtitle,
        columns: data.columns,
        rows: data.rows,
        format
      })
      if (!res.canceled && res.filePath) {
        // إشعار بسيط: المستخدم لازم يعرف الملف راح فين
        window.dispatchEvent(
          new CustomEvent('app-toast', {
            detail: { type: 'success', message: `${t('common.exportedTo')}: ${res.filePath}` }
          })
        )
      }
    } catch (error) {
      window.dispatchEvent(
        new CustomEvent('app-toast', {
          detail: { type: 'error', message: error instanceof Error ? error.message : String(error) }
        })
      )
    } finally {
      setBusy(null)
    }
  }

  const btn =
    'rounded-lg border border-border px-3 py-1.5 text-[12.5px] font-semibold transition-colors hover:bg-surface-subtle disabled:opacity-50'

  return (
    <div className="flex items-center gap-2" data-export-menu>
      <button type="button" className={btn} disabled={busy !== null} onClick={() => void run('pdf')}>
        {busy === 'pdf' ? '…' : t('common.exportPdf')}
      </button>
      <button type="button" className={btn} disabled={busy !== null} onClick={() => void run('xlsx')}>
        {busy === 'xlsx' ? '…' : t('common.exportExcel')}
      </button>
      {withWord && (
        <button type="button" className={btn} disabled={busy !== null} onClick={() => void run('docx')}>
          {busy === 'docx' ? '…' : t('common.exportWord')}
        </button>
      )}
    </div>
  )
}
