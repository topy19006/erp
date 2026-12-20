import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Checkbox, Input } from '@renderer/components/ui/FormControls'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'
import { useErrorText } from '@renderer/lib/errors'
import { localIsoDate } from '@renderer/lib/format'

/**
 * تكرار أمر سلك سكرين من أمر قديم (حل 19).
 * العميل والتصميم والمقاسات والألوان والمواضع بتتنسخ من الأمر الأصلي، والكمية
 * وسعر القطعة زي ما هما — المستخدم بس بيحدد بداية الأمر الجديد وميعاده.
 */
export function SilkRepeatOrderModal({
  source,
  onClose,
  onCreated
}: {
  source: { id: number; orderNumber: string } | null
  onClose: () => void
  onCreated: (orderId: number) => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const errorText = useErrorText()

  const [startDate, setStartDate] = useState(localIsoDate())
  const [dueDate, setDueDate] = useState('')
  const [approveImmediately, setApproveImmediately] = useState(false)
  const [busy, setBusy] = useState(false)

  const handleCreate = async () => {
    if (!source) return
    setBusy(true)
    try {
      const created = await window.api.duplicateSilkOrder({
        sourceOrderId: source.id,
        startDate: startDate || undefined,
        dueDate: dueDate || undefined,
        approveImmediately
      })
      pushToast('success', t('silkscreen.repeatDone', { orderNumber: created.orderNumber }))
      await qc.invalidateQueries({ queryKey: ['silk-orders-v2'] })
      await qc.invalidateQueries({ queryKey: ['silk-orders-search'] })
      onCreated(created.id)
      onClose()
    } catch (err) {
      pushToast('error', errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={source !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('silkscreen.repeatTitle', { orderNumber: source?.orderNumber ?? '' })}
    >
      <div className="flex flex-col gap-3">
        <p className="text-xs text-text-muted">{t('silkscreen.repeatHint')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Input
            label={t('silkscreen.repeatStartDate')}
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <Input
            label={t('silkscreen.repeatDueDate')}
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>
        <Checkbox
          label={t('silkscreen.repeatApproveNow')}
          checked={approveImmediately}
          onChange={setApproveImmediately}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button type="button" loading={busy} onClick={() => void handleCreate()}>
            <Plus size={14} />
            {t('silkscreen.repeatConfirm')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
