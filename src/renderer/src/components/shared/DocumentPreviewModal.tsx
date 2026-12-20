import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileSpreadsheet, FileText, Printer, Save } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Modal } from '@renderer/components/ui/Modal'

export type DocumentKind =
  | 'production_order'
  | 'invoice'
  | 'quotation'
  | 'credit_note'
  | 'customer_statement'
  | 'job_card'
  | 'packing_list'
  | 'issue_voucher'

export interface DocumentChoice {
  kind: DocumentKind
  /** مفتاح الترجمة لاسم المستند في التاب. */
  labelKey: string
}

interface Props {
  open: boolean
  onClose: () => void
  kind: DocumentKind
  id: number
  title?: string
  /** مستندات الشاشة: لو اكتر من واحد بيظهر شريط اختيار فوق المعاينة. */
  choices?: DocumentChoice[]
}

/**
 * معاينة المستند قبل الطباعة أو التصدير (حل 26).
 * الشاشة بتحدد مستنداتها، والمستخدم بيختار ويطبع أو يحفظ PDF أو Word أو Excel —
 * كله من نفس البيانات اللي في المعاينة.
 */
export function DocumentPreviewModal({ open, onClose, kind, id, title, choices }: Props) {
  const { t } = useTranslation()
  const [html, setHtml] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<'pdf' | 'docx' | 'xlsx' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<DocumentKind>(kind)

  const activeKind = choices && choices.length > 0 ? selected : kind

  // كل ما يتفتح المودال بيرجع لأول مستند في الشاشة
  useEffect(() => {
    if (open) setSelected(kind)
  }, [open, kind])

  useEffect(() => {
    if (!open) {
      setHtml('')
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    window.api
      .previewDocument(activeKind, id)
      .then((res) => {
        if (cancelled) return
        setHtml(res.html)
        setError(null)
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
        setHtml('')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // activeKind مقصود: كل ما المستخدم يغيّر المستند بنجيب معاينته
  }, [open, id, kind, activeKind])

  async function save(format: 'pdf' | 'docx' | 'xlsx') {
    setBusy(format)
    try {
      await window.api.exportDocument(activeKind, id, format)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title ?? t('preview.title')}
      wide
    >
      {choices && choices.length > 1 && (
        <div className="flex flex-wrap gap-1 pb-3">
          {choices.map((choice) => (
            <Button
              key={choice.kind}
              type="button"
              size="sm"
              variant={choice.kind === activeKind ? 'primary' : 'secondary'}
              onClick={() => setSelected(choice.kind)}
            >
              {t(choice.labelKey)}
            </Button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <Button type="button" variant="secondary" disabled={!html} onClick={() => window.print()}>
          <Printer className="w-4 h-4 ml-1" />
          {t('preview.print')}
        </Button>
        <Button type="button" disabled={busy !== null} onClick={() => void save('pdf')}>
          <FileText className="w-4 h-4 ml-1" />
          {t('preview.savePdf')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void save('docx')}>
          <Save className="w-4 h-4 ml-1" />
          {t('preview.saveWord')}
        </Button>
        <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void save('xlsx')}>
          <FileSpreadsheet className="w-4 h-4 ml-1" />
          {t('preview.saveExcel')}
        </Button>
      </div>
      {error && <div className="text-danger text-xs pb-2">{error}</div>}
      {loading && <div className="text-text-muted text-xs">{t('app.loading')}</div>}
      <iframe
        title="document-preview"
        srcDoc={html}
        className="w-full h-[65vh] rounded-lg border border-border bg-white"
      />
    </Modal>
  )
}
