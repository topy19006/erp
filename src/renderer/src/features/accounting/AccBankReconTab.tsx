import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { CheckCircle2, FileDown, Link2, RefreshCw, Scale, Unlink } from 'lucide-react'
import { formatDate, formatMoney, localIsoDate } from '@renderer/lib/format'
import { toMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { KpiCard, StatusBadge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'

type StatementLine = {
  id: number
  txDate: string
  description: string
  reference: string
  amountInt: number
  amountEgp: string
  matchedJournalEntryId: number | null
  matchType: string
  isCleared: boolean
}

type BookCandidate = {
  journalEntryId: number
  entryNumber: string
  entryDate: string
  description: string
  netInt: number
  netEgp: string
  matched: boolean
}

type ReconRow = Awaited<ReturnType<typeof window.api.listBankReconciliations>>[number]

type ParsedFile = {
  filePath: string
  fileName: string
  rows: Array<{ txDate: string; description: string; reference: string; amountEgp: number }>
  skipped: Array<{ line: number; reason: string }>
}

export function AccBankReconTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const today = localIsoDate()

  const [bankAccountCode, setBankAccountCode] = useState('1110')
  const [periodFrom, setPeriodFrom] = useState(`${today.slice(0, 4)}-01-01`)
  const [periodTo, setPeriodTo] = useState(today)
  const [openingEgp, setOpeningEgp] = useState('0')
  const [closingEgp, setClosingEgp] = useState('')
  const [parsed, setParsed] = useState<ParsedFile | null>(null)
  const [busy, setBusy] = useState(false)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [matchTarget, setMatchTarget] = useState<StatementLine | null>(null)
  const [adjustTarget, setAdjustTarget] = useState<StatementLine | null>(null)
  const [adjustAccount, setAdjustAccount] = useState('5260')
  const [adjustNote, setAdjustNote] = useState('')

  const boxesQuery = useQuery({ queryKey: ['acc-boxes'], queryFn: () => window.api.listCashBoxes() })
  const listQuery = useQuery({
    queryKey: ['acc-bank-reconciliations'],
    queryFn: () => window.api.listBankReconciliations()
  })
  const detailQuery = useQuery({
    queryKey: ['acc-bank-recon-detail', selectedId],
    queryFn: () => window.api.getBankReconciliationDetail(selectedId!),
    enabled: selectedId !== null
  })
  const accountsQuery = useQuery({
    queryKey: ['accounting-accounts'],
    queryFn: () => window.api.listAccounts()
  })

  const bankBoxes = (boxesQuery.data ?? []).filter((box) => box.boxType === 'bank')

  async function refresh(): Promise<void> {
    await qc.invalidateQueries({ queryKey: ['acc-bank-reconciliations'] })
    if (selectedId !== null) {
      await qc.invalidateQueries({ queryKey: ['acc-bank-recon-detail', selectedId] })
    }
  }

  async function pickFile(): Promise<void> {
    setBusy(true)
    try {
      const picked = await window.api.pickBankStatementFile()
      if (!picked) return
      setParsed(picked)
      setClosingEgp('')
      const first = picked.rows[0]
      const last = picked.rows[picked.rows.length - 1]
      if (first) setPeriodFrom(first.txDate)
      if (last) setPeriodTo(last.txDate)
      if (picked.skipped.length > 0) {
        pushToast('warning', t('bankRecon.skippedRows', { count: picked.skipped.length }))
      }
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function importStatement(): Promise<void> {
    if (!parsed) return
    setBusy(true)
    try {
      const result = await window.api.importBankStatement({
        bankAccountCode,
        periodFrom,
        periodTo,
        statementOpeningEgp: Number(openingEgp) || 0,
        statementClosingEgp: Number(closingEgp) || 0,
        fileName: parsed.fileName,
        rows: parsed.rows
      })
      pushToast('success', t('bankRecon.imported', { matched: result.matched, remaining: result.remaining }))
      setParsed(null)
      setSelectedId(result.reconciliationId)
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function autoMatch(): Promise<void> {
    if (selectedId === null) return
    setBusy(true)
    try {
      const result = await window.api.autoMatchBankReconciliation(selectedId)
      pushToast('success', t('bankRecon.autoMatched', { matched: result.matched }))
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function matchLine(journalEntryId: number): Promise<void> {
    if (!matchTarget) return
    try {
      await window.api.matchBankStatementLine(matchTarget.id, journalEntryId)
      pushToast('success', t('bankRecon.matchedOk'))
      setMatchTarget(null)
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  async function unmatch(line: StatementLine): Promise<void> {
    try {
      await window.api.unmatchBankStatementLine(line.id)
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  async function postAdjustment(): Promise<void> {
    if (!adjustTarget) return
    try {
      const res = await window.api.postBankReconciliationAdjustment({
        lineId: adjustTarget.id,
        accountCode: adjustAccount,
        description: adjustNote.trim()
      })
      pushToast('success', t('bankRecon.adjustmentPosted', { entry: res.entryNumber }))
      setAdjustTarget(null)
      setAdjustNote('')
      await refresh()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  const summary = detailQuery.data?.summary
  const lines = detailQuery.data?.lines ?? []
  const candidates = detailQuery.data?.candidates ?? []

  const matchCandidates = useMemo(() => {
    if (!matchTarget) return []
    return candidates
      .filter((row) => !row.matched && row.netInt === matchTarget.amountInt)
      .sort((a, b) => a.entryDate.localeCompare(b.entryDate))
  }, [candidates, matchTarget])

  const lineColumns = useMemo<ColumnDef<StatementLine, unknown>[]>(
    () => [
      {
        accessorKey: 'txDate',
        header: () => t('bankRecon.txDate'),
        cell: (cell) => <span className="tabular-nums">{formatDate(cell.getValue() as string)}</span>
      },
      { accessorKey: 'description', header: () => t('bankRecon.description') },
      {
        accessorKey: 'reference',
        header: () => t('bankRecon.reference'),
        cell: (cell) => <span className="text-text-muted">{(cell.getValue() as string) || '—'}</span>
      },
      {
        accessorKey: 'amountInt',
        header: () => t('bankRecon.amount'),
        meta: { align: 'numeric' },
        cell: (cell) => {
          const value = cell.getValue() as number
          return (
            <strong className={value < 0 ? 'text-danger tabular-nums' : 'text-success tabular-nums'}>
              {formatMoney(value)}
            </strong>
          )
        }
      },
      {
        id: 'matchState',
        header: () => t('bankRecon.matchState'),
        cell: ({ row }) =>
          row.original.isCleared ? (
            <StatusBadge tone="success">
              {row.original.matchType === 'adjustment'
                ? t('bankRecon.stateAdjustment')
                : row.original.matchType === 'manual'
                  ? t('bankRecon.stateManual')
                  : t('bankRecon.stateAuto')}
            </StatusBadge>
          ) : (
            <StatusBadge tone="warning">{t('bankRecon.stateNone')}</StatusBadge>
          )
      },
      {
        id: 'actions',
        header: () => t('parties.actions'),
        enableHiding: false,
        cell: ({ row }) => {
          const line = row.original
          if (line.isCleared) {
            return (
              <Button variant="ghost" size="sm" type="button" onClick={() => void unmatch(line)}>
                <Unlink className="w-3.5 h-3.5 ml-1" />
                {t('bankRecon.unmatch')}
              </Button>
            )
          }
          return (
            <div className="flex flex-wrap gap-1.5">
              <Button variant="secondary" size="sm" type="button" onClick={() => setMatchTarget(line)}>
                <Link2 className="w-3.5 h-3.5 ml-1" />
                {t('bankRecon.match')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => {
                  setAdjustTarget(line)
                  setAdjustAccount('5260')
                  setAdjustNote(line.description)
                }}
              >
                <Scale className="w-3.5 h-3.5 ml-1" />
                {t('bankRecon.adjust')}
              </Button>
            </div>
          )
        }
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, candidates]
  )

  const historyColumns = useMemo<ColumnDef<ReconRow, unknown>[]>(
    () => [
      { accessorKey: 'bankAccountCode', header: () => t('bankRecon.bankAccount') },
      {
        accessorKey: 'periodTo',
        header: () => t('bankRecon.periodTo'),
        cell: (cell) => <span className="tabular-nums">{formatDate(cell.getValue() as string)}</span>
      },
      {
        accessorKey: 'statementClosingInt',
        header: () => t('bankRecon.statementClosing'),
        meta: { align: 'numeric' },
        cell: (cell) => <span className="tabular-nums">{formatMoney(cell.getValue() as number)}</span>
      },
      {
        accessorKey: 'differenceInt',
        header: () => t('bankRecon.difference'),
        meta: { align: 'numeric' },
        cell: (cell) => {
          const value = cell.getValue() as number
          return (
            <strong className={value === 0 ? 'text-success tabular-nums' : 'text-danger tabular-nums'}>
              {formatMoney(value)}
            </strong>
          )
        }
      },
      {
        id: 'open',
        header: () => '',
        cell: ({ row }) => (
          <Button variant="ghost" size="sm" type="button" onClick={() => setSelectedId(row.original.id)}>
            {t('bankRecon.open')}
          </Button>
        )
      }
    ],
    [t]
  )

  return (
    <div className="space-y-4">
      <Section title={t('bankRecon.importTitle')} description={t('bankRecon.importHint')}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <Select
            label={t('bankRecon.bankAccount')}
            value={bankAccountCode}
            onChange={(event) => setBankAccountCode(event.target.value)}
          >
            {bankBoxes.length === 0 && <option value="1110">{t('bankRecon.defaultBank')}</option>}
            {bankBoxes.map((box) => (
              <option key={box.id} value={box.accountCode}>
                {box.name}
              </option>
            ))}
          </Select>
          <Input label={t('bankRecon.periodFrom')} type="date" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
          <Input label={t('bankRecon.periodTo')} type="date" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
          <div className="flex gap-2">
            <Button variant="secondary" type="button" disabled={busy} onClick={() => void pickFile()}>
              <FileDown className="w-4 h-4 ml-1" />
              {t('bankRecon.pickFile')}
            </Button>
          </div>
        </div>

        {parsed && (
          <div className="mt-4 space-y-3">
            <div className="sys-notice">
              {t('bankRecon.fileReady', { name: parsed.fileName, count: parsed.rows.length })}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <Input
                label={t('bankRecon.openingBalance')}
                type="number"
                step="0.01"
                value={openingEgp}
                onChange={(e) => setOpeningEgp(e.target.value)}
              />
              <Input
                label={t('bankRecon.closingBalance')}
                type="number"
                step="0.01"
                value={closingEgp}
                onChange={(e) => setClosingEgp(e.target.value)}
              />
              <Button type="button" disabled={busy || closingEgp.trim() === ''} onClick={() => void importStatement()}>
                <RefreshCw className="w-4 h-4 ml-1" />
                {t('bankRecon.importNow')}
              </Button>
            </div>
            <div className="max-h-40 overflow-y-auto border rounded">
              <table className="w-full text-xs text-right">
                <thead className="sys-thead sticky top-0">
                  <tr>
                    <th className="p-2">{t('bankRecon.txDate')}</th>
                    <th className="p-2">{t('bankRecon.description')}</th>
                    <th className="p-2">{t('bankRecon.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 50).map((row, index) => (
                    <tr key={`${row.txDate}-${index}`} className="border-b">
                      <td className="p-2 tabular-nums">{row.txDate}</td>
                      <td className="p-2">{row.description}</td>
                      <td className={`p-2 tabular-nums ${row.amountEgp < 0 ? 'text-danger' : 'text-success'}`}>
                        {formatMoney(toMoneyInt(row.amountEgp))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Section>

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiCard
            title={t('bankRecon.statementClosing')}
            subtitle={t('bankRecon.periodTo')}
            value={formatMoney(summary.statementClosingInt)}
            unit={t('app.currency')}
          />
          <KpiCard
            title={t('bankRecon.bookClosing')}
            subtitle={t('bankRecon.ledger')}
            value={formatMoney(summary.bookClosingInt)}
            unit={t('app.currency')}
          />
          <KpiCard
            title={t('bankRecon.difference')}
            subtitle={t('bankRecon.differenceHint')}
            value={formatMoney(summary.differenceInt)}
            unit={t('app.currency')}
            accentClass={summary.differenceInt === 0 ? 'text-success' : 'text-danger'}
          />
          <KpiCard
            title={t('bankRecon.unmatched')}
            subtitle={t('bankRecon.unmatchedHint')}
            value={String(summary.unmatchedStatementCount)}
            unit={t('bankRecon.linesUnit')}
          />
        </div>
      )}

      {selectedId !== null && (
        <Section
          title={t('bankRecon.detailTitle')}
          actions={
            <Button variant="secondary" size="sm" type="button" disabled={busy} onClick={() => void autoMatch()}>
              <CheckCircle2 className="w-4 h-4 ml-1" />
              {t('bankRecon.autoMatch')}
            </Button>
          }
        >
          <DataTable
            data={lines}
            columns={lineColumns}
            searchPlaceholder={t('bankRecon.searchLines')}
            loading={detailQuery.isLoading}
            error={detailQuery.isError ? t('common.loadError') : null}
            onRetry={() => void detailQuery.refetch()}
          />
        </Section>
      )}

      <Section title={t('bankRecon.historyTitle')}>
        <DataTable
          data={listQuery.data ?? []}
          columns={historyColumns}
          searchPlaceholder={t('bankRecon.searchHistory')}
          loading={listQuery.isLoading}
          error={listQuery.isError ? t('common.loadError') : null}
          onRetry={() => void listQuery.refetch()}
        />
      </Section>

      <Modal
        open={matchTarget !== null}
        onOpenChange={(open) => !open && setMatchTarget(null)}
        title={t('bankRecon.matchModalTitle')}
        wide
      >
        <div className="space-y-3">
          <div className="rounded-xl bg-surface-subtle border border-border p-3 text-sm">
            <div className="flex justify-between">
              <span className="font-semibold">{matchTarget?.description || '—'}</span>
              <strong className="tabular-nums">{formatMoney(matchTarget?.amountInt ?? 0)}</strong>
            </div>
            <p className="text-xs text-text-muted mt-1">{t('bankRecon.matchModalHint')}</p>
          </div>
          {matchCandidates.length === 0 ? (
            <p className="text-sm text-text-muted">{t('bankRecon.noCandidates')}</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {matchCandidates.map((candidate) => (
                <div key={candidate.journalEntryId} className="flex items-center justify-between border rounded p-2 text-xs">
                  <div>
                    <div className="font-bold">{candidate.entryNumber}</div>
                    <div className="text-text-muted">
                      {formatDate(candidate.entryDate)} · {candidate.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums">{formatMoney(candidate.netInt)}</span>
                    <Button size="sm" type="button" onClick={() => void matchLine(candidate.journalEntryId)}>
                      {t('bankRecon.matchThis')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={adjustTarget !== null}
        onOpenChange={(open) => !open && setAdjustTarget(null)}
        title={t('bankRecon.adjustModalTitle')}
      >
        <div className="space-y-3">
          <div className="rounded-xl bg-surface-subtle border border-border p-3 text-sm">
            <div className="flex justify-between">
              <span className="font-semibold">{adjustTarget?.description || '—'}</span>
              <strong className="tabular-nums">{formatMoney(adjustTarget?.amountInt ?? 0)}</strong>
            </div>
            <p className="text-xs text-text-muted mt-1">{t('bankRecon.adjustModalHint')}</p>
          </div>
          <Select label={t('bankRecon.contraAccount')} value={adjustAccount} onChange={(e) => setAdjustAccount(e.target.value)}>
            {(accountsQuery.data ?? []).map((account) => (
              <option key={account.id} value={account.code}>
                {account.code} — {account.name}
              </option>
            ))}
          </Select>
          <Input label={t('bankRecon.adjustNote')} value={adjustNote} onChange={(e) => setAdjustNote(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setAdjustTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" onClick={() => void postAdjustment()}>
              {t('bankRecon.postAdjustment')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
