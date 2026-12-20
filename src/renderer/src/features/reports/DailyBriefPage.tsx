import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileImage, FileText, Bell } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input } from '@renderer/components/ui/FormControls'
import { Card, Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

/**
 * الموجز اليومي (حل 25).
 *
 * صفحة واحدة فيها أوامر النهاردة والمحصّل والمتأخرات والتنبيهات، وبتطلع PDF
 * أو صورة واحدة جاهزة للإرسال. الرسم بيحصل جوه البرنامج نفسه.
 */

const DEPARTMENT_LABELS: Record<string, string> = {
  silk_screen: 'سلك سكرين',
  dtf: 'DTF',
  lc: 'قص ليزر',
  sewing_own: 'خياطة',
  sewing_cmt: 'خياطة (تشغيل للغير)'
}

const STATUS_LABELS: Record<string, string> = {
  new: 'جديد',
  in_progress: 'تحت التنفيذ',
  completed: 'منتهي',
  delivered: 'مسلّم',
  cancelled: 'ملغي'
}

export function DailyBriefPage() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [date, setDate] = useState(localIsoDate())
  const [exporting, setExporting] = useState<'pdf' | 'png' | null>(null)

  const briefQuery = useQuery({
    queryKey: ['daily-brief', date],
    queryFn: () => window.api.getDailyBrief({ date })
  })
  const brief = briefQuery.data

  const money = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })

  async function handleExport(format: 'pdf' | 'png') {
    setExporting(format)
    try {
      const res = await window.api.exportDailyBrief({ date, format })
      if (res.canceled) return
      pushToast('success', t('brief.saved', { path: res.filePath ?? '' }))
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setExporting(null)
    }
  }

  return (
    <div className="p-space-lg space-y-space-md">
      <PageHeader
        title={t('brief.title')}
        subtitle={t('brief.subtitle')}
        actions={
          <div className="flex items-center gap-space-sm">
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-label={t('brief.date')}
            />
            <Button
              variant="secondary"
              loading={exporting === 'pdf'}
              onClick={() => void handleExport('pdf')}
            >
              <FileText size={15} /> {t('brief.exportPdf')}
            </Button>
            <Button
              variant="accent"
              loading={exporting === 'png'}
              onClick={() => void handleExport('png')}
            >
              <FileImage size={15} /> {t('brief.exportImage')}
            </Button>
          </div>
        }
      />

      {briefQuery.isLoading ? <Card>{t('app.loading')}</Card> : null}

      {brief ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-space-sm">
            <Card>
              <div className="text-xs text-text-subtle">{t('brief.dueToday')}</div>
              <div className="text-xl font-semibold tabular-nums">{brief.ordersDueToday.length}</div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('brief.inProgress')}</div>
              <div className="text-xl font-semibold tabular-nums">{brief.ordersInProgress}</div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('brief.collected')}</div>
              <div className="text-xl font-semibold tabular-nums">
                {money.format(brief.collectedTotalEgp)}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('brief.receivables')}</div>
              <div className="text-xl font-semibold tabular-nums">
                {money.format(brief.totalReceivablesEgp)}
              </div>
            </Card>
          </div>

          <Section title={t('brief.ordersToday')}>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-border text-text-muted">
                    <th className="py-2 px-3">{t('brief.orderNumber')}</th>
                    <th className="py-2 px-3">{t('brief.customer')}</th>
                    <th className="py-2 px-3">{t('brief.department')}</th>
                    <th className="py-2 px-3">{t('brief.status')}</th>
                    <th className="py-2 px-3">{t('brief.qty')}</th>
                  </tr>
                </thead>
                <tbody>
                  {brief.ordersDueToday.map((order) => (
                    <tr key={order.orderNumber} className="border-b border-border/40">
                      <td className="py-2 px-3 font-mono">{order.orderNumber}</td>
                      <td className="py-2 px-3">{order.customerName}</td>
                      <td className="py-2 px-3">
                        {DEPARTMENT_LABELS[order.department] ?? order.department}
                      </td>
                      <td className="py-2 px-3">
                        {STATUS_LABELS[order.status] ?? order.status}
                      </td>
                      <td className="py-2 px-3 tabular-nums">{order.qty}</td>
                    </tr>
                  ))}
                  {brief.ordersDueToday.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-3 px-3 text-text-subtle">
                        {t('brief.noOrdersToday')}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Section>

          <Section title={t('brief.collectedToday')} description={t('brief.collectedHint')}>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-border text-text-muted">
                    <th className="py-2 px-3">{t('brief.source')}</th>
                    <th className="py-2 px-3">{t('brief.count')}</th>
                    <th className="py-2 px-3">{t('brief.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {brief.collections.map((line) => (
                    <tr key={line.source} className="border-b border-border/40">
                      <td className="py-2 px-3">{line.source}</td>
                      <td className="py-2 px-3 tabular-nums">{line.count}</td>
                      <td className="py-2 px-3 tabular-nums">{money.format(line.amountEgp)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2 px-3">{t('brief.total')}</td>
                    <td className="py-2 px-3 tabular-nums">
                      {brief.collections.reduce((s, c) => s + c.count, 0)}
                    </td>
                    <td className="py-2 px-3 tabular-nums">
                      {money.format(brief.collectedTotalEgp)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Section>

          <Section title={t('brief.overdue')}>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-border text-text-muted">
                    <th className="py-2 px-3">{t('brief.orderNumber')}</th>
                    <th className="py-2 px-3">{t('brief.customer')}</th>
                    <th className="py-2 px-3">{t('brief.dueDate')}</th>
                    <th className="py-2 px-3">{t('brief.daysLate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {brief.overdueOrders.map((order) => (
                    <tr key={order.orderNumber} className="border-b border-border/40">
                      <td className="py-2 px-3 font-mono">{order.orderNumber}</td>
                      <td className="py-2 px-3">{order.customerName}</td>
                      <td className="py-2 px-3 tabular-nums">{order.dueDate}</td>
                      <td className="py-2 px-3 tabular-nums">
                        <Badge tone="danger">{order.daysLate}</Badge>
                      </td>
                    </tr>
                  ))}
                  {brief.overdueOrders.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-3 px-3 text-text-subtle">
                        {t('brief.noOverdueOrders')}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {brief.overdueInvoices.length > 0 ? (
              <div className="overflow-x-auto text-xs mt-space-sm">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="border-b border-border text-text-muted">
                      <th className="py-2 px-3">{t('brief.invoiceNumber')}</th>
                      <th className="py-2 px-3">{t('brief.customer')}</th>
                      <th className="py-2 px-3">{t('brief.dueDate')}</th>
                      <th className="py-2 px-3">{t('brief.remaining')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {brief.overdueInvoices.map((invoice) => (
                      <tr key={invoice.invoiceNumber} className="border-b border-border/40">
                        <td className="py-2 px-3 font-mono">{invoice.invoiceNumber}</td>
                        <td className="py-2 px-3">{invoice.customerName}</td>
                        <td className="py-2 px-3 tabular-nums">{invoice.dueDate}</td>
                        <td className="py-2 px-3 tabular-nums">
                          {money.format(invoice.remainingEgp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Section>

          <Section title={t('brief.alerts')} icon={<Bell size={16} />}>
            {brief.alerts.length === 0 ? (
              <p className="text-sm text-text-subtle">{t('brief.noAlerts')}</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {brief.alerts.map((alert) => (
                  <li key={alert.id} className="flex items-center gap-space-sm">
                    <Badge tone={alert.severity === 'danger' ? 'danger' : 'warning'}>
                      {alert.type === 'overdue_order'
                        ? t('brief.alertOrder')
                        : alert.type === 'low_stock'
                          ? t('brief.alertStock')
                          : t('brief.alertInvoice')}
                    </Badge>
                    <span className="font-semibold">{alert.title}</span>
                    <span className="text-text-subtle">{alert.subtitle}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      ) : null}
    </div>
  )
}
