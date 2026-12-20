import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RotateCcw, Trash2 } from 'lucide-react'
import { formatDateTime } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { EmptyState, ErrorState, PageSkeleton } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

const TABLE_KEYS = [
  'parties',
  'customers',
  'suppliers',
  'items',
  'production_orders',
  'orders',
  'employees',
  'expenses',
  'styles',
  'users'
] as const

/**
 * سلة المحذوفات: كل سجل اتحذف من أي شاشة بيظهر هنا مع تاريخ الحذف،
 * وزرار الاسترجاع بيرجّعه زي ما كان.
 */
export function RecycleBinTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [table, setTable] = useState('')
  const [search, setSearch] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const binQ = useQuery({
    queryKey: ['recycle-bin', table, search],
    queryFn: () => window.api.listRecycleBin({ table: table || undefined, search: search || undefined })
  })

  async function handleRestore(recordTable: string, recordId: number): Promise<void> {
    const key = `${recordTable}:${recordId}`
    setBusyId(key)
    try {
      const res = await window.api.restoreDeletedRecord(recordTable, recordId)
      pushToast(res.restored ? 'success' : 'error', res.restored ? t('ops.restored') : t('ops.nothingToRestore'))
      await qc.invalidateQueries({ queryKey: ['recycle-bin'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const rows = binQ.data ?? []

  return (
    <Section
      title={t('ops.recycleTitle')}
      description={t('ops.recycleHint')}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Select value={table} onChange={(e) => setTable(e.target.value)} className="min-w-40">
            <option value="">{t('ops.allTables')}</option>
            {TABLE_KEYS.map((key) => (
              <option key={key} value={key}>
                {t(`ops.tables.${key}`)}
              </option>
            ))}
          </Select>
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="min-w-48"
          />
        </div>
      }
    >
      {binQ.isLoading ? (
        <PageSkeleton />
      ) : binQ.isError ? (
        <ErrorState onRetry={() => void binQ.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('ops.recycleEmpty')}
          icon={<Trash2 size={18} />}
          description={t('ops.recycleEmptyHint')}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-subtle text-xs text-text-muted">
              <tr>
                <th className="text-right p-2">{t('ops.recordTable')}</th>
                <th className="text-right p-2">{t('ops.recordLabel')}</th>
                <th className="text-right p-2">{t('ops.deletedAt')}</th>
                <th className="text-right p-2">{t('ops.action')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const key = `${row.table}:${row.recordId}`
                return (
                  <tr key={key} className="border-t border-border">
                    <td className="p-2">{t(`ops.tables.${row.table}`, row.table)}</td>
                    <td className="p-2 font-semibold">{row.label || `#${row.recordId}`}</td>
                    <td className="p-2 text-xs text-text-muted"><span dir="ltr">{formatDateTime(row.deletedAt)}</span></td>
                    <td className="p-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        loading={busyId === key}
                        onClick={() => void handleRestore(row.table, row.recordId)}
                      >
                        <RotateCcw size={14} />
                        <span>{t('ops.restore')}</span>
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  )
}
