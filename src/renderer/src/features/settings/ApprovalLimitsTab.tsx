import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

const ROLES = ['admin', 'manager', 'accountant', 'storekeeper', 'operator'] as const

const ROLE_LABELS: Record<string, string> = {
  admin: 'مدير عام / مالك',
  manager: 'مدير',
  accountant: 'محاسب',
  storekeeper: 'أمين مخزن',
  operator: 'مشغّل'
}

/**
 * حدود الموافقة على الخصم (حل 30).
 * كل دور له حد بالمبلغ وحد بالنسبة، والأقل بينهم هو اللي يوقف الخصم.
 * الحد صفر = مفيش خصم مسموح للدور ده لحد ما المالك يحدده.
 */
export function ApprovalLimitsTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const qc = useQueryClient()
  const [drafts, setDrafts] = useState<Record<string, { amount: string; pct: string }>>({})

  const limitsQ = useQuery({
    queryKey: ['approval-limits'],
    queryFn: () => window.api.listApprovalLimits()
  })

  const saveM = useMutation({
    mutationFn: (input: { role: string; maxDiscountAmountEgp: number; maxDiscountPct: number }) =>
      window.api.setApprovalLimit(input),
    onSuccess: async () => {
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['approval-limits'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : t('common.error'))
  })

  const rows = ROLES.map((role) => {
    const saved = (limitsQ.data ?? []).find((row) => row.role === role)
    return {
      role,
      savedAmount: saved?.maxDiscountAmountEgp ?? 0,
      savedPct: saved?.maxDiscountPct ?? 0
    }
  })

  return (
    <Section title={t('approvals.title')} description={t('approvals.subtitle')}>
      <div className="mb-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-text">
        {t('approvals.zeroWarning')}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="p-2">{t('approvals.role')}</th>
              <th className="p-2">{t('approvals.maxAmount')}</th>
              <th className="p-2">{t('approvals.maxPct')}</th>
              <th className="p-2">{t('approvals.savedAt')}</th>
              <th className="p-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const draft = drafts[row.role] ?? {
                amount: String(row.savedAmount),
                pct: String(row.savedPct)
              }
              const saved = (limitsQ.data ?? []).find((r) => r.role === row.role)
              return (
                <tr key={row.role} className="border-b border-border/40">
                  <td className="p-2 font-semibold">{ROLE_LABELS[row.role] ?? row.role}</td>
                  <td className="p-2">
                    <Input
                      type="number"
                      min={0}
                      value={draft.amount}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [row.role]: { ...draft, amount: e.target.value }
                        }))
                      }
                    />
                  </td>
                  <td className="p-2">
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={draft.pct}
                      onChange={(e) =>
                        setDrafts((prev) => ({
                          ...prev,
                          [row.role]: { ...draft, pct: e.target.value }
                        }))
                      }
                    />
                  </td>
                  <td className="p-2 text-text-muted">
                    {saved ? saved.updatedAt.slice(0, 10) : '—'}
                  </td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      type="button"
                      disabled={saveM.isPending}
                      onClick={() =>
                        saveM.mutate({
                          role: row.role,
                          maxDiscountAmountEgp: Number(draft.amount) || 0,
                          maxDiscountPct: Number(draft.pct) || 0
                        })
                      }
                    >
                      {t('common.save')}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
