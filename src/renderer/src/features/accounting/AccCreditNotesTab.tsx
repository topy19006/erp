import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileMinus2, Printer, Plus } from 'lucide-react'
import type { CreditNoteDto } from '@shared/contracts'
import { formatDate, formatMoney, localIsoDate } from '@renderer/lib/format'
import { Button } from '@renderer/components/ui/Button'
import { Badge, EmptyState } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'

/**
 * تبويب إشعارات الدائنة: إنشاء إشعار على فاتورة مُصدرة، عرض الإشعارات، وطبع الإشعار PDF.
 * المستند نفسه يُنشأ في الباك إند (creditNotes.ts) بقيد محاسبي كامل وتخفيض رصيد العميل.
 */
export function AccCreditNotesTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const notesQ = useQuery({ queryKey: ['credit-notes'], queryFn: () => window.api.listCreditNotes() })
  const invoicesQ = useQuery({ queryKey: ['invoices'], queryFn: () => window.api.listInvoices() })

  const [open, setOpen] = useState(false)
  const [invoiceId, setInvoiceId] = useState('')
  const [amount, setAmount] = useState('')
  const [issueDate, setIssueDate] = useState(localIsoDate())
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  const notes = notesQ.data ?? []

  /** الفواتير المؤهلة: مُصدرة وبدون إشعار دائن مُصدر بالفعل. */
  const eligibleInvoices = useMemo(() => {
    const invoices = invoicesQ.data ?? []
    const credited = new Set(notes.filter((n) => n.status === 'issued').map((n) => n.invoiceId))
    return invoices.filter((inv) => inv.status === 'issued' && !credited.has(inv.id))
  }, [invoicesQ.data, notes])

  const selectedInvoice = eligibleInvoices.find((inv) => String(inv.id) === invoiceId)

  const createMutation = useMutation({
    mutationFn: () =>
      window.api.createCreditNote({
        invoiceId: Number(invoiceId),
        issueDate,
        reason: reason.trim(),
        ...(amount.trim() ? { amount: Number(amount) } : {})
      }),
    onSuccess: (note: CreditNoteDto) => {
      pushToast('success', t('accounting.creditNoteCreated', { number: note.noteNumber }))
      setOpen(false)
      setInvoiceId('')
      setAmount('')
      setReason('')
      setError(null)
      void qc.invalidateQueries({ queryKey: ['credit-notes'] })
      void qc.invalidateQueries({ queryKey: ['invoices'] })
      void qc.invalidateQueries({ queryKey: ['accounting-summary'] })
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : String(err))
  })

  const printMutation = useMutation({
    mutationFn: (creditNoteId: number) => window.api.printCreditNotePdf(creditNoteId),
    onSuccess: (res: { canceled: boolean; filePath?: string }) => {
      if (!res.canceled && res.filePath) pushToast('success', t('accounting.creditNotePrinted'))
    },
    onError: (err: unknown) =>
      pushToast('error', err instanceof Error ? err.message : String(err))
  })

  function submit() {
    setError(null)
    if (!invoiceId) return setError(t('accounting.creditNoteInvoiceRequired'))
    if (reason.trim().length < 3) return setError(t('accounting.creditNoteReasonRequired'))
    if (amount.trim() && !(Number(amount) > 0)) return setError(t('accounting.creditNoteAmountInvalid'))
    createMutation.mutate()
  }

  return (
    <div className="flex flex-col gap-4">
      <Section
        title={t('accounting.creditNotesTitle')}
        description={t('accounting.creditNotesDesc')}
        actions={
          <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
            <Plus size={14} />
            <span>{t('accounting.newCreditNote')}</span>
          </Button>
        }
      >
        {notes.length === 0 ? (
          <EmptyState
            icon={<FileMinus2 size={22} />}
            title={t('accounting.noCreditNotes')}
            description={t('accounting.noCreditNotesDesc')}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-text-muted text-xs">
                  <th className="text-right py-2 px-2 font-semibold">{t('accounting.creditNoteNumber')}</th>
                  <th className="text-right py-2 px-2 font-semibold">{t('accounting.creditNoteInvoice')}</th>
                  <th className="text-right py-2 px-2 font-semibold">{t('production.customer')}</th>
                  <th className="text-right py-2 px-2 font-semibold">{t('common.date')}</th>
                  <th className="text-right py-2 px-2 font-semibold">{t('accounting.creditNoteReason')}</th>
                  <th className="text-right py-2 px-2 font-semibold">{t('accounting.total')}</th>
                  <th className="text-right py-2 px-2 font-semibold">{t('common.status')}</th>
                  <th className="py-2 px-2" />
                </tr>
              </thead>
              <tbody>
                {notes.map((note) => (
                  <tr key={note.id} className="border-t border-border">
                    <td className="py-2 px-2 font-semibold tabular-nums">{note.noteNumber}</td>
                    <td className="py-2 px-2 tabular-nums">{note.invoiceNumber}</td>
                    <td className="py-2 px-2">{note.customerName}</td>
                    <td className="py-2 px-2 tabular-nums">{formatDate(note.issueDate)}</td>
                    <td className="py-2 px-2 text-text-muted max-w-64 truncate" title={note.reason}>
                      {note.reason}
                    </td>
                    <td className="py-2 px-2 tabular-nums font-semibold">
                      {formatMoney(note.totalInt)}
                    </td>
                    <td className="py-2 px-2">
                      <Badge tone={note.status === 'cancelled' ? 'danger' : 'success'}>
                        {note.status === 'cancelled'
                          ? t('accounting.creditNoteCancelled')
                          : t('accounting.creditNoteIssued')}
                      </Badge>
                    </td>
                    <td className="py-2 px-2 text-left">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => printMutation.mutate(note.id)}
                        loading={printMutation.isPending && printMutation.variables === note.id}
                      >
                        <Printer size={14} />
                        <span>{t('accounting.printCreditNote')}</span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Modal
        open={open}
        onOpenChange={setOpen}
        title={t('accounting.newCreditNote')}
        description={t('accounting.newCreditNoteDesc')}
      >
        <div className="flex flex-col gap-3">
          <Select
            label={t('accounting.creditNoteInvoice')}
            value={invoiceId}
            onChange={(e) => {
              setInvoiceId(e.target.value)
              setAmount('')
            }}
          >
            <option value="">{t('common.selectPlaceholder')}</option>
            {eligibleInvoices.map((inv) => (
              <option key={inv.id} value={String(inv.id)}>
                {inv.invoiceNumber} — {inv.customerName} — {formatMoney(inv.totalAmountInt)}
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t('accounting.creditNoteAmountOptional')}
              type="number"
              step="0.01"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={
                selectedInvoice ? formatMoney(selectedInvoice.totalAmountInt) : '0.00'
              }
            />
            <Input
              label={t('common.date')}
              type="date"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
            />
          </div>
          <Input
            label={t('accounting.creditNoteReason')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('accounting.creditNoteReasonPlaceholder')}
          />
          {error && <p className="text-xs font-semibold text-danger">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" size="sm" onClick={submit} loading={createMutation.isPending}>
              {t('accounting.issueCreditNote')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
