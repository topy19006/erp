import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileCheck2, Upload } from 'lucide-react'
import { Badge } from '@renderer/components/ui/Feedback'
import { Button } from '@renderer/components/ui/Button'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * Tech Pack (حل 18): ملف التصميم كنسخة جوّه البرنامج ببصمة، وموافقتين منفصلتين —
 * موافقة العميل وموافقة الإنتاج — وكل واحدة بتسجل مين وامتى وعلى أي نسخة.
 */
export function TechPackPanel({ orderId }: { orderId: number }) {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const qc = useQueryClient()

  const approvalsQ = useQuery({
    queryKey: ['tech-pack', orderId],
    queryFn: () => window.api.listTechPackApprovals(orderId)
  })

  const attachM = useMutation({
    mutationFn: () => window.api.attachTechPack(orderId),
    onSuccess: async (res) => {
      if (!res.canceled) {
        pushToast('success', t('techPack.attached'))
        await qc.invalidateQueries({ queryKey: ['tech-pack', orderId] })
      }
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : t('common.error'))
  })

  const approveM = useMutation({
    mutationFn: (kind: 'customer' | 'production') => window.api.approveTechPack(orderId, kind),
    onSuccess: async () => {
      pushToast('success', t('techPack.approved'))
      await qc.invalidateQueries({ queryKey: ['tech-pack', orderId] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : t('common.error'))
  })

  const approvals = approvalsQ.data ?? []
  const customer = approvals.find((a) => a.kind === 'customer')
  const production = approvals.find((a) => a.kind === 'production')

  return (
    <Section
      title={t('techPack.title')}
      description={t('techPack.subtitle')}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            type="button"
            disabled={attachM.isPending}
            onClick={() => attachM.mutate()}
          >
            <Upload className="w-3.5 h-3.5 ml-1" />
            {t('techPack.attach')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            type="button"
            disabled={approveM.isPending}
            onClick={() => approveM.mutate('customer')}
          >
            <FileCheck2 className="w-3.5 h-3.5 ml-1" />
            {t('techPack.approveCustomer')}
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={approveM.isPending}
            onClick={() => approveM.mutate('production')}
          >
            <FileCheck2 className="w-3.5 h-3.5 ml-1" />
            {t('techPack.approveProduction')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap gap-2 mb-3">
        <Badge tone={customer ? 'success' : 'warning'}>
          {customer ? t('techPack.customerDone') : t('techPack.customerMissing')}
        </Badge>
        <Badge tone={production ? 'success' : 'warning'}>
          {production ? t('techPack.productionDone') : t('techPack.productionMissing')}
        </Badge>
      </div>

      {approvals.length === 0 ? (
        <p className="text-xs text-text-muted">{t('techPack.empty')}</p>
      ) : (
        <ul className="text-xs space-y-1">
          {approvals.map((approval) => (
            <li key={approval.id} className="border-b border-border/40 pb-1">
              <span className="font-semibold">
                {approval.kind === 'customer' ? t('techPack.customer') : t('techPack.production')}
              </span>
              {' — '}
              {approval.approvedByName} · {approval.approvedAt.slice(0, 16).replace('T', ' ')}
              <span className="text-text-muted font-mono text-[10px]" dir="ltr">
                {' '}
                · {approval.fileHash.slice(0, 12)}
              </span>
              {approval.note ? <span className="text-text-muted"> · {approval.note}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
