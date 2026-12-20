import { useCallback, useState } from 'react'
import { statusLabel } from '@renderer/lib/status'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FileDown, Printer } from 'lucide-react'
import type { DtfTechnicianSheetDto } from '@shared/contracts'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { Modal } from '@renderer/components/ui/Modal'
import { useToastStore } from '@renderer/components/ui/Toast'
import { ProfitBreakEvenCard } from '@renderer/components/shared/ProfitBreakEvenCard'
import { localIsoDate } from '@renderer/lib/format'

export function DtfOrdersTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const ordersQ = useQuery({ queryKey: ['dtf-orders-v2'], queryFn: () => window.api.listDtfOrdersV2() })
  const customersQ = useQuery({ queryKey: ['parties', 'customer'], queryFn: () => window.api.listParties('customer') })

  const [selectedId, setSelectedId] = useState<number>(0)
  const [serviceType, setServiceType] = useState<'film_only' | 'pressing'>('film_only')
  const [sourceType, setSourceType] = useState<'external' | 'internal_sewing'>('external')
  const [customerId, setCustomerId] = useState<number>(1)
  const [jobName, setJobName] = useState('')
  const [qty, setQty] = useState('')
  const [sellingTotal, setSellingTotal] = useState('')
  const [matCost, setMatCost] = useState<number | null>(null)
  const [profitPct, setProfitPct] = useState<number | null>(null)
  const handleApplySelling = useCallback(
    (res: { totalPriceEgp: number }) => {
      if (res.totalPriceEgp > 0) setSellingTotal(String(res.totalPriceEgp))
    },
    []
  )

  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewHtml, setPreviewHtml] = useState('')
  const [previewData, setPreviewData] = useState<DtfTechnicianSheetDto | null>(null)

  const today = localIsoDate()

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const created = await window.api.createDtfOrderV2({
        serviceType,
        sourceType,
        customerId: customerId || (customersQ.data?.[0]?.id ?? 1),
        jobName,
        qualityMode: 'normal',
        whiteInkMode: true,
        priority: 'normal',
        shiftName: t('dtf.defaultShift'),
        supervisorName: t('dtf.defaultSupervisor'),
        startDate: today,
        dueDate: today,
        isRush: false,
        isSpecialFilm: false,
        sellingPriceTotal: Number(sellingTotal) || 0,
        approveImmediately: true,
        designs: [
          {
            designName: jobName,
            imagePath: '',
            widthCm: 20,
            heightCm: 25,
            qty: Number(qty) || 20,
            allowRotation: true,
            customerApproved: true,
            notes: ''
          }
        ],
        ...(serviceType === 'pressing'
          ? {
              garments: [
                {
                  garmentType: t('dtf.defaultGarmentType'),
                  fabricType: 'cotton',
                  size: 'L',
                  garmentColor: t('dtf.defaultGarmentColor'),
                  qty: Number(qty) || 20,
                  blanksSource: 'customer'
                }
              ]
            }
          : {})
      })
      pushToast('success', `${t('dtf.createdOk')}: ${created.orderNumber}`)
      setSelectedId(created.id)
      await qc.invalidateQueries({ queryKey: ['dtf-orders-v2'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleCreateSheet = async () => {
    const approvedIds = (ordersQ.data ?? [])
      .filter((o) => o.status === 'approved')
      .map((o) => o.id)
    if (approvedIds.length === 0) {
      pushToast('warning', t('dtf.noApprovedOrders'))
      return
    }
    try {
      const sh = await window.api.createDtfSheet({ orderIds: approvedIds, qualityMode: 'normal' })
      pushToast('success', t('dtf.sheetCreated', { number: sh.sheetNumber, meters: sh.plannedLengthM.toFixed(2) }))
      await qc.invalidateQueries({ queryKey: ['dtf-sheets'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const openPreview = async (oid: number) => {
    try {
      const res = await window.api.previewDtfTechSheet(oid)
      setPreviewData(res.data)
      setPreviewHtml(res.html)
      setPreviewOpen(true)
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('dtf.createBtn')}>
        <form onSubmit={handleCreate} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
          <Select label={t('dtf.serviceTypeLabel')} value={serviceType} onChange={(e) => setServiceType(e.target.value as 'film_only' | 'pressing')}>
            <option value="film_only">{t('dtf.serviceFilmOnly')}</option>
            <option value="pressing">{t('dtf.servicePressing')}</option>
          </Select>
          <Select label={t('silkscreen.sourceLabel')} value={sourceType} onChange={(e) => setSourceType(e.target.value as 'external' | 'internal_sewing')}>
            <option value="external">{t('silkscreen.sourceExternal')}</option>
            <option value="internal_sewing">{t('silkscreen.sourceInternal')}</option>
          </Select>
          <Select label={t('sewing.customer')} value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
            {(customersQ.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Input label={t('dtf.jobName')} value={jobName} onChange={(e) => setJobName(e.target.value)} required />
          <Input label={t('dtf.qty')} type="number" value={qty} onChange={(e) => setQty(e.target.value)} required />
          <Input label={t('dtf.sellingTotal')} type="number" value={sellingTotal} onChange={(e) => setSellingTotal(e.target.value)} />
          <Button type="submit" size="sm">{t('dtf.createBtn')}</Button>
          <Button type="button" variant="secondary" size="sm" onClick={handleCreateSheet}>
            {t('dtf.createSheetBtn')}
          </Button>
          <div className="col-span-full mt-2">
            <ProfitBreakEvenCard
              qty={Math.max(1, Number(qty) || 1)}
              unitLabel={t('dtf.unitTransfer')}
              materialCostTotalEgp={matCost}
              onMaterialCostChange={setMatCost}
              fixedSetupCostEgp={0}
              otherVariableCostTotalEgp={0}
              profitPct={profitPct}
              onProfitPctChange={setProfitPct}
              onApplySellingPrice={handleApplySelling}
            />
          </div>
        </form>
      </Section>

      <Section title={t('dtf.tabOrders')}>
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('sewing.orderNumber')}</th>
                <th className="py-2 px-3">{t('sewing.customer')}</th>
                <th className="py-2 px-3">{t('dtf.jobName')}</th>
                <th className="py-2 px-3">{t('dtf.qty')}</th>
                <th className="py-2 px-3">{t('dtf.colEstimated')}</th>
                <th className="py-2 px-3">{t('dtf.colActual')}</th>
                <th className="py-2 px-3">{t('common.status')}</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody>
              {(ordersQ.data ?? []).map((o) => (
                <tr
                  key={o.id}
                  onClick={() => setSelectedId(o.id)}
                  className={`border-b border-border/40 cursor-pointer ${selectedId === o.id ? 'bg-primary/5' : ''}`}
                >
                  <td className="py-2 px-3 font-mono font-bold">{o.orderNumber}</td>
                  <td className="py-2 px-3">{o.customerName}</td>
                  <td className="py-2 px-3">{o.jobName}</td>
                  <td className="py-2 px-3 tabular-nums">{o.qty}</td>
                  <td className="py-2 px-3 tabular-nums">
                    {o.estimatedCostInt !== null ? fromMoneyInt(o.estimatedCostInt).toFixed(2) : '—'}
                  </td>
                  <td className="py-2 px-3 tabular-nums">
                    {o.actualCostInt !== null ? fromMoneyInt(o.actualCostInt).toFixed(2) : '—'}
                  </td>
                  <td className="py-2 px-3"><Badge tone="info">{statusLabel(t, o.status)}</Badge></td>
                  <td className="py-2 px-3">
                    <Button size="sm" variant="ghost" onClick={() => void openPreview(o.id)}>
                      <Printer className="w-3.5 h-3.5 ml-1" />
                      {t('dtf.techSheet')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Modal open={previewOpen} onOpenChange={setPreviewOpen} title={t('dtf.previewTitle')} wide>
        <div className="space-y-3">
          {previewData && previewData.missingWarnings.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {previewData.missingWarnings.map((w, i) => (
                <Badge key={i} tone="warning">{w}</Badge>
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={async () => {
                if (!previewData) return
                const res = await window.api.printDtfTechSheetPdf(previewData.orderId, 1)
                if (!res.canceled) pushToast('success', t('common.exportedOk'))
              }}
            >
              <FileDown className="w-4 h-4 ml-1" />
              {t('silkscreen.savePdfBtn')}
            </Button>
          </div>
          <iframe title="DTF Sheet" srcDoc={previewHtml} className="w-full h-[520px] border rounded bg-surface" />
        </div>
      </Modal>
    </div>
  )
}
