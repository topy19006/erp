import { useEffect, useMemo, useState } from 'react'
import { useSettings } from '@renderer/lib/settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import {
  BookOpen,
  BookPlus,
  FilePlus2,
  Landmark,
  Plus,
  Scale,
  Trash2,
  TrendingUp,
  Wallet
} from 'lucide-react'
import type {
  AccountDto,
  InvoiceDto,
  JournalEntryDto,
  TrialBalanceRowDto
} from '@shared/contracts'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { formatDate, formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { DocumentPreviewModal } from '@renderer/components/shared/DocumentPreviewModal'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { KpiCard, PageSkeleton, StatusBadge } from '@renderer/components/ui/Feedback'
import { HeroCard } from '@renderer/components/ui/System'
import { Icon } from '@renderer/components/ui/Icon'
import { Section } from '@renderer/components/ui/Layout'
import { ConfirmDialog, Drawer, Modal, useUnsavedChangesGuard } from '@renderer/components/ui/Modal'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { ExcelExportButton } from '@renderer/components/shared/ExcelExportButton'
import { Tabs } from '@renderer/components/ui/Tabs'
import { useToastStore } from '@renderer/components/ui/Toast'
import { AccPartATab } from './AccPartATab'
import { AccBankReconTab } from './AccBankReconTab'
import { AccCashFlowTab } from './AccCashFlowTab'
import { AccCostCentersTab } from './AccCostCentersTab'
import { AccGeneralLedgerTab } from './AccGeneralLedgerTab'
import { AccCreditNotesTab } from './AccCreditNotesTab'
import { AccPartBTab } from './AccPartBTab'
import { InvoiceCostCell } from './InvoiceCostCell'

type Tab =
  | 'overview'
  | 'invoices'
  | 'credit_notes'
  | 'journals'
  | 'accounts'
  | 'trial'
  | 'treasury_tax'
  | 'closing_statements'
  | 'bank_recon'
  | 'cash_flow'
  | 'cost_centers'
  | 'general_ledger'
type ManualLine = { accountCode: string; debit: string; credit: string; department: string }

function todayIso(): string {
  return localIsoDate()
}

function nextInvoiceNumber(): string {
  return `INV-${localIsoDate().replaceAll('-', '')}-${Date.now().toString().slice(-4)}`
}

function nextJournalNumber(): string {
  return `JE-${localIsoDate().replaceAll('-', '')}-${Date.now().toString().slice(-4)}`
}

const invoiceSchema = z
  .object({
    invoiceNumber: z.string().trim().min(1),
    subtotal: z.number().positive(),
    vatRate: z.number().min(0).max(100),
    dueDate: z.string().min(1),
    discountKind: z.enum(['none', 'percent', 'amount']),
    discountValue: z.number().min(0),
    additionAmount: z.number().min(0)
  })
  .refine((value) => value.discountKind !== 'percent' || value.discountValue <= 100, {
    path: ['discountValue'],
    message: 'نسبة الخصم لا تزيد عن 100%'
  })
  .refine(
    (value) =>
      value.discountKind !== 'amount' || value.discountValue <= value.subtotal + 0.001,
    { path: ['discountValue'], message: 'مبلغ الخصم أكبر من قيمة الفاتورة' }
  )

const paymentSchema = z.object({
  amount: z.number().positive()
})

const journalSchema = z.object({
  entryNumber: z.string().trim().min(1),
  description: z.string().trim().min(1),
  entryDate: z.string().min(1)
})

export function AccountingPage() {
  const settings = useSettings()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const pushToast = useToastStore((state) => state.push)

  const [tab, setTab] = useState<Tab>('overview')
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [manualJournalOpen, setManualJournalOpen] = useState(false)
  const [paymentTarget, setPaymentTarget] = useState<InvoiceDto | null>(null)
  const [reverseTarget, setReverseTarget] = useState<InvoiceDto | null>(null)
  const [invoiceDocsId, setInvoiceDocsId] = useState<number | null>(null)
  const [journalTarget, setJournalTarget] = useState<JournalEntryDto | null>(null)
  const [ledgerTarget, setLedgerTarget] = useState<AccountDto | null>(null)
  const [glAccountCode, setGlAccountCode] = useState<string | undefined>(undefined)

  const [invoiceNumber, setInvoiceNumber] = useState(nextInvoiceNumber)
  const [customerId, setCustomerId] = useState(0)
  const [subtotal, setSubtotal] = useState('')
  const [vatRate, setVatRate] = useState('')
  const [discountKind, setDiscountKind] = useState<'none' | 'percent' | 'amount'>('none')
  const [discountValue, setDiscountValue] = useState('')
  const [additionAmount, setAdditionAmount] = useState('')
  const [additionNote, setAdditionNote] = useState('')
  // نسبة الضريبة الافتراضية من إعدادات التشغيل (default_vat_pct)
  useEffect(() => {
    if (settings.all.length === 0) return
    setVatRate((prev) => (prev === '' ? String(settings.num('default_vat_pct', 14)) : prev))
  }, [settings.all.length, settings])
  const [dueDate, setDueDate] = useState(todayIso)
  const [invoiceErrors, setInvoiceErrors] = useState<Record<string, string>>({})

  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'bank'>('cash')
  const [paymentError, setPaymentError] = useState('')

  const [journalNumber, setJournalNumber] = useState(nextJournalNumber)
  const [journalDescription, setJournalDescription] = useState('')
  const [journalDate, setJournalDate] = useState(todayIso)
  const [journalErrors, setJournalErrors] = useState<Record<string, string>>({})
  const [manualLines, setManualLines] = useState<ManualLine[]>([
    { accountCode: '', debit: '', credit: '', department: '' },
    { accountCode: '', debit: '', credit: '', department: '' }
  ])

  const customersQuery = useQuery({
    queryKey: ['parties', 'customer'],
    queryFn: () => window.api.listParties('customer')
  })
  const invoicesQuery = useQuery({
    queryKey: ['accounting-invoices'],
    queryFn: () => window.api.listInvoices()
  })
  const journalsQuery = useQuery({
    queryKey: ['accounting-journals'],
    queryFn: () => window.api.listJournalEntries()
  })
  const accountsQuery = useQuery({
    queryKey: ['accounting-accounts'],
    queryFn: () => window.api.listAccounts()
  })
  const summaryQuery = useQuery({
    queryKey: ['accounting-summary'],
    queryFn: () => window.api.getAccountingSummary()
  })
  const trialQuery = useQuery({
    queryKey: ['accounting-trial'],
    queryFn: () => window.api.getTrialBalance()
  })
  const journalLinesQuery = useQuery({
    queryKey: ['accounting-journal-lines', journalTarget?.id],
    queryFn: () => window.api.listJournalEntryLines(journalTarget!.id),
    enabled: journalTarget !== null
  })
  const costCentersQuery = useQuery({
    queryKey: ['acc-cost-centers'],
    queryFn: () => window.api.listCostCenters()
  })
  const ledgerQuery = useQuery({
    queryKey: ['accounting-ledger', ledgerTarget?.id],
    queryFn: () => window.api.getAccountLedger(ledgerTarget!.id),
    enabled: ledgerTarget !== null
  })

  const invoiceSubtotalInt = toMoneyInt(Number(subtotal) || 0)
  const invoiceDiscountInt =
    discountKind === 'percent'
      ? toMoneyInt((invoiceSubtotalInt * (Number(discountValue) || 0)) / 100)
      : discountKind === 'amount'
        ? toMoneyInt(Number(discountValue) || 0)
        : 0
  const invoiceNetInt = invoiceSubtotalInt - invoiceDiscountInt
  const invoiceAdditionInt = toMoneyInt(Number(additionAmount) || 0)
  const invoiceVatInt = toMoneyInt(
    ((invoiceNetInt + invoiceAdditionInt) * (Number(vatRate) || 0)) / 100
  )
  const invoiceGrossInt = invoiceNetInt + invoiceAdditionInt + invoiceVatInt
  const manualDebit = manualLines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0)
  const manualCredit = manualLines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0)

  const isInvoiceDirty =
    subtotal.trim() !== '' ||
    discountValue.trim() !== '' ||
    additionAmount.trim() !== '' ||
    additionNote.trim() !== '' ||
    discountKind !== 'none'
  const isJournalDirty =
    journalDescription.trim() !== '' ||
    manualLines.some(
      (l) => l.accountCode !== '' || l.debit !== '' || l.credit !== '' || l.department !== ''
    )

  const invoiceGuard = useUnsavedChangesGuard(isInvoiceDirty, (open) => {
    setInvoiceOpen(open)
    if (!open) setInvoiceErrors({})
  })
  const journalGuard = useUnsavedChangesGuard(isJournalDirty, (open) => {
    setManualJournalOpen(open)
    if (!open) setJournalErrors({})
  })

  async function refreshAccounting(): Promise<void> {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['accounting-invoices'] }),
      queryClient.invalidateQueries({ queryKey: ['accounting-journals'] }),
      queryClient.invalidateQueries({ queryKey: ['accounting-accounts'] }),
      queryClient.invalidateQueries({ queryKey: ['accounting-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['accounting-trial'] }),
      queryClient.invalidateQueries({ queryKey: ['parties'] })
    ])
  }

  function resetInvoiceForm(): void {
    setInvoiceNumber(nextInvoiceNumber())
    setCustomerId(0)
    setSubtotal('')
    setVatRate(String(settings.num('default_vat_pct', 14)))
    setDiscountKind('none')
    setDiscountValue('')
    setAdditionAmount('')
    setAdditionNote('')
    setDueDate(todayIso())
    setInvoiceErrors({})
  }

  function resetJournalForm(): void {
    setJournalNumber(nextJournalNumber())
    setJournalDescription('')
    setJournalDate(todayIso())
    setJournalErrors({})
    setManualLines([
      { accountCode: '', debit: '', credit: '', department: '' },
      { accountCode: '', debit: '', credit: '', department: '' }
    ])
  }

  async function createInvoice(event?: React.FormEvent): Promise<void> {
    event?.preventDefault()
    const parsed = invoiceSchema.safeParse({
      invoiceNumber,
      subtotal: Number(subtotal),
      vatRate: Number(vatRate),
      dueDate,
      discountKind,
      discountValue: Number(discountValue) || 0,
      additionAmount: Number(additionAmount) || 0
    })
    if (!parsed.success) {
      const errs: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '')
        errs[key] = issue.message
      }
      setInvoiceErrors(errs)
      return
    }
    setInvoiceErrors({})

    const targetCustomer = customerId || customersQuery.data?.[0]?.id
    if (!targetCustomer) {
      pushToast('error', t('accounting.noCustomer'))
      return
    }
    try {
      await window.api.createAndIssueInvoice({
        invoiceNumber: parsed.data.invoiceNumber,
        customerId: targetCustomer,
        totalAmount: parsed.data.subtotal,
        vatRate: parsed.data.vatRate,
        dueDate: parsed.data.dueDate,
        discountKind: parsed.data.discountKind,
        discountValue: parsed.data.discountValue,
        additionAmount: parsed.data.additionAmount,
        additionNote: additionNote.trim() || undefined
      })
      pushToast('success', t('accounting.issuedOk'))
      setInvoiceOpen(false)
      resetInvoiceForm()
      await refreshAccounting()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : 'Error')
    }
  }

  async function recordPayment(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!paymentTarget) return
    const parsed = paymentSchema.safeParse({ amount: Number(paymentAmount) })
    if (!parsed.success) {
      setPaymentError(parsed.error.issues[0]?.message ?? 'Invalid amount')
      return
    }
    setPaymentError('')
    try {
      await window.api.recordInvoicePayment({
        invoiceId: paymentTarget.id,
        amount: parsed.data.amount,
        method: paymentMethod
      })
      pushToast('success', t('accounting.paidOk'))
      setPaymentTarget(null)
      await refreshAccounting()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : 'Error')
    }
  }

  async function reverseInvoice(): Promise<void> {
    if (!reverseTarget) return
    try {
      await window.api.reverseInvoice(reverseTarget.id)
      pushToast('success', t('accounting.reversedOk'))
      setReverseTarget(null)
      await refreshAccounting()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : 'Error')
    }
  }

  async function createManualJournal(event?: React.FormEvent): Promise<void> {
    event?.preventDefault()
    const parsed = journalSchema.safeParse({
      entryNumber: journalNumber,
      description: journalDescription,
      entryDate: journalDate
    })
    if (!parsed.success) {
      const errs: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '')
        errs[key] = issue.message
      }
      setJournalErrors(errs)
      return
    }
    setJournalErrors({})

    if (Math.abs(manualDebit - manualCredit) > 0.00001 || manualDebit <= 0) {
      pushToast('error', t('accounting.unbalancedJournal'))
      return
    }
    try {
      await window.api.createManualJournal({
        entryNumber: parsed.data.entryNumber,
        description: parsed.data.description,
        entryDate: parsed.data.entryDate,
        lines: manualLines.map((line) => ({
          accountCode: line.accountCode,
          debit: Number(line.debit) || 0,
          credit: Number(line.credit) || 0,
          department: line.department.trim() || null
        }))
      })
      pushToast('success', t('accounting.manualJournalSaved'))
      setManualJournalOpen(false)
      resetJournalForm()
      await refreshAccounting()
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : 'Error')
    }
  }

  // Ctrl+S inside open creation modals
  useEffect(() => {
    function onSaveShortcut() {
      if (invoiceOpen) void createInvoice()
      else if (manualJournalOpen) void createManualJournal()
    }
    window.addEventListener('app:shortcut-save', onSaveShortcut)
    return () => window.removeEventListener('app:shortcut-save', onSaveShortcut)
  })

  function setManualLine(index: number, patch: Partial<ManualLine>): void {
    setManualLines((lines) =>
      lines.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line))
    )
  }

  const invoiceColumns = useMemo<ColumnDef<InvoiceDto, unknown>[]>(
    () => [
      {
        accessorKey: 'invoiceNumber',
        header: () => t('accounting.invoiceNumber'),
        cell: (cell) => <strong className="text-primary">{cell.getValue() as string}</strong>
      },
      { accessorKey: 'customerName', header: () => t('production.customer') },
      {
        accessorKey: 'issuedAt',
        header: () => t('accounting.issueDate'),
        cell: (cell) => (
          <span className="text-text-muted tabular-nums">
            {formatDate(cell.getValue() as string)}
          </span>
        )
      },
      {
        accessorKey: 'totalAmountInt',
        header: () => t('accounting.total'),
        meta: { align: 'numeric' },
        cell: (cell) => <strong>{formatMoney(cell.getValue() as number)}</strong>
      },
      {
        accessorKey: 'remainingInt',
        header: () => t('accounting.remaining'),
        meta: { align: 'numeric' },
        cell: ({ row }) => (
          <span
            className={
              row.original.remainingInt > 0
                ? 'font-bold text-danger'
                : 'font-bold text-success'
            }
          >
            {formatMoney(row.original.remainingInt)}
          </span>
        )
      },
      {
        id: 'costSnapshot',
        header: () => t('costing.snapshotShort'),
        meta: { align: 'numeric' },
        cell: ({ row }) => (
          <InvoiceCostCell invoiceId={row.original.id} orderId={row.original.orderId} />
        )
      },
      {
        id: 'status',
        header: () => t('production.status'),
        cell: ({ row }) => {
          const invoice = row.original
          if (invoice.status === 'reversed')
            return <StatusBadge tone="danger">{t('accounting.status.reversed')}</StatusBadge>
          if (invoice.remainingInt === 0)
            return <StatusBadge tone="success">{t('accounting.status.paid')}</StatusBadge>
          if (invoice.dueDate < todayIso())
            return <StatusBadge tone="danger">{t('accounting.status.overdue')}</StatusBadge>
          return <StatusBadge tone="warning">{t('accounting.status.issued')}</StatusBadge>
        }
      },
      {
        id: 'actions',
        header: () => t('parties.actions'),
        enableHiding: false,
        cell: ({ row }) => {
          const invoice = row.original
          return (
            <div className="flex flex-wrap gap-1.5">
              {invoice.status === 'issued' && invoice.remainingInt > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => {
                    setPaymentTarget(invoice)
                    setPaymentAmount(fromMoneyInt(invoice.remainingInt).toFixed(2))
                    setPaymentMethod('cash')
                    setPaymentError('')
                  }}
                >
                  {t('accounting.payBtn')}
                </Button>
              )}
              {invoice.status === 'issued' && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  onClick={() => setReverseTarget(invoice)}
                >
                  {t('accounting.reverseBtn')}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => setInvoiceDocsId(invoice.id)}
              >
                {t('accounting.invoiceDocs')}
              </Button>
            </div>
          )
        }
      }
    ],
    [t]
  )

  const journalColumns = useMemo<ColumnDef<JournalEntryDto, unknown>[]>(
    () => [
      {
        accessorKey: 'entryNumber',
        header: () => t('accounting.entryNumber'),
        cell: (cell) => <strong className="text-primary">{cell.getValue() as string}</strong>
      },
      { accessorKey: 'description', header: () => t('accounting.description') },
      {
        accessorKey: 'referenceType',
        header: () => t('accounting.source'),
        cell: (cell) => (
          <span className="text-text-muted">
            {t(`accounting.sources.${cell.getValue() as string}`)}
          </span>
        )
      },
      {
        accessorKey: 'totalDebitInt',
        header: () => t('accounting.debit'),
        meta: { align: 'numeric' },
        cell: (cell) => formatMoney(cell.getValue() as number)
      },
      {
        accessorKey: 'totalCreditInt',
        header: () => t('accounting.credit'),
        meta: { align: 'numeric' },
        cell: (cell) => formatMoney(cell.getValue() as number)
      },
      {
        accessorKey: 'createdAt',
        header: () => t('settings.date'),
        cell: (cell) => (
          <span className="text-text-muted tabular-nums">
            {formatDate(cell.getValue() as string)}
          </span>
        )
      },
      {
        id: 'actions',
        header: () => '',
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => setJournalTarget(row.original)}
          >
            {t('accounting.viewEntry')}
          </Button>
        )
      }
    ],
    [t]
  )

  const accountColumns = useMemo<ColumnDef<AccountDto, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: () => t('accounting.accountCode'),
        cell: (cell) => (
          <strong className="font-mono text-xs text-primary">{cell.getValue() as string}</strong>
        )
      },
      { accessorKey: 'name', header: () => t('accounting.accountName') },
      {
        accessorKey: 'accountType',
        header: () => t('accounting.accountType'),
        cell: (cell) => (
          <StatusBadge tone="neutral">
            {t(`accounting.types.${cell.getValue() as string}`)}
          </StatusBadge>
        )
      },
      {
        accessorKey: 'balanceInt',
        header: () => t('accounting.balance'),
        meta: { align: 'numeric' },
        cell: (cell) => <strong>{formatMoney(cell.getValue() as number)}</strong>
      },
      {
        id: 'actions',
        header: () => '',
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => setLedgerTarget(row.original)}
          >
            {t('accounting.ledger')}
          </Button>
        )
      }
    ],
    [t]
  )

  const trialColumns = useMemo<ColumnDef<TrialBalanceRowDto, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: () => t('accounting.accountCode'),
        cell: (cell) => (
          <span className="font-mono text-xs font-semibold text-primary">
            {cell.getValue() as string}
          </span>
        )
      },
      { accessorKey: 'name', header: () => t('accounting.accountName') },
      {
        accessorKey: 'debitBalanceInt',
        header: () => t('accounting.debitBalance'),
        meta: { align: 'numeric' },
        cell: (cell) => (
          <span className="font-bold">{formatMoney(cell.getValue() as number)}</span>
        )
      },
      {
        accessorKey: 'creditBalanceInt',
        header: () => t('accounting.creditBalance'),
        meta: { align: 'numeric' },
        cell: (cell) => (
          <span className="font-bold">{formatMoney(cell.getValue() as number)}</span>
        )
      },
      {
        id: 'ledger',
        header: () => t('accounting.openLedger'),
        cell: (cell) => {
          const row = cell.row.original
          return (
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                setGlAccountCode(row.code)
                setTab('general_ledger')
              }}
            >
              <Icon icon={BookOpen} size={14} />
              <span>{t('accounting.openLedger')}</span>
            </Button>
          )
        }
      }
    ],
    [t]
  )

  const trialTotals = useMemo(
    () =>
      (trialQuery.data ?? []).reduce(
        (totals, row) => ({
          debit: totals.debit + row.debitBalanceInt,
          credit: totals.credit + row.creditBalanceInt
        }),
        { debit: 0, credit: 0 }
      ),
    [trialQuery.data]
  )

  const isBalanced = summaryQuery.data?.trialDifferenceInt === 0
  const trialBalanced = trialTotals.debit === trialTotals.credit

  if (summaryQuery.isLoading) {
    return <PageSkeleton rows={6} />
  }

  return (
    <div className="flex flex-col gap-6 pb-6">
      <PageHeader
        title={t('accounting.title')}
        subtitle={t('accounting.subtitle')}
        actions={
          <>
            <ExcelExportButton kind="invoices" />
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => setManualJournalOpen(true)}
            >
              <Icon icon={BookPlus} size={14} />
              <span>{t('accounting.newJournal')}</span>
            </Button>
            <Button size="sm" type="button" onClick={() => setInvoiceOpen(true)}>
              <Icon icon={FilePlus2} size={14} />
              <span>{t('accounting.newInvoice')}</span>
            </Button>
          </>
        }
      />

      {/* KPI Row (Banking Liquidity Hero Card + Metrics) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <HeroCard
          label={t('accounting.cashAndBank')}
          value={formatMoney(summaryQuery.data?.cashAndBankInt ?? 0)}
          unit={t('app.currency')}
          footer={<span className="text-[11.5px]">{t('accounting.financialCenter')}</span>}
        >
          <Icon icon={Landmark} size={18} />
        </HeroCard>
        <KpiCard
          subtitle={t('accounting.invoicesTab')}
          title={t('accounting.receivables')}
          value={formatMoney(summaryQuery.data?.receivablesInt ?? 0)}
          unit={t('app.currency')}
          accentClass="text-warning"
          icon={<Icon icon={Wallet} size={18} />}
        />
        <KpiCard
          subtitle={t('accounting.performance')}
          title={t('accounting.netProfit')}
          value={formatMoney(summaryQuery.data?.netProfitInt ?? 0)}
          unit={t('app.currency')}
          accentClass={
            (summaryQuery.data?.netProfitInt ?? 0) < 0 ? 'text-danger' : 'text-success'
          }
          icon={<Icon icon={TrendingUp} size={18} />}
        />
        <KpiCard
          subtitle={t('accounting.trialBalanceTab')}
          title={t('accounting.trialStatus')}
          value={isBalanced ? t('accounting.balanced') : t('accounting.notBalanced')}
          accentClass={isBalanced ? 'text-success' : 'text-danger'}
          icon={<Icon icon={Scale} size={18} />}
        />
      </div>

      {/* Radix Tabs */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as Tab)}
        items={[
          { value: 'overview', label: t('accounting.overviewTab') },
          {
            value: 'invoices',
            label: t('accounting.invoicesTab'),
            badge: invoicesQuery.data?.length
          },
          {
            value: 'credit_notes',
            label: t('accounting.creditNotesTab')
          },
          {
            value: 'journals',
            label: t('accounting.journalsTab'),
            badge: journalsQuery.data?.length
          },
          {
            value: 'accounts',
            label: t('accounting.accountsTab'),
            badge: accountsQuery.data?.length
          },
          { value: 'trial', label: t('accounting.trialBalanceTab') },
          { value: 'general_ledger', label: t('accounting.generalLedgerTab') },
          { value: 'bank_recon', label: t('accounting.bankReconTab') },
          { value: 'cash_flow', label: t('accounting.cashFlowTab') },
          { value: 'cost_centers', label: t('accounting.costCentersTab') },
          { value: 'treasury_tax', label: 'الخزينة والضرائب والأصول والفترات' },
          { value: 'closing_statements', label: 'القوائم المالية والإقفال وفحص السلامة' }
        ]}
      >
        {tab === 'overview' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <Section
              className="xl:col-span-8"
              title={t('accounting.performance')}
              description={t('accounting.performanceHint')}
              actions={
                <StatusBadge tone={isBalanced ? 'success' : 'danger'}>
                  {isBalanced ? t('accounting.balanced') : t('accounting.notBalanced')}
                </StatusBadge>
              }
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <SummaryBlock
                  label={t('accounting.revenue')}
                  value={summaryQuery.data?.revenueInt ?? 0}
                  currency={t('app.currency')}
                />
                <SummaryBlock
                  label={t('accounting.expenses')}
                  value={summaryQuery.data?.expensesInt ?? 0}
                  currency={t('app.currency')}
                />
                <SummaryBlock
                  label={t('accounting.liabilities')}
                  value={summaryQuery.data?.liabilitiesInt ?? 0}
                  currency={t('app.currency')}
                />
              </div>
            </Section>

            <Section
              className="xl:col-span-4"
              title={t('accounting.quickActions')}
              description={t('accounting.quickActionsHint')}
            >
              <div className="flex flex-col gap-2">
                <Button type="button" onClick={() => setInvoiceOpen(true)}>
                  <Icon icon={FilePlus2} size={14} />
                  <span>{t('accounting.newInvoice')}</span>
                </Button>
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setManualJournalOpen(true)}
                >
                  <Icon icon={BookPlus} size={14} />
                  <span>{t('accounting.newJournal')}</span>
                </Button>
                <Button variant="ghost" type="button" onClick={() => setTab('trial')}>
                  <Icon icon={BookOpen} size={14} />
                  <span>{t('accounting.openTrialBalance')}</span>
                </Button>
              </div>
            </Section>
          </div>
        )}

        {tab === 'invoices' && (
          <DataTable
            data={invoicesQuery.data ?? []}
            columns={invoiceColumns}
            searchPlaceholder={t('accounting.invoiceSearch')}
            loading={invoicesQuery.isLoading}
            error={invoicesQuery.isError ? t('common.loadError') : null}
            onRetry={() => void invoicesQuery.refetch()}
          />
        )}

        {tab === 'credit_notes' && <AccCreditNotesTab />}

        {tab === 'journals' && (
          <DataTable
            data={journalsQuery.data ?? []}
            columns={journalColumns}
            searchPlaceholder={t('accounting.journalSearch')}
            loading={journalsQuery.isLoading}
            error={journalsQuery.isError ? t('common.loadError') : null}
            onRetry={() => void journalsQuery.refetch()}
          />
        )}

        {tab === 'accounts' && (
          <DataTable
            data={accountsQuery.data ?? []}
            columns={accountColumns}
            searchPlaceholder={t('accounting.accountSearch')}
            loading={accountsQuery.isLoading}
            error={accountsQuery.isError ? t('common.loadError') : null}
            onRetry={() => void accountsQuery.refetch()}
          />
        )}

        {tab === 'trial' && (
          <div className="flex flex-col gap-4">
            <div className="sys-card p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
              <div>
                <h2 className="text-base font-bold text-text">
                  {t('accounting.trialBalanceTitle')}
                </h2>
                <p className="text-xs text-text-subtle">{t('accounting.trialBalanceHint')}</p>
              </div>
              <StatusBadge tone={trialBalanced ? 'success' : 'danger'}>
                {trialBalanced ? t('accounting.balanced') : t('accounting.notBalanced')}
              </StatusBadge>
            </div>
            <DataTable
              data={trialQuery.data ?? []}
              columns={trialColumns}
              searchPlaceholder={t('accounting.accountSearch')}
              loading={trialQuery.isLoading}
              error={trialQuery.isError ? t('common.loadError') : null}
              onRetry={() => void trialQuery.refetch()}
              footerTotals={{
                name: t('accounting.trialBalanceTitle'),
                debitBalanceInt: `${t('accounting.totalDebit')}: ${formatMoney(trialTotals.debit)}`,
                creditBalanceInt: `${t('accounting.totalCredit')}: ${formatMoney(trialTotals.credit)}`
              }}
            />
          </div>
        )}
        {tab === 'general_ledger' && (
          <AccGeneralLedgerTab
            key={glAccountCode ?? 'all'}
            initialAccountCode={glAccountCode}
          />
        )}
        {tab === 'bank_recon' && <AccBankReconTab />}
        {tab === 'cash_flow' && <AccCashFlowTab />}
        {tab === 'cost_centers' && <AccCostCentersTab />}
        {tab === 'treasury_tax' && <AccPartATab />}
        {tab === 'closing_statements' && <AccPartBTab />}
      </Tabs>

      {/* New Invoice Modal */}
      <Modal
        open={invoiceOpen}
        onOpenChange={invoiceGuard.guardedOnOpenChange}
        title={t('accounting.newInvoice')}
        wide
      >
        <form
          onSubmit={(event) => void createInvoice(event)}
          className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr]"
        >
          <div className="sys-hero order-2 flex flex-col gap-3 p-5 lg:order-1">
            <p className="text-xs font-medium text-white/70">{t('accounting.invoicePreview')}</p>
            <div>
              <div className="text-2xl font-semibold tabular-nums text-white">
                {formatMoney(invoiceGrossInt)}
              </div>
              <div className="mt-0.5 text-xs text-white/60">{t('app.currency')}</div>
            </div>
            <div className="mt-1 space-y-1.5 border-t border-white/15 pt-3 text-xs">
              <div className="flex items-center justify-between text-white/70">
                <span>{t('accounting.subtotal')}</span>
                <span className="tabular-nums text-white/90">
                  {formatMoney(invoiceSubtotalInt)}
                </span>
              </div>
              {invoiceDiscountInt > 0 && (
                <div className="flex items-center justify-between text-white/70">
                  <span>{t('accounting.invoiceDiscount')}</span>
                  <span className="tabular-nums text-white/90">
                    - {formatMoney(invoiceDiscountInt)}
                  </span>
                </div>
              )}
              {invoiceAdditionInt > 0 && (
                <div className="flex items-center justify-between text-white/70">
                  <span>{t('accounting.invoiceAddition')}</span>
                  <span className="tabular-nums text-white/90">
                    {formatMoney(invoiceAdditionInt)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between text-white/70">
                <span>
                  {t('accounting.vatAmount')} {Number(vatRate) || 0}%
                </span>
                <span className="tabular-nums text-white/90">{formatMoney(invoiceVatInt)}</span>
              </div>
            </div>
            <Button variant="onHero" type="submit" className="mt-auto w-full">
              {t('accounting.issueAndPost')}
            </Button>
          </div>

          <div className="order-1 flex flex-col gap-4 lg:order-2">
            <Input
              label={t('accounting.invoiceNumber')}
              value={invoiceNumber}
              onChange={(event) => setInvoiceNumber(event.target.value)}
              error={invoiceErrors.invoiceNumber}
              required
            />
            <Select
              label={t('production.customer')}
              value={customerId || customersQuery.data?.[0]?.id || ''}
              onChange={(event) => setCustomerId(Number(event.target.value))}
            >
              {(customersQuery.data ?? []).map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </Select>
            <div className="grid grid-cols-2 gap-4">
              <Input
                label={t('accounting.subtotal')}
                type="number"
                min="0.01"
                step="0.01"
                value={subtotal}
                onChange={(event) => setSubtotal(event.target.value)}
                error={invoiceErrors.subtotal}
                required
              />
              <Input
                label={t('accounting.vatRate')}
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={vatRate}
                onChange={(event) => setVatRate(event.target.value)}
                error={invoiceErrors.vatRate}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Select
                label={t('accounting.discountKind')}
                value={discountKind}
                onChange={(event) => {
                  const next = event.target.value as 'none' | 'percent' | 'amount'
                  setDiscountKind(next)
                  if (next === 'none') setDiscountValue('')
                }}
              >
                <option value="none">{t('accounting.discountNone')}</option>
                <option value="percent">{t('accounting.discountPercent')}</option>
                <option value="amount">{t('accounting.discountAmount')}</option>
              </Select>
              <Input
                label={
                  discountKind === 'percent'
                    ? `${t('accounting.discountValue')} (%)`
                    : t('accounting.discountValue')
                }
                type="number"
                min="0"
                step="0.01"
                value={discountValue}
                onChange={(event) => setDiscountValue(event.target.value)}
                error={invoiceErrors.discountValue}
                disabled={discountKind === 'none'}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Input
                label={t('accounting.additionAmount')}
                type="number"
                min="0"
                step="0.01"
                value={additionAmount}
                onChange={(event) => setAdditionAmount(event.target.value)}
              />
              <Input
                label={t('accounting.additionNote')}
                value={additionNote}
                onChange={(event) => setAdditionNote(event.target.value)}
                placeholder={t('accounting.additionNotePlaceholder')}
              />
            </div>
            <Input
              label={t('accounting.dueDate')}
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              error={invoiceErrors.dueDate}
              required
            />
            <div className="flex justify-end">
              <Button
                variant="ghost"
                type="button"
                onClick={() => invoiceGuard.guardedOnOpenChange(false)}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal
        open={paymentTarget !== null}
        onOpenChange={(open) => !open && setPaymentTarget(null)}
        title={t('accounting.paymentModalTitle')}
      >
        <form onSubmit={(event) => void recordPayment(event)} className="flex flex-col gap-4">
          <div className="rounded-xl bg-surface-subtle border border-border p-4 text-sm">
            <div className="flex justify-between">
              <span className="font-semibold text-text">{paymentTarget?.invoiceNumber}</span>
              <strong className="tabular-nums text-text">
                {formatMoney(paymentTarget?.remainingInt ?? 0)} {t('app.currency')}
              </strong>
            </div>
            <p className="text-text-muted text-xs mt-1">{t('accounting.paymentHint')}</p>
          </div>
          <Input
            label={t('accounting.amount')}
            type="number"
            min="0.01"
            max={
              paymentTarget
                ? fromMoneyInt(paymentTarget.remainingInt).toFixed(2)
                : undefined
            }
            step="0.01"
            value={paymentAmount}
            onChange={(event) => setPaymentAmount(event.target.value)}
            error={paymentError || undefined}
            required
          />
          <Select
            label={t('accounting.method')}
            value={paymentMethod}
            onChange={(event) => setPaymentMethod(event.target.value as 'cash' | 'bank')}
          >
            <option value="cash">{t('accounting.cash')}</option>
            <option value="bank">{t('accounting.bank')}</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setPaymentTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('accounting.postPayment')}</Button>
          </div>
        </form>
      </Modal>

      {/* Manual Journal Modal */}
      <Modal
        open={manualJournalOpen}
        onOpenChange={journalGuard.guardedOnOpenChange}
        title={t('accounting.newJournal')}
        wide
      >
        <form
          onSubmit={(event) => void createManualJournal(event)}
          className="flex flex-col gap-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label={t('accounting.entryNumber')}
              value={journalNumber}
              onChange={(event) => setJournalNumber(event.target.value)}
              error={journalErrors.entryNumber}
              required
            />
            <Input
              label={t('settings.date')}
              type="date"
              value={journalDate}
              onChange={(event) => setJournalDate(event.target.value)}
              error={journalErrors.entryDate}
              required
            />
          </div>
          <Input
            label={t('accounting.description')}
            value={journalDescription}
            onChange={(event) => setJournalDescription(event.target.value)}
            error={journalErrors.description}
            required
          />
          <div className="rounded-xl border border-border overflow-hidden">
            <div className="grid grid-cols-[minmax(0,1fr)_100px_100px_130px_36px] gap-2 items-center bg-surface-subtle px-3 py-2 text-xs font-semibold text-text-muted">
              <span>{t('accounting.accountName')}</span>
              <span>{t('accounting.debit')}</span>
              <span>{t('accounting.credit')}</span>
              <span>{t('accounting.costCentersTab')}</span>
              <span />
            </div>
            {manualLines.map((line, index) => (
              <div
                key={index}
                className="grid grid-cols-[minmax(0,1fr)_100px_100px_130px_36px] gap-2 items-center px-3 py-2 border-t border-border"
              >
                <select
                  value={line.accountCode}
                  onChange={(event) =>
                    setManualLine(index, { accountCode: event.target.value })
                  }
                  className="h-[var(--control-h)] min-w-0 rounded-lg bg-surface border border-border-strong px-2 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                >
                  <option value="">{t('accounting.selectAccount')}</option>
                  {(accountsQuery.data ?? []).map((account) => (
                    <option key={account.id} value={account.code}>
                      {account.code} — {account.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.debit}
                  onChange={(event) =>
                    setManualLine(index, {
                      debit: event.target.value,
                      credit: event.target.value ? '' : line.credit
                    })
                  }
                  className="h-[var(--control-h)] min-w-0 rounded-lg bg-surface border border-border-strong px-2 text-sm text-text tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.credit}
                  onChange={(event) =>
                    setManualLine(index, {
                      credit: event.target.value,
                      debit: event.target.value ? '' : line.debit
                    })
                  }
                  className="h-[var(--control-h)] min-w-0 rounded-lg bg-surface border border-border-strong px-2 text-sm text-text tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <select
                  value={line.department}
                  onChange={(event) => setManualLine(index, { department: event.target.value })}
                  aria-label={t('accounting.costCentersTab')}
                  className="h-[var(--control-h)] min-w-0 rounded-lg bg-surface border border-border-strong px-2 text-sm text-text outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                >
                  <option value="">{t('accounting.deptOptional')}</option>
                  {(costCentersQuery.data ?? []).map((center) => (
                    <option key={center.id} value={center.name}>
                      {center.code} — {center.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={t('accounting.removeLine')}
                  disabled={manualLines.length <= 2}
                  onClick={() =>
                    setManualLines((lines) =>
                      lines.filter((_, lineIndex) => lineIndex !== index)
                    )
                  }
                  className="text-danger"
                >
                  <Icon icon={Trash2} size={14} />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() =>
                setManualLines((lines) => [
                  ...lines,
                  { accountCode: '', debit: '', credit: '', department: '' }
                ])
              }
            >
              <Icon icon={Plus} size={14} />
              <span>{t('accounting.addLine')}</span>
            </Button>
            <div
              className={`text-sm font-bold tabular-nums ${
                Math.abs(manualDebit - manualCredit) < 0.00001 && manualDebit > 0
                  ? 'text-success'
                  : 'text-danger'
              }`}
            >
              {t('accounting.debit')}: {manualDebit.toFixed(2)} · {t('accounting.credit')}:{' '}
              {manualCredit.toFixed(2)}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              type="button"
              onClick={() => journalGuard.guardedOnOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('accounting.postJournal')}</Button>
          </div>
        </form>
      </Modal>

      {/* Journal Entry Details Drawer */}
      <Drawer
        open={journalTarget !== null}
        onOpenChange={(open) => !open && setJournalTarget(null)}
        title={
          journalTarget
            ? `${t('accounting.entryDetails')} — ${journalTarget.entryNumber}`
            : t('accounting.entryDetails')
        }
        description={journalTarget?.description}
      >
        <div className="rounded-xl border border-border overflow-hidden">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="bg-surface-subtle text-xs font-semibold text-text-muted border-b border-border">
                <th className="py-2.5 px-3">{t('accounting.accountName')}</th>
                <th className="py-2.5 px-3 text-left">{t('accounting.debit')}</th>
                <th className="py-2.5 px-3 text-left">{t('accounting.credit')}</th>
              </tr>
            </thead>
            <tbody className="text-sm divide-y divide-border">
              {(journalLinesQuery.data ?? []).map((line) => (
                <tr key={line.id}>
                  <td className="py-2.5 px-3">
                    <strong className="font-mono text-xs text-primary">
                      {line.accountCode}
                    </strong>{' '}
                    — {line.accountName}
                  </td>
                  <td className="py-2.5 px-3 text-left tabular-nums">
                    {formatMoney(line.debitInt)}
                  </td>
                  <td className="py-2.5 px-3 text-left tabular-nums">
                    {formatMoney(line.creditInt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Drawer>

      {/* Account Ledger Modal */}
      <Modal
        open={ledgerTarget !== null}
        onOpenChange={(open) => !open && setLedgerTarget(null)}
        title={
          ledgerQuery.data
            ? `${t('accounting.ledger')} — ${ledgerQuery.data.account.code} ${ledgerQuery.data.account.name}`
            : t('accounting.ledger')
        }
        wide
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-xl bg-surface-subtle border border-border p-3.5 flex justify-between items-center text-sm">
            <span className="text-text-muted">{t('accounting.openingBalance')}</span>
            <strong className="tabular-nums text-text">
              {formatMoney(ledgerQuery.data?.openingBalanceInt ?? 0)} {t('app.currency')}
            </strong>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-surface-subtle text-xs font-semibold text-text-muted border-b border-border">
                  <th className="py-2.5 px-3">{t('settings.date')}</th>
                  <th className="py-2.5 px-3">{t('accounting.entryNumber')}</th>
                  <th className="py-2.5 px-3">{t('accounting.description')}</th>
                  <th className="py-2.5 px-3 text-left">{t('accounting.debit')}</th>
                  <th className="py-2.5 px-3 text-left">{t('accounting.credit')}</th>
                  <th className="py-2.5 px-3 text-left">{t('accounting.balance')}</th>
                </tr>
              </thead>
              <tbody className="text-sm divide-y divide-border">
                {(ledgerQuery.data?.movements ?? []).map((movement) => (
                  <tr key={movement.id} className="hover:bg-bg/60 transition-colors">
                    <td className="py-2.5 px-3 text-text-muted tabular-nums">
                      {formatDate(movement.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 text-primary font-bold">
                      {movement.entryNumber}
                    </td>
                    <td className="py-2.5 px-3">{movement.description}</td>
                    <td className="py-2.5 px-3 text-left tabular-nums">
                      {formatMoney(movement.debitInt)}
                    </td>
                    <td className="py-2.5 px-3 text-left tabular-nums">
                      {formatMoney(movement.creditInt)}
                    </td>
                    <td className="py-2.5 px-3 text-left tabular-nums font-bold">
                      {formatMoney(movement.balanceAfterInt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>

      {/* Reverse invoice confirmation */}
      <ConfirmDialog
        open={reverseTarget !== null}
        onOpenChange={(open) => !open && setReverseTarget(null)}
        title={t('accounting.reverseBtn')}
        message={
          reverseTarget?.paidAmountInt
            ? t('accounting.reverseWithPayments')
            : t('accounting.reverseInvoiceMessage')
        }
        danger
        onConfirm={() => void reverseInvoice()}
      />

      {/* Unsaved changes guards for invoice / manual journal modals */}
      <ConfirmDialog
        open={invoiceGuard.confirmDiscardOpen}
        onOpenChange={invoiceGuard.setConfirmDiscardOpen}
        title={t('hr.unsavedTitle')}
        message={t('hr.unsavedMsg')}
        danger
        onConfirm={invoiceGuard.confirmDiscard}
      />
      <ConfirmDialog
        open={journalGuard.confirmDiscardOpen}
        onOpenChange={journalGuard.setConfirmDiscardOpen}
        title={t('hr.unsavedTitle')}
        message={t('hr.unsavedMsg')}
        danger
        onConfirm={journalGuard.confirmDiscard}
      />

      <DocumentPreviewModal
        open={invoiceDocsId !== null}
        onClose={() => setInvoiceDocsId(null)}
        kind="invoice"
        id={invoiceDocsId ?? 0}
      />
    </div>
  )
}

function SummaryBlock({
  label,
  value,
  currency
}: {
  label: string
  value: number
  currency: string
}) {
  return (
    <div className="rounded-xl bg-surface-subtle border border-border p-4">
      <p className="text-xs font-semibold text-text-muted">{label}</p>
      <strong className="block mt-1.5 text-lg font-bold text-text tabular-nums">
        {formatMoney(value)} <span className="text-xs font-normal text-text-muted">{currency}</span>
      </strong>
    </div>
  )
}
