import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, Plus, Save } from 'lucide-react'
import { formatDate, formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/FormControls'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'

type CenterRow = {
  code: string
  name: string
  revenueInt: number
  expenseInt: number
  netInt: number
  lineCount: number
}

export function AccCostCentersTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()

  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [newCode, setNewCode] = useState('')
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<{ id: number; code: string; name: string } | null>(null)
  const [detailCode, setDetailCode] = useState<string | null>(null)

  const centersQuery = useQuery({ queryKey: ['acc-cost-centers'], queryFn: () => window.api.listCostCenters() })
  const reportQuery = useQuery({
    queryKey: ['acc-cost-center-report', fromDate, toDate],
    queryFn: () => window.api.getCostCenterReport(fromDate, toDate)
  })
  const linesQuery = useQuery({
    queryKey: ['acc-cost-center-lines', detailCode, fromDate, toDate],
    queryFn: () => window.api.getCostCenterLines(detailCode ?? '', fromDate, toDate),
    enabled: detailCode !== null
  })

  const report = reportQuery.data
  const rows = useMemo<CenterRow[]>(() => {
    if (!report) return []
    const list = report.rows.filter((row) => row.lineCount > 0)
    return [...list, report.unassigned]
  }, [report])

  async function saveCenter(): Promise<void> {
    try {
      if (editing) {
        await window.api.saveCostCenter({ id: editing.id, code: editing.code, name: editing.name })
        pushToast('success', t('costCenters.saved'))
        setEditing(null)
      } else {
        await window.api.saveCostCenter({ code: newCode, name: newName })
        pushToast('success', t('costCenters.saved'))
        setNewCode('')
        setNewName('')
      }
      await qc.invalidateQueries({ queryKey: ['acc-cost-centers'] })
      await qc.invalidateQueries({ queryKey: ['acc-cost-center-report'] })
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  async function archiveCenter(id: number): Promise<void> {
    try {
      const res = await window.api.archiveCostCenter(id)
      pushToast('success', res.archived ? t('costCenters.archived') : t('costCenters.deleted'))
      await qc.invalidateQueries({ queryKey: ['acc-cost-centers'] })
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('costCenters.manageTitle')} description={t('costCenters.manageHint')}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end mb-4">
          <Input
            label={t('costCenters.code')}
            value={editing ? editing.code : newCode}
            onChange={(event) =>
              editing ? setEditing({ ...editing, code: event.target.value }) : setNewCode(event.target.value)
            }
            placeholder="sewing"
          />
          <Input
            label={t('costCenters.name')}
            value={editing ? editing.name : newName}
            onChange={(event) =>
              editing ? setEditing({ ...editing, name: event.target.value }) : setNewName(event.target.value)
            }
          />
          <div className="flex gap-2">
            <Button type="button" onClick={() => void saveCenter()}>
              {editing ? <Save className="w-4 h-4 ml-1" /> : <Plus className="w-4 h-4 ml-1" />}
              {editing ? t('costCenters.saveEdit') : t('costCenters.add')}
            </Button>
            {editing && (
              <Button variant="ghost" type="button" onClick={() => setEditing(null)}>
                {t('common.cancel')}
              </Button>
            )}
          </div>
        </div>

        <table className="w-full text-xs text-right">
          <thead className="sys-thead">
            <tr>
              <th className="p-2">{t('costCenters.code')}</th>
              <th className="p-2">{t('costCenters.name')}</th>
              <th className="p-2">{t('costCenters.status')}</th>
              <th className="p-2">{t('parties.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {(centersQuery.data ?? []).map((center) => (
              <tr key={center.id} className="border-b">
                <td className="p-2 tabular-nums">{center.code}</td>
                <td className="p-2">{center.name}</td>
                <td className="p-2">
                  <StatusBadge tone={center.isActive ? 'success' : 'warning'}>
                    {center.isActive ? t('costCenters.active') : t('costCenters.inactive')}
                  </StatusBadge>
                </td>
                <td className="p-2">
                  <div className="flex gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() => setEditing({ id: center.id, code: center.code, name: center.name })}
                    >
                      {t('costCenters.edit')}
                    </Button>
                    <Button variant="ghost" size="sm" type="button" onClick={() => void archiveCenter(center.id)}>
                      <Archive className="w-3.5 h-3.5 ml-1" />
                      {t('costCenters.archive')}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title={t('costCenters.reportTitle')} description={t('costCenters.reportHint')}>
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <Input label={t('costCenters.from')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input label={t('costCenters.to')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
        <table className="w-full text-xs text-right">
          <thead className="sys-thead">
            <tr>
              <th className="p-2">{t('costCenters.code')}</th>
              <th className="p-2">{t('costCenters.name')}</th>
              <th className="p-2">{t('costCenters.revenue')}</th>
              <th className="p-2">{t('costCenters.expense')}</th>
              <th className="p-2">{t('costCenters.net')}</th>
              <th className="p-2">{t('costCenters.lines')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.code || 'unassigned'}
                className="border-b cursor-pointer hover:bg-surface-subtle"
                onClick={() => setDetailCode(row.code)}
              >
                <td className="p-2 tabular-nums">{row.code || '—'}</td>
                <td className="p-2">{row.name}</td>
                <td className="p-2 tabular-nums">{formatMoney(row.revenueInt)}</td>
                <td className="p-2 tabular-nums">{formatMoney(row.expenseInt)}</td>
                <td className={`p-2 tabular-nums font-bold ${row.netInt < 0 ? 'text-danger' : 'text-success'}`}>
                  {formatMoney(row.netInt)}
                </td>
                <td className="p-2 tabular-nums">{row.lineCount}</td>
              </tr>
            ))}
            {report && (
              <tr className="bg-surface-subtle">
                <td className="p-2" colSpan={2}>
                  {t('costCenters.totals')}
                </td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(report.totalRevenueInt)}</td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(report.totalExpenseInt)}</td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(report.totalNetInt)}</td>
                <td className="p-2" />
              </tr>
            )}
          </tbody>
        </table>
      </Section>

      <Modal
        open={detailCode !== null}
        onOpenChange={(open) => !open && setDetailCode(null)}
        title={t('costCenters.detailTitle', { code: detailCode ?? '' })}
        wide
      >
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-xs text-right">
            <thead className="sys-thead sticky top-0">
              <tr>
                <th className="p-2">{t('costCenters.entry')}</th>
                <th className="p-2">{t('costCenters.date')}</th>
                <th className="p-2">{t('costCenters.account')}</th>
                <th className="p-2">{t('costCenters.debit')}</th>
                <th className="p-2">{t('costCenters.credit')}</th>
              </tr>
            </thead>
            <tbody>
              {(linesQuery.data ?? []).map((line, index) => (
                <tr key={`${line.entryId}-${index}`} className="border-b">
                  <td className="p-2">{line.entryNumber}</td>
                  <td className="p-2 tabular-nums">{formatDate(line.entryDate)}</td>
                  <td className="p-2">
                    {line.accountCode} {line.accountName}
                  </td>
                  <td className="p-2 tabular-nums">{line.debitInt ? formatMoney(line.debitInt) : '—'}</td>
                  <td className="p-2 tabular-nums">{line.creditInt ? formatMoney(line.creditInt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>
    </div>
  )
}
