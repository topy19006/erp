import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileDown, Printer } from 'lucide-react'
import type { SilkTechnicianPrintSheetDto } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  orderId: number | null
}

export function SilkPrintPreviewModal({ open, onOpenChange, orderId }: Props) {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  const [html, setHtml] = useState('')
  const [data, setData] = useState<SilkTechnicianPrintSheetDto | null>(null)
  const [copies, setCopies] = useState('1')

  useEffect(() => {
    if (!open || !orderId) return
    void window.api
      .previewSilkTechSheet(orderId)
      .then((res) => {
        setData(res.data)
        setHtml(res.html)
        setCopies(String(res.data.copies || 1))
      })
      .catch((err) => {
        pushToast('error', err instanceof Error ? err.message : t('common.error'))
      })
  }, [open, orderId, pushToast, t])

  const handleSavePdf = async () => {
    if (!orderId) return
    try {
      const res = await window.api.printSilkTechSheetPdf(orderId, Math.max(1, Number(copies) || 1))
      if (!res.canceled) {
        pushToast('success', t('common.exportedOk'))
        onOpenChange(false)
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handlePrintBrowser = () => {
    iframeRef.current?.contentWindow?.print()
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t('silkscreen.techSheetPreviewTitle')} wide>
      <div className="flex flex-col gap-3">
        {data && data.missingWarnings.length > 0 && (
          <div className="sys-notice sys-notice-warn flex-col items-start">
            <span className="font-semibold">{t('silkscreen.missingFieldsWarningTitle')}</span>
            <div className="flex flex-wrap gap-1.5">
              {data.missingWarnings.map((w, i) => (
                <Badge key={i} tone="warning">
                  {w}
                </Badge>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-3 p-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle/60">
          <div className="w-32">
            <Input
              label={t('silkscreen.printCopiesLabel')}
              type="number"
              min={1}
              max={20}
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={handlePrintBrowser}>
              <Printer className="w-4 h-4 ml-1" />
              {t('silkscreen.printNowBtn')}
            </Button>
            <Button type="button" size="sm" onClick={handleSavePdf}>
              <FileDown className="w-4 h-4 ml-1" />
              {t('silkscreen.savePdfBtn')}
            </Button>
          </div>
        </div>

        <iframe
          ref={iframeRef}
          title="Tech Sheet Preview"
          srcDoc={html}
          className="w-full h-[540px] border border-border rounded-[var(--radius-control)] bg-surface shadow-sm"
        />
      </div>
    </Modal>
  )
}
