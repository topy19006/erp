import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Archive, Eye } from 'lucide-react'
import { formatDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { NumberInput } from '@renderer/components/ui/FormControls'
import { EmptyState, ErrorState, PageSkeleton, StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useSettings } from '@renderer/lib/settings'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * أرشفة الأوامر القديمة المُسلَّمة: الأوامر اللي فات عليها الشهور المحددة
 * بتخرج من قوائم الشغل اليومية (الشاشات تفضل سريعة) وتفضل في التقارير،
 * وأي أمر مؤرشف يترجع بضغطة.
 */
export function ArchiveTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const settings = useSettings()
  const defaultMonths = settings.num('archive_after_months', 12)
  const [months, setMonths] = useState<number>(defaultMonths)
  const [busy, setBusy] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [unarchiveId, setUnarchiveId] = useState('')

  const previewQ = useQuery({
    queryKey: ['archive-preview', months],
    queryFn: () => window.api.previewArchiveOrders(months),
    enabled: showPreview
  })

  async function handleArchive(): Promise<void> {
    setBusy(true)
    try {
      const res = await window.api.archiveOrders(months)
      pushToast(
        res.archivedCount > 0 ? 'success' : 'info',
        t('ops.archiveDone', { count: res.archivedCount, date: res.cutoffDate })
      )
      await qc.invalidateQueries({ queryKey: ['archive-preview'] })
      await qc.invalidateQueries({ queryKey: ['production-orders'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleUnarchive(orderId: number): Promise<void> {
    try {
      await window.api.unarchiveOrder(orderId)
      pushToast('success', t('ops.unarchived'))
      setUnarchiveId('')
      await qc.invalidateQueries({ queryKey: ['archive-preview'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  const preview = previewQ.data

  return (
    <Section
      title={t('ops.archiveTitle')}
      description={t('ops.archiveHint')}
      actions={
        <div className="flex flex-wrap items-end gap-2">
          <NumberInput
            label={t('ops.archiveMonths')}
            value={months}
            min={1}
            max={120}
            onChange={(e) => setMonths(Number(e.target.value) || defaultMonths)}
            className="w-32"
          />
          <Button
            size="sm"
            variant="secondary"
            type="button"
            onClick={() => setShowPreview(true)}
          >
            <Eye size={14} />
            <span>{t('ops.previewArchive')}</span>
          </Button>
          <Button
            size="sm"
            type="button"
            loading={busy}
            disabled={!preview || preview.count === 0}
            onClick={() => void handleArchive()}
          >
            <Archive size={14} />
            <span>{t('ops.archiveNow')}</span>
          </Button>
        </div>
      }
    >
      {!showPreview ? (
        <p className="text-xs text-text-muted">{t('ops.archivePreviewPrompt')}</p>
      ) : previewQ.isLoading ? (
        <PageSkeleton />
      ) : previewQ.isError ? (
        <ErrorState onRetry={() => void previewQ.refetch()} />
      ) : !preview || preview.rows.length === 0 ? (
        <EmptyState
          title={t('ops.archiveNothing')}
          icon={<Archive size={18} />}
          description={t('ops.archiveNothingHint', { months })}
        />
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <StatusBadge tone="warning">{t('ops.archiveCandidates', { count: preview.count })}</StatusBadge>
            <StatusBadge tone="neutral">{t('ops.archiveCutoff', { date: preview.cutoffDate })}</StatusBadge>
            <StatusBadge tone="neutral">{t('ops.archivedTotal', { count: preview.archivedCount })}</StatusBadge>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border max-h-96">
            <table className="w-full text-sm">
              <thead className="bg-surface-subtle text-xs text-text-muted">
                <tr>
                  <th className="text-right p-2">{t('common.code')}</th>
                  <th className="text-right p-2">{t('ops.customer')}</th>
                  <th className="text-right p-2">{t('common.status')}</th>
                  <th className="text-right p-2">{t('ops.dueDate')}</th>
                  <th className="text-right p-2">{t('ops.qty')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.id} className="border-t border-border">
                    <td className="p-2 font-semibold">{row.orderNumber}</td>
                    <td className="p-2">{row.customerName}</td>
                    <td className="p-2 text-xs">{t(`productionStatus.${row.status}`, row.status)}</td>
                    <td className="p-2 text-xs"><span dir="ltr">{formatDate(row.dueDate)}</span></td>
                    <td className="p-2">{row.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.archivedCount > 0 && (
            <div className="pt-2 border-t border-border">
              <p className="text-[11px] text-text-muted mb-2">
                {t('ops.archiveRestoreHint', { count: preview.archivedCount })}
              </p>
              <div className="flex items-end gap-2">
                <NumberInput
                  label={t('ops.orderId')}
                  value={unarchiveId}
                  onChange={(e) => setUnarchiveId(e.target.value)}
                  className="w-32"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  type="button"
                  disabled={!unarchiveId}
                  onClick={() => void handleUnarchive(Number(unarchiveId))}
                >
                  {t('ops.unarchive')}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Section>
  )
}
