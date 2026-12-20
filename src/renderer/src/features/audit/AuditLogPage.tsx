import { Fragment, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronLeft, FileSpreadsheet, RefreshCw, Search, ShieldAlert } from 'lucide-react'
import type {
  AuditEventDto,
  AuditViewFilters,
  AuditViewResultDto
} from '@main/modules/system/auditView'
import { Badge } from '@renderer/components/ui/Feedback'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatDateTime } from '@renderer/lib/format'

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString().slice(0, 10)
}

export function AuditLogPage() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)

  const [fromDate, setFromDate] = useState(isoDaysAgo(7))
  const [toDate, setToDate] = useState(new Date().toISOString().slice(0, 10))
  const [userId, setUserId] = useState(0)
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(150)
  const [expanded, setExpanded] = useState<string | null>(null)

  const filters: AuditViewFilters = useMemo(
    () => ({
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      userId: userId || undefined,
      category: (category || undefined) as AuditViewFilters['category'],
      search: search.trim() || undefined,
      limit
    }),
    [fromDate, toDate, userId, category, search, limit]
  )

  const viewQ = useQuery({
    queryKey: ['audit-view', filters],
    queryFn: () => window.api.getAuditView(filters)
  })

  const data: AuditViewResultDto | undefined = viewQ.data

  async function handleExport() {
    try {
      const res = await window.api.exportAuditView(filters)
      if (!res.canceled && res.filePath) {
        pushToast('success', t('audit.exportedOk', { path: res.filePath }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('audit.title')}
        subtitle={t('audit.subtitle')}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => void viewQ.refetch()}>
              <RefreshCw size={14} />
              {t('audit.refresh')}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleExport()}>
              <FileSpreadsheet size={14} />
              {t('audit.export')}
            </Button>
          </div>
        }
      />

      <Section title={t('audit.filters')} hint={t('audit.filtersHint')}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Input
            label={t('audit.fromDate')}
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            label={t('audit.toDate')}
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
          <Select
            label={t('audit.user')}
            value={userId}
            onChange={(e) => setUserId(Number(e.target.value))}
          >
            <option value={0}>{t('audit.allUsers')}</option>
            {(data?.users ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.username})
              </option>
            ))}
          </Select>
          <Select
            label={t('audit.type')}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t('audit.allTypes')}</option>
            {(data?.categories ?? []).map((c) => (
              <option key={c.key} value={c.key}>
                {c.labelAr} ({c.count})
              </option>
            ))}
          </Select>
          <Input
            label={t('audit.searchLabel')}
            value={search}
            placeholder={t('audit.searchPlaceholder')}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCategory('')}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
              category === ''
                ? 'border-primary bg-primary-container text-on-primary-container'
                : 'border-border bg-surface text-text-muted hover:bg-surface-subtle'
            }`}
          >
            {t('audit.allTypes')}
            <span className="tabular-nums opacity-70">{data?.total ?? 0}</span>
          </button>
          {(data?.categories ?? [])
            .filter((c) => c.count > 0)
            .map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategory(c.key)}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                  category === c.key
                    ? 'border-primary bg-primary-container text-on-primary-container'
                    : 'border-border bg-surface text-text-muted hover:bg-surface-subtle'
                }`}
              >
                {c.labelAr}
                <span className="tabular-nums opacity-70">{c.count}</span>
              </button>
            ))}
        </div>
      </Section>

      <Section
        title={t('audit.eventsTitle', { count: data?.total ?? 0 })}
        hint={t('audit.eventsHint')}
      >
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-[13px] text-right border-collapse">
            <thead>
              <tr className="bg-surface-subtle text-text-muted border-b border-border">
                <th className="p-2 w-8" />
                <th className="p-2">{t('audit.colTime')}</th>
                <th className="p-2">{t('audit.colUser')}</th>
                <th className="p-2">{t('audit.colType')}</th>
                <th className="p-2">{t('audit.colEvent')}</th>
                <th className="p-2">{t('audit.colChanges')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(data?.rows ?? []).map((row: AuditEventDto) => {
                const isOpen = expanded === row.id
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={`cursor-pointer hover:bg-surface-subtle/60 ${
                        row.severity === 'high' ? 'border-r-2 border-r-danger' : ''
                      }`}
                      onClick={() => setExpanded(isOpen ? null : row.id)}
                    >
                      <td className="p-2 text-text-subtle">
                        {isOpen ? <ChevronDown size={14} /> : <ChevronLeft size={14} />}
                      </td>
                      <td className="p-2 tabular-nums whitespace-nowrap">
                        <span dir="ltr">{formatDateTime(row.at)}</span>
                      </td>
                      <td className="p-2">
                        <div className="font-semibold">{row.userName}</div>
                        {row.userRole ? (
                          <div className="text-[11px] text-text-subtle">
                            {t(`roles.${row.userRole}`, { defaultValue: row.userRole })}
                          </div>
                        ) : null}
                      </td>
                      <td className="p-2">
                        <Badge
                          tone={
                            row.category === 'invoice' || row.category === 'users'
                              ? 'danger'
                              : row.category === 'price' || row.category === 'payroll'
                                ? 'warning'
                                : row.category === 'stock' || row.category === 'custody'
                                  ? 'info'
                                  : 'neutral'
                          }
                        >
                          {row.categoryLabel}
                        </Badge>
                      </td>
                      <td className="p-2">
                        <span className="inline-flex items-center gap-1.5">
                          {row.severity === 'high' && (
                            <ShieldAlert size={13} className="text-danger shrink-0" />
                          )}
                          {row.summary}
                        </span>
                      </td>
                      <td className="p-2 max-w-[24rem]">
                        {row.changes.length === 0 ? (
                          <span className="text-text-subtle">—</span>
                        ) : (
                          <span className="text-[12px] text-text-muted">
                            {row.changes
                              .slice(0, 2)
                              .map((c) => `${c.fieldLabel}: ${c.oldValue} ← ${c.newValue}`)
                              .join(' · ')}
                            {row.changeCount > 2 ? ` (+${row.changeCount - 2})` : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-surface-subtle/40">
                        <td />
                        <td colSpan={5} className="p-3">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="rounded-lg border border-border bg-surface p-3">
                              <div className="text-[11.5px] font-semibold text-text-subtle mb-1">
                                {t('audit.detailChanges')}
                              </div>
                              {row.changes.length === 0 ? (
                                <div className="text-[12.5px] text-text-muted">
                                  {t('audit.noChanges')}
                                </div>
                              ) : (
                                <table className="w-full text-[12.5px] text-right">
                                  <tbody>
                                    {row.changes.map((c) => (
                                      <tr key={c.field} className="border-b border-border/60 last:border-0">
                                        <td className="py-1 pl-2 text-text-muted">{c.fieldLabel}</td>
                                        <td className="py-1 tabular-nums text-danger">{c.oldValue}</td>
                                        <td className="py-1 px-1 text-text-subtle">←</td>
                                        <td className="py-1 tabular-nums text-success">{c.newValue}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </div>
                            <div className="rounded-lg border border-border bg-surface p-3 text-[12.5px]">
                              <div className="text-[11.5px] font-semibold text-text-subtle mb-1">
                                {t('audit.detailMeta')}
                              </div>
                              <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
                                <dt className="text-text-muted">{t('audit.metaEvent')}</dt>
                                <dd>{row.actionLabel}</dd>
                                <dt className="text-text-muted">{t('audit.metaEntity')}</dt>
                                <dd>
                                  {row.entityLabel || row.tableName}
                                  {row.recordId ? ` #${row.recordId}` : ''}
                                </dd>
                                <dt className="text-text-muted">{t('audit.metaCode')}</dt>
                                <dd className="font-mono text-[11.5px] text-text-subtle">
                                  {row.action}
                                </dd>
                                <dt className="text-text-muted">{t('audit.colTime')}</dt>
                                <dd className="tabular-nums" dir="ltr">
                                  {formatDateTime(row.at)}
                                </dd>
                              </dl>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
              {(data?.rows ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-text-muted">
                    <span className="inline-flex items-center gap-2">
                      <Search size={14} /> {t('audit.noResults')}
                    </span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {data && data.total > data.rows.length && (
          <div className="mt-3 flex justify-center">
            <Button variant="secondary" size="sm" onClick={() => setLimit((n) => Math.min(500, n + 150))}>
              {t('audit.loadMore', { shown: data.rows.length, total: data.total })}
            </Button>
          </div>
        )}
      </Section>
    </div>
  )
}
