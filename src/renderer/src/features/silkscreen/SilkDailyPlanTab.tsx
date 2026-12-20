import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Printer } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Badge, EmptyState } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatInt, localIsoDate } from '@renderer/lib/format'
import { silkPositionLabel } from '@shared/productionWorkflow'

const PRIORITY_LABEL: Record<string, string> = {
  critical: 'عاجل جدًا',
  urgent: 'عاجل',
  normal: 'عادي'
}

/**
 * خطة التشغيل اليومية (حل 22): ورقة واحدة لكل أوامر النهاردة — الأوامر والألوان
 * والشبلونات وجرامات الحبر والكمية. الطباعة بتطلع A4 بنفس رأس الشركة.
 */
export function SilkDailyPlanTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [workDate, setWorkDate] = useState(localIsoDate())
  const [printing, setPrinting] = useState(false)

  const planQ = useQuery({
    queryKey: ['silk-daily-plan', workDate],
    queryFn: () => window.api.getSilkDailyPlan({ workDate })
  })

  const plan = planQ.data

  const handlePrint = async () => {
    setPrinting(true)
    try {
      const res = await window.api.printSilkDailyPlan({ workDate })
      if (res.canceled) return
      pushToast('success', `اتحفظت خطة ${workDate} — ${res.orders ?? 0} أمر`)
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : 'تعذّر حفظ الخطة')
    } finally {
      setPrinting(false)
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.dailyPlanTitle')}>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t('silkscreen.dailyPlanDate')}
            type="date"
            value={workDate}
            onChange={(e) => setWorkDate(e.target.value)}
          />
          <Button onClick={handlePrint} disabled={printing || !plan || plan.orders.length === 0}>
            <Printer className="h-4 w-4" />
            {printing ? t('silkscreen.dailyPlanPrinting') : t('silkscreen.dailyPlanPrint')}
          </Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">{t('silkscreen.dailyPlanHint')}</p>
      </Section>

      {plan && plan.orders.length === 0 && (
        <EmptyState title={t('silkscreen.dailyPlanEmpty')} description={t('silkscreen.dailyPlanEmptyHint')} />
      )}

      {plan && plan.orders.length > 0 && (
        <>
          <Section title={t('silkscreen.dailyPlanSummary')}>
            <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
              <div>
                <div className="text-slate-500">{t('silkscreen.dailyPlanOrders')}</div>
                <div className="text-lg font-bold">{formatInt(plan.totals.orders)}</div>
              </div>
              <div>
                <div className="text-slate-500">{t('silkscreen.dailyPlanRemaining')}</div>
                <div className="text-lg font-bold">{formatInt(plan.totals.remainingQty)}</div>
              </div>
              <div>
                <div className="text-slate-500">{t('silkscreen.dailyPlanScreens')}</div>
                <div className="text-lg font-bold">{formatInt(plan.totals.screens)}</div>
              </div>
              <div>
                <div className="text-slate-500">{t('silkscreen.dailyPlanInk')}</div>
                <div className="text-lg font-bold">{formatInt(plan.totals.plannedInkG)} جم</div>
              </div>
            </div>
          </Section>

          {plan.orders.map((order, index) => (
            <Section
              key={order.orderId}
              title={`${index + 1}. ${order.orderNumber} — ${order.customerName}`}
            >
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                {order.priority !== 'normal' && (
                  <Badge tone="danger">{PRIORITY_LABEL[order.priority] ?? order.priority}</Badge>
                )}
                <span>
                  {t('silkscreen.dailyPlanDue')}: <span dir="ltr">{order.dueDate || '—'}</span>
                </span>
                <span>
                  {t('silkscreen.dailyPlanRemaining')}: {formatInt(order.remainingQty)} /{' '}
                  {formatInt(order.qty)}
                </span>
                {order.curingTempC > 0 && (
                  <span>
                    {t('silkscreen.dailyPlanCure')}: {order.curingTempC}° / {order.curingTimeSec}s
                  </span>
                )}
                {order.squeegeeNotes && <span>{order.squeegeeNotes}</span>}
              </div>
              {order.positions.length > 0 && (
                <p className="mb-2 text-xs text-slate-500">
                  {t('silkscreen.dailyPlanPositions')}:{' '}
                  {order.positions.map(silkPositionLabel).join(' / ')}
                </p>
              )}
              {order.colors.length === 0 ? (
                <p className="text-xs text-amber-700">{t('silkscreen.dailyPlanNoColors')}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-right text-xs text-slate-500">
                      <th className="py-1">{t('silkscreen.dailyPlanColor')}</th>
                      <th className="py-1">{t('silkscreen.dailyPlanInkType')}</th>
                      <th className="py-1">{t('silkscreen.dailyPlanScreen')}</th>
                      <th className="py-1">{t('silkscreen.dailyPlanMesh')}</th>
                      <th className="py-1">{t('silkscreen.dailyPlanInkGrams')}</th>
                      <th className="py-1">{t('silkscreen.dailyPlanFlash')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.colors.map((color, colorIndex) => (
                      <tr key={`${order.orderId}-${colorIndex}`} className="border-b last:border-0">
                        <td className="py-1">
                          <span
                            className="ml-1 inline-block h-3 w-3 rounded-sm border"
                            style={{ backgroundColor: color.hexCode }}
                          />
                          {color.isUnderbase ? `(تحتية) ${color.colorName}` : color.colorName}
                        </td>
                        <td className="py-1">{color.inkTypeName || '—'}</td>
                        <td className="py-1">{color.screenCode || '—'}</td>
                        <td className="py-1">{color.meshCount}</td>
                        <td className="py-1">{color.plannedInkG}</td>
                        <td className="py-1">{color.flashAfter ? '✔' : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {order.notes.length > 0 && (
                <p className="mt-2 text-xs text-slate-500">{order.notes.join(' · ')}</p>
              )}
            </Section>
          ))}
        </>
      )}
    </div>
  )
}
