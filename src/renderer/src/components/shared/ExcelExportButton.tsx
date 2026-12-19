import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDown } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { useToastStore } from '@renderer/components/ui/Toast'

type TableKind = 'invoices' | 'production_orders' | 'cost_materials' | 'customers' | 'cost_sheet'

/** زر تصدير جدول الشاشة لملف Excel (.xlsx) — نفس البيانات المعروضة. */
export function ExcelExportButton({
  kind,
  id,
  label
}: {
  kind: TableKind
  id?: number
  label?: string
}) {
  const { t } = useTranslation()
  const push = useToastStore((s) => s.push)
  const [busy, setBusy] = useState(false)

  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          const res = await window.api.exportTableXlsx(kind, id)
          if (!res.canceled) push('success', t('export.done'))
        } catch (err) {
          push('error', err instanceof Error ? err.message : t('export.failed'))
        } finally {
          setBusy(false)
        }
      }}
    >
      <FileDown size={14} />
      <span>{label ?? t('export.excel')}</span>
    </Button>
  )
}
