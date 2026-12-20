import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileSpreadsheet, Upload } from 'lucide-react'
import type { ExcelImportKind, ExcelImportPreviewDto } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { Select } from '@renderer/components/ui/FormControls'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { arabicCount } from '@renderer/lib/plural'

const KINDS: ExcelImportKind[] = ['parties', 'items', 'opening_balances']

/**
 * استيراد من Excel على مرحلتين: معاينة بتحقق لكل صف وما بتكتبش حاجة،
 * وبعد ما المستخدم يشوف الأخطاء بيأكد الاستيراد للصفوف السليمة بس.
 */
export function ImportExcelTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [kind, setKind] = useState<ExcelImportKind>('parties')
  const [preview, setPreview] = useState<ExcelImportPreviewDto | null>(null)
  const [busy, setBusy] = useState(false)

  async function handlePreview(): Promise<void> {
    setBusy(true)
    try {
      const res = await window.api.previewExcelImport(kind)
      setPreview(res)
      if (!res) return
      pushToast(
        res.validCount > 0 ? 'success' : 'error',
        t('ops.importPreviewDone', { valid: res.validCount, total: res.totalRows })
      )
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCommit(): Promise<void> {
    if (!preview) return
    setBusy(true)
    try {
      const res = await window.api.commitExcelImport(preview.kind, {
        parties: preview.parties,
        items: preview.items,
        openingBalances: preview.openingBalances
      })
      pushToast(
        res.importedCount > 0 ? 'success' : 'error',
        t('ops.importCommitted', { count: res.importedCount })
      )
      if (res.errors.length > 0) {
        setPreview({ ...preview, errors: res.errors })
      } else {
        setPreview(null)
      }
      await qc.invalidateQueries({ queryKey: ['settings'] })
      await qc.invalidateQueries({ queryKey: ['parties'] })
      await qc.invalidateQueries({ queryKey: ['items'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      title={t('ops.importTitle')}
      description={t('ops.importHint')}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={kind} onChange={(e) => setKind(e.target.value as ExcelImportKind)} className="min-w-48">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`ops.importKinds.${k}`)}
              </option>
            ))}
          </Select>
          <Button size="sm" type="button" loading={busy} onClick={() => void handlePreview()}>
            <Upload size={14} />
            <span>{t('ops.pickImportFile')}</span>
          </Button>
          {preview && preview.validCount > 0 && (
            <Button size="sm" variant="secondary" type="button" loading={busy} onClick={() => void handleCommit()}>
              <FileSpreadsheet size={14} />
              <span>{t('ops.commitImport', { count: preview.validCount })}</span>
            </Button>
          )}
        </div>
      }
    >
      <div className="text-xs text-text-muted mb-3 space-y-1">
        <p>{t(`ops.importColumns.${kind}`)}</p>
      </div>

      {preview && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge tone="neutral">{preview.fileName}</StatusBadge>
            <StatusBadge tone="neutral">
              {preview.totalRows}{' '}
              {arabicCount(preview.totalRows, {
                one: 'صف في الملف',
                two: 'صفان في الملف',
                few: 'صفوف في الملف',
                many: 'صفًا في الملف'
              })}
            </StatusBadge>
            <StatusBadge tone={preview.validCount > 0 ? 'success' : 'danger'}>
              {preview.validCount}{' '}
              {arabicCount(preview.validCount, {
                one: 'صف سليم',
                two: 'صفان سليمان',
                few: 'صفوف سليمة',
                many: 'صفًا سليمًا'
              })}
            </StatusBadge>
            <StatusBadge tone={preview.errors.length > 0 ? 'warning' : 'neutral'}>
              {preview.errors.length}{' '}
              {arabicCount(preview.errors.length, {
                one: 'صف فيه خطأ',
                two: 'صفان فيهما خطأ',
                few: 'صفوف فيها أخطاء',
                many: 'صفًا فيه خطأ'
              })}
            </StatusBadge>
          </div>

          {preview.errors.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-border max-h-64">
              <table className="w-full text-sm">
                <thead className="bg-surface-subtle text-xs text-text-muted">
                  <tr>
                    <th className="text-right p-2">{t('ops.rowNumber')}</th>
                    <th className="text-right p-2">{t('ops.recordLabel')}</th>
                    <th className="text-right p-2">{t('ops.errorReason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.errors.map((err, idx) => (
                    <tr key={`${err.rowIndex}-${idx}`} className="border-t border-border">
                      <td className="p-2">{err.rowIndex}</td>
                      <td className="p-2 font-semibold">{err.label}</td>
                      <td className="p-2 text-rose-600">{err.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Section>
  )
}
