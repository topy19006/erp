import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { FileSpreadsheet, Search } from 'lucide-react'
import { formatDateTime } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function SystemAuditTab() {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [search, setSearch] = useState('')
  const [action, setAction] = useState('')
  const [tableName, setTableName] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const logsQ = useQuery({
    queryKey: ['system-audit-logs', search, action, tableName, fromDate, toDate],
    queryFn: () =>
      window.api.queryAuditLogs({
        search: search || undefined,
        action: action || undefined,
        tableName: tableName || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        limit: 150
      })
  })

  async function handleExport() {
    try {
      const res = await window.api.exportAuditLogsExcel({
        search: search || undefined,
        action: action || undefined,
        tableName: tableName || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined
      })
      if (!res.canceled && res.filePath) {
        pushToast('success', t('settings.auditExported', { path: res.filePath }))
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <Section
      title={t('settings.auditTitle')}
      actions={
        <Button size="sm" variant="secondary" type="button" onClick={() => void handleExport()}>
          <FileSpreadsheet size={14} />
          <span>{t('settings.auditExport')}</span>
        </Button>
      }
    >
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        <Input label={t('settings.auditSearch')} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('settings.auditSearchPlaceholder')} />
        <Input label={t('settings.auditAction')} value={action} onChange={(e) => setAction(e.target.value)} placeholder={t('settings.auditActionPlaceholder')} />
        <Input label={t('settings.auditTable')} value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder={t('settings.auditTablePlaceholder')} />
        <Input label={t('settings.auditFromDate')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        <Input label={t('settings.auditToDate')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="bg-surface-subtle text-text-muted border-b border-border">
              <th className="p-2">{t('settings.auditColDate')}</th>
              <th className="p-2">{t('settings.auditColUser')}</th>
              <th className="p-2">{t('settings.auditAction')}</th>
              <th className="p-2">{t('settings.auditTable')}</th>
              <th className="p-2">{t('settings.auditColRecord')}</th>
              <th className="p-2">{t('settings.auditColDetails')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(logsQ.data ?? []).map((r) => (
              <tr key={r.id} className="hover:bg-primary-fixed/15">
                <td className="p-2 tabular-nums whitespace-nowrap">{formatDateTime(r.createdAt)}</td>
                <td className="p-2 font-mono font-semibold">{r.username}</td>
                <td className="p-2 font-mono text-primary">{r.action}</td>
                <td className="p-2 font-mono">{r.tableName}</td>
                <td className="p-2 font-mono">{r.recordId}</td>
                <td className="p-2 max-w-xs truncate font-mono text-text-muted" title={r.newValueJson ?? ''}>
                  {r.newValueJson ?? '—'}
                </td>
              </tr>
            ))}
            {(logsQ.data ?? []).length === 0 && (
              <tr>
                <td colSpan={6} className="p-4 text-center text-text-muted">
                  <div className="flex items-center justify-center gap-2">
                    <Search size={14} /> {t('settings.auditNoResults')}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
