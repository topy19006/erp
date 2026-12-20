import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Copy, FileText, MessageCircle } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'
import { useErrorText } from '@renderer/lib/errors'

/**
 * مشاركة أمر/عرض سعر السلك سكرين على واتساب (حل 30).
 *
 * الرسالة بتتكوّب من الأمر نفسه (الكمية، سعر القطعة، الإجمالي، الميعاد) وبتقدر
 * تعدّلها قبل الإرسال. واتساب مش بياخد مرفقات من رابط، فزرار الـPDF بيصدّر
 * أمر التشغيل ويفتح مجلده، وبعدها بيفتح المحادثة عشان ترفق الملف.
 */
export function SilkShareModal({
  orderId,
  onClose
}: {
  orderId: number | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const errorText = useErrorText()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)

  const shareQ = useQuery({
    queryKey: ['silk-share', orderId],
    enabled: orderId !== null && orderId > 0,
    queryFn: () => window.api.buildSilkOrderShareMessage(orderId!)
  })

  useEffect(() => {
    if (shareQ.data) setText(shareQ.data.text)
  }, [shareQ.data])

  const share = shareQ.data

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      pushToast('success', t('silkscreen.shareCopied'))
    } catch (err) {
      pushToast('error', errorText(err))
    }
  }

  const openWhatsApp = async (mode: 'message' | 'pdf') => {
    if (orderId === null) return
    setBusy(true)
    try {
      const res = await window.api.shareSilkOrderWhatsApp({ orderId, mode, text })
      if (res.canceled) return
      if (!res.opened) {
        pushToast('warning', t('silkscreen.shareNoPhone'))
        return
      }
      pushToast('success', mode === 'pdf' ? t('silkscreen.sharePdfSaved') : t('silkscreen.shareOpened'))
      if (mode === 'message') onClose()
    } catch (err) {
      pushToast('error', errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={orderId !== null && orderId > 0}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('silkscreen.shareTitle')}
      description={share ? `${share.orderNumber} — ${share.customerName}` : undefined}
    >
      <div className="flex flex-col gap-3">
        {!share ? (
          <p className="text-xs text-text-subtle">{t('common.loading')}</p>
        ) : (
          <>
            {!share.phone && (
              <p className="text-xs text-warning">{t('silkscreen.shareNoPhone')}</p>
            )}
            <label className="text-xs font-semibold text-text-muted" htmlFor="silk-share-text">
              {t('silkscreen.shareMessageLabel')}
            </label>
            <textarea
              id="silk-share-text"
              dir="rtl"
              rows={9}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded-xl border border-border-strong bg-surface p-3 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('common.close')}
              </Button>
              <Button type="button" variant="secondary" onClick={() => void handleCopy()}>
                <Copy size={14} />
                {t('silkscreen.shareCopy')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                loading={busy}
                onClick={() => void openWhatsApp('pdf')}
              >
                <FileText size={14} />
                {t('silkscreen.sharePdf')}
              </Button>
              <Button
                type="button"
                loading={busy}
                disabled={!share.phone}
                onClick={() => void openWhatsApp('message')}
              >
                <MessageCircle size={14} />
                {t('silkscreen.shareOpen')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
