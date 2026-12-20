import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { formatDate, formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function AccGeneralLedgerTab({
  initialAccountCode
}: {
  initialAccountCode?: string
}) {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()
  const [fromDate, setFromDate] = useState(`${today.slice(0, 4)}-01-01`)
  const [toDate, setToDate] = useState(today)
  const [accountCode, setAccountCode] = useState(initialAccountCode ?? '')
  const [busy, setBusy] = useState(false)

  const accountsQuery = useQuery({
    queryKey: ['accounting-accounts'],
    queryFn: () => window.api.listAccounts()
  })
  const ledgerQuery = useQuery({
    queryKey: ['acc-general-ledger', fromDate, toDate, accountCode],
    queryFn: () =>
      window.api.getGeneralLedger(fromDate, toDate, accountCode ? { accountCode } : undefined)
  })

  const data = ledgerQuery.data

  const exportRows = useMemo(() => {
    const rows: Array<Array<string | number>> = []
    for (const account of data?.accounts ?? []) {
      rows.push([`${account.code} ${account.name}`, ''])
      rows.push([t('generalLedger.opening'), formatMoney(account.openingBalanceInt)])
      for (const line of account.movements) {
        rows.push([
          `${formatDate(line.entryDate)} · ${line.entryNumber} · ${line.description}`,
          `${formatMoney(line.debitInt)} / ${formatMoney(line.creditInt)}`
        ])
      }
      rows.push([t('generalLedger.periodTotals'), `${formatMoney(account.periodDebitInt)} / ${formatMoney(account.periodCreditInt)}`])
      rows.push([t('generalLedger.closing'), formatMoney(account.closingBalanceInt)])
    }
    return rows
  }, [data, t])

  async function exportAs(format: 'pdf' | 'xlsx'): Promise<void> {
    if (!data) return
    setBusy(true)
    try {
      const res = await window.api.exportDataset({
        title: t('generalLedger.title'),
        subtitle: `${t('generalLedger.from')} ${data.fromDate} ${t('generalLedger.to')} ${data.toDate}`,
        columns: [t('generalLedger.item'), t('generalLedger.amount')],
        rows: exportRows,
        format
      })
      if (!res.canceled) pushToast('success', t('export.done'))
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('generalLedger.title')} description={t('generalLedger.hint')}>
        <div className="flex flex-wrap items-end gap-3">
          <Input label={t('generalLedger.from')} type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input label={t('generalLedger.to')} type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <Select label={t('generalLedger.account')} value={accountCode} onChange={(e) => setAccountCode(e.target.value)}>
            <option value="">{t('generalLedger.allAccounts')}</option>
            {(accountsQuery.data ?? []).map((account) => (
              <option key={account.id} value={account.code}>
                {account.code} — {account.name}
              </option>
            ))}
          </Select>
          <Button variant="secondary" type="button" disabled={busy || !data} onClick={() => void exportAs('pdf')}>
            <FileDown className="w-4 h-4 ml-1" />
            {t('generalLedger.exportPdf')}
          </Button>
          <Button variant="secondary" type="button" disabled={busy || !data} onClick={() => void exportAs('xlsx')}>
            <FileSpreadsheet className="w-4 h-4 ml-1" />
            {t('generalLedger.exportExcel')}
          </Button>
        </div>
      </Section>

      {(data?.accounts ?? []).map((account) => (
        <Section
          key={account.accountId}
          title={`${account.code} — ${account.name}`}
          actions={
            <span className="text-xs text-text-muted tabular-nums">
              {t('generalLedger.opening')}: {formatMoney(account.openingBalanceInt)} ·{' '}
              {t('generalLedger.closing')}: {formatMoney(account.closingBalanceInt)}
            </span>
          }
        >
          <table className="w-full text-xs text-right">
            <thead className="sys-thead">
              <tr>
                <th className="p-2">{t('generalLedger.date')}</th>
                <th className="p-2">{t('generalLedger.entry')}</th>
                <th className="p-2">{t('generalLedger.description')}</th>
                <th className="p-2">{t('generalLedger.debit')}</th>
                <th className="p-2">{t('generalLedger.credit')}</th>
                <th className="p-2">{t('generalLedger.balance')}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-surface-subtle">
                <td className="p-2" colSpan={5}>
                  {t('generalLedger.opening')}
                </td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(account.openingBalanceInt)}</td>
              </tr>
              {account.movements.map((line, index) => (
                <tr key={`${line.entryId}-${index}`} className="border-b">
                  <td className="p-2 tabular-nums">{formatDate(line.entryDate)}</td>
                  <td className="p-2">{line.entryNumber}</td>
                  <td className="p-2">
                    {line.description}
                    {line.department ? (
                      <span className="text-text-subtle"> · {line.department}</span>
                    ) : null}
                  </td>
                  <td className="p-2 tabular-nums">{line.debitInt ? formatMoney(line.debitInt) : '—'}</td>
                  <td className="p-2 tabular-nums">{line.creditInt ? formatMoney(line.creditInt) : '—'}</td>
                  <td className="p-2 tabular-nums">{formatMoney(line.balanceAfterInt)}</td>
                </tr>
              ))}
              <tr className="bg-surface-subtle">
                <td className="p-2" colSpan={3}>
                  {t('generalLedger.periodTotals')}
                </td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(account.periodDebitInt)}</td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(account.periodCreditInt)}</td>
                <td className="p-2 tabular-nums font-bold">{formatMoney(account.closingBalanceInt)}</td>
              </tr>
            </tbody>
          </table>
        </Section>
      ))}

      {data && data.accounts.length === 0 && (
        <Section title={t('generalLedger.title')}>
          <p className="text-xs text-text-muted">{t('generalLedger.empty')}</p>
        </Section>
      )}
    </div>
  )
}
