import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, PackageSearch } from 'lucide-react'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Card, Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { localIsoDate } from '@renderer/lib/format'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/**
 * شاشة توقع احتياج السلك سكرين (حل 24).
 *
 * الأرقام كلها من محرك التكلفة نفسه ومن رصيد المخزون: احتياج الحبر لكل نوع،
 * عدد الشبلونات والأفلام لكل مقاس شبكة، ومقارنة الاحتياج بالرصيد عشان النقص
 * يبان قبل ما التشغيل يبدأ مش في نصه.
 */

const HORIZON_OPTIONS = [7, 14, 30]

function statusBadge(status: string, t: (k: string) => string) {
  if (status === 'short') return <Badge tone="danger">{t('forecast.statusShort')}</Badge>
  if (status === 'ok') return <Badge tone="success">{t('forecast.statusOk')}</Badge>
  return <Badge tone="warning">{t('forecast.statusUnknown')}</Badge>
}

export function MaterialForecastPage() {
  const { t } = useTranslation()
  const [days, setDays] = useState(7)
  const [fromDate, setFromDate] = useState(localIsoDate())

  const forecastQuery = useQuery({
    queryKey: ['silk-material-forecast', fromDate, days],
    queryFn: () => window.api.getSilkMaterialForecast({ fromDate, days })
  })

  const forecast = forecastQuery.data
  const numberFmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

  return (
    <div className="p-space-lg space-y-space-md">
      <PageHeader
        title={t('forecast.title')}
        subtitle={t('forecast.subtitle')}
        actions={
          <div className="flex items-center gap-space-sm">
            <Select
              value={String(days)}
              onChange={(e) => setDays(Number(e.target.value))}
              aria-label={t('forecast.horizon')}
            >
              {HORIZON_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {t('forecast.horizonDays', { days: d })}
                </option>
              ))}
            </Select>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label={t('forecast.fromDate')}
            />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('forecast.title')} />
      </div>
          </div>
        }
      />

      {forecastQuery.isLoading ? <Card>{t('app.loading')}</Card> : null}

      {forecast ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-space-sm">
            <Card>
              <div className="text-xs text-text-subtle">{t('forecast.ordersCount')}</div>
              <div className="text-xl font-semibold tabular-nums">{forecast.orders.length}</div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('forecast.remainingPieces')}</div>
              <div className="text-xl font-semibold tabular-nums">
                {numberFmt.format(forecast.totals.remainingPieces)}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('forecast.inkNeedKg')}</div>
              <div className="text-xl font-semibold tabular-nums">
                {numberFmt.format(forecast.totals.inkNeedKg)}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('forecast.inkShortfallKg')}</div>
              <div className="text-xl font-semibold tabular-nums text-danger">
                {numberFmt.format(forecast.totals.inkShortfallKg)}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-text-subtle">{t('forecast.screensAndFilms')}</div>
              <div className="text-xl font-semibold tabular-nums">
                <span dir="ltr">{forecast.totals.newScreens} / {forecast.totals.films}</span>
              </div>
            </Card>
          </div>

          <Section
            title={t('forecast.inkSection')}
            description={t('forecast.inkHint')}
            icon={<PackageSearch size={16} />}
          >
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="py-2 px-3">{t('forecast.inkType')}</th>
                  <th>{t('forecast.needKg')}</th>
                  <th>{t('forecast.balanceKg')}</th>
                  <th>{t('forecast.shortfallKg')}</th>
                  <th>{t('forecast.ordersCount')}</th>
                  <th>{t('forecast.status')}</th>
                </tr>
              </thead>
              <tbody>
                {forecast.inks.map((ink) => (
                  <tr key={`${ink.inkTypeId ?? 'none'}-${ink.inkTypeName}`}>
                    <td>{ink.inkTypeName}</td>
                    <td className="tabular-nums">{numberFmt.format(ink.needKg)}</td>
                    <td className="tabular-nums">
                      {ink.balanceKg === null ? t('forecast.unknown') : numberFmt.format(ink.balanceKg)}
                    </td>
                    <td className="tabular-nums">
                      {ink.shortfallKg === null
                        ? t('forecast.unknown')
                        : numberFmt.format(ink.shortfallKg)}
                    </td>
                    <td className="tabular-nums">{ink.ordersCount}</td>
                    <td>{statusBadge(ink.status, t)}</td>
                  </tr>
                ))}
                {forecast.inks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-text-subtle">
                      {t('forecast.noInk')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            </div>
          </Section>

          <Section title={t('forecast.screenSection')} description={t('forecast.screenHint')}>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="py-2 px-3">{t('forecast.mesh')}</th>
                  <th>{t('forecast.newScreens')}</th>
                  <th>{t('forecast.films')}</th>
                  <th>{t('forecast.reusable')}</th>
                </tr>
              </thead>
              <tbody>
                {forecast.screens.map((screen) => (
                  <tr key={screen.meshCount}>
                    <td className="tabular-nums">{screen.meshCount}</td>
                    <td className="tabular-nums">{screen.newScreens}</td>
                    <td className="tabular-nums">{screen.films}</td>
                    <td className="tabular-nums">{screen.activeReusable}</td>
                  </tr>
                ))}
                {forecast.screens.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-text-subtle">
                      {t('forecast.noScreens')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            </div>
          </Section>

          <Section title={t('forecast.ordersSection')} description={t('forecast.ordersHint')}>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-border text-text-muted">
                  <th className="py-2 px-3">{t('forecast.orderNumber')}</th>
                  <th>{t('forecast.customer')}</th>
                  <th>{t('forecast.dueDate')}</th>
                  <th>{t('forecast.qty')}</th>
                  <th>{t('forecast.remaining')}</th>
                  <th>{t('forecast.colors')}</th>
                </tr>
              </thead>
              <tbody>
                {forecast.orders.map((order) => (
                  <tr key={order.productionOrderId}>
                    <td>{order.orderNumber}</td>
                    <td>{order.customerName}</td>
                    <td className="tabular-nums">
                      {order.dueDate}{' '}
                      {order.isOverdue ? <Badge tone="danger">{t('forecast.overdue')}</Badge> : null}
                    </td>
                    <td className="tabular-nums">{order.qty}</td>
                    <td className="tabular-nums">{order.remainingQty}</td>
                    <td className="tabular-nums">{order.colorCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </Section>

          {forecast.warnings.length > 0 ? (
            <Section title={t('forecast.warnings')} icon={<AlertTriangle size={16} />}>
              <ul className="list-disc ps-5 space-y-1 text-sm">
                {forecast.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
