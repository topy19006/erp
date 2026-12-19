import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Printer, Save } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Modal } from '@renderer/components/ui/Modal'

export type DocumentKind =
  | 'production_order'
  | 'invoice'
  | 'quotation'
  | 'credit_note'
  | 'customer_statement'

interface Props {
  open: boolean
  onClose: () => void
  kind: DocumentKind
  id: number
  title?: string
}

/**
 * معاينة المستند قبل الطباعة أو التصدير.
 * بتعرض نفس HTML اللي بيطلع منه PDF، وفيه أزرار طباعة وحفظ PDF وWord.
 */
export function DocumentPreviewModal({ open, onClose, kind, id, title }: Props) {
  const { t } = useTranslation()
  const [html, setHtml] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState<'pdf' | 'docx' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  if (open && !loaded && !loading) {
    setLoading(true)
    void window.api
      .previewDocument(kind, id)
      .then((res) => {
        setHtml(res.html)
        setError(null)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => {
        setLoading(false)
        setLoaded(true)
      })
  }
  if (!open && loaded) {
    setLoaded(false)
    setHtml('')
  }

  async function save(format: 'pdf' | 'docx') {
    setBusy(format)
    try {
      await window.api.exportDocument(kind, id, format)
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
