import { useState } from 'react'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Barcode, ClipboardCheck, FileDown, FileSpreadsheet, QrCode, Search } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { SectionExportBar } from '@renderer/components/shared/SectionExportBar'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney } from '@renderer/lib/format'
import { toMoneyInt } from '@shared/money'

type ScanResult = Awaited<ReturnType<typeof window.api.resolveScanBarcode>>

/** وصف مقروء لنتيجة مسح الباركود بدل ما نطبع كائن JSON خام للمستخدم. */
function scanKindLabel(res: NonNullable<ScanResult>): string {
  switch (res.kind) {
    case 'item':
      return `صنف — ${res.name} (${res.sku})`
    case 'lot':
      return `لوط — ${res.lotNo} · ${res.itemName}`
    case 'roll':
      return `رول — ${res.rollNo} · ${res.itemName}`
    case 'bin':
      return `موقع تخزين — ${res.binCode}`
    default:
      return ''
  }
}

export function Inv2PartBTab({
  onExportValuation,
  onExportStockByLocationPdf
}: {
  /** تصدير تقييم المخزون (كان في هيدر صفحة المخزن) — الشريط بقى مكان التصدير الوحيد. */
  onExportValuation?: () => void
  onExportStockByLocationPdf?: () => void
} = {}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const itemsQ = useQuery({ queryKey: ['inv2-items'], queryFn: () => window.api.listItemMaster() })
  const binsQ = useQuery({ queryKey: ['inv2-bins'], queryFn: () => window.api.listInvBins() })
  const widgetsQ = useQuery({
    queryKey: ['inv2-widgets'],
    queryFn: () => window.api.getInvDashboardWidgets()
  })

  const [binLoc, setBinLoc] = useState('MAIN')
  const [binCode, setBinCode] = useState('')
  const [scanInput, setScanInput] = useState('')
  const [scanRes, setScanRes] = useState<Awaited<ReturnType<typeof window.api.resolveScanBarcode>>>(null)

  const [countLoc, setCountLoc] = useState('MAIN')
  const [isBlind, setIsBlind] = useState(true)
  const [sessionId, setSessionId] = useState<number>(0)
  const countQ = useQuery({
    queryKey: ['inv2-count', sessionId],
    queryFn: () => window.api.getCountSession(sessionId),
    enabled: sessionId > 0
  })

  const [cardItemId, setCardItemId] = useState<number>(0)
  const cardQ = useQuery({
    queryKey: ['inv2-card', cardItemId],
    queryFn: () => window.api.getStockCard({ itemId: cardItemId }),
    enabled: cardItemId > 0
  })

  const [repKind, setRepKind] = useState<
    | 'stock_by_location_owner'
    | 'valuation_vs_ledger'
    | 'low_stock_reorder'
    | 'slow_dead_stock'
    | 'abc_by_value'
    | 'expiring_lots'
    | 'quarantine_rejected'
  >('valuation_vs_ledger')
  const repQ = useQuery({
    queryKey: ['inv2-report', repKind],
    queryFn: () => window.api.getInv2Report(repKind)
  })

  const binMut = useMutation({
    mutationFn: () => window.api.saveInvBin({ locationCode: binLoc, binCode }),
    onSuccess: () => {
      setBinCode('')
      pushToast('success', t('inventory.inv2BinAdded'))
      void qc.invalidateQueries({ queryKey: ['inv2-bins'] })
    }
  })

  return (
    <div className="space-y-4">
      {widgetsQ.data && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-xs">
          <div className="p-3 bg-surface border rounded-lg">{t('inventory.inv2WidgetLowStock')} <strong>{widgetsQ.data.lowStockCount}</strong></div>
          <div className="p-3 bg-surface border rounded-lg">{t('inventory.inv2WidgetReorder')} <strong>{widgetsQ.data.itemsToReorder}</strong></div>
          <div className="p-3 bg-surface border rounded-lg">{t('inventory.inv2WidgetOpenCounts')} <strong>{widgetsQ.data.pendingCounts}</strong></div>
          <div className="p-3 bg-surface border rounded-lg">{t('inventory.inv2WidgetQuarantine')} <strong>{widgetsQ.data.quarantineItems}</strong></div>
          <div className="p-3 bg-surface border rounded-lg">{t('inventory.inv2WidgetExpiring')} <strong>{widgetsQ.data.expiringLots}</strong></div>
          <div className="p-3 bg-surface border rounded-lg">
            {t('inventory.inv2WidgetValuation')}{' '}
            <strong dir="ltr" className="tabular-nums">
              {widgetsQ.data.valuationTotalEgp == null
                ? '—'
                : `${formatMoney(toMoneyInt(widgetsQ.data.valuationTotalEgp))} ${t('common.currencyEgp')}`}
            </strong>
          </div>
        </div>
      )}

      <Section title={t('inventory.inv2ScannerTitle')}>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label={t('inventory.inv2ScanPlaceholder')}
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === 'Enter' && scanInput.trim()) {
                const res = await window.api.resolveScanBarcode(scanInput)
                setScanRes(res)
              }
            }}
          />
          <Button
            variant="secondary"
            onClick={async () => setScanRes(await window.api.resolveScanBarcode(scanInput))}
          >
            <Search className="w-4 h-4 ml-1" />{t('inventory.inv2SearchByCode')}
          </Button>
          <Button
            onClick={() => {
              const labels = (itemsQ.data ?? []).slice(0, 12).map((i) => ({
                code: String(i.code || i.sku),
                title: String(i.name),
                subtitle: String(i.sku)
              }))
              if (labels.length > 0) void window.api.exportBarcodeLabelsPdf(labels, 'a4_grid')
            }}
          >
            <Barcode className="w-4 h-4 ml-1" />{t('inventory.inv2PrintA4')}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              const labels = (itemsQ.data ?? []).slice(0, 6).map((i) => ({
                code: String(i.code || i.sku),
                title: String(i.name)
              }))
              if (labels.length > 0) void window.api.exportBarcodeLabelsPdf(labels, 'thermal')
            }}
          >
            <QrCode className="w-4 h-4 ml-1" />{t('inventory.inv2ThermalLabel')}
          </Button>
        </div>
        {scanRes && (
          <div className="mt-2 sys-notice sys-notice-success">
            {t('inventory.inv2ScanResult')} <strong>{scanKindLabel(scanRes)}</strong>
          </div>
        )}
      </Section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Section title={t('inventory.inv2BinsTitle')}>
          <div className="flex gap-2 items-end mb-3">
            <Select label={t('inventory.inv2Location')} value={binLoc} onChange={(e) => setBinLoc(e.target.value)}>
              <option value="MAIN">{t('inventory.inv2LocMain')}</option>
              <option value="SEWING">{t('inventory.inv2LocSewing')}</option>
              <option value="SILKSCREEN">{t('inventory.inv2LocSilk')}</option>
              <option value="DTF">DTF</option>
              <option value="LC">{t('inventory.inv2LocLc')}</option>
            </Select>
            <Input label={t('inventory.inv2BinCode')} value={binCode} onChange={(e) => setBinCode(e.target.value)} />
            <Button onClick={() => binMut.mutate()} disabled={!binCode.trim()}>{t('inventory.inv2AddBin')}</Button>
          </div>
          <div className="text-xs space-y-1">
            {(binsQ.data ?? []).map((b) => {
              const row = b as Record<string, unknown>
              return (
                <div key={String(row.id)} className="p-2 bg-surface-subtle rounded border flex justify-between">
                  <span>{String(row.locationName)}</span>
                  <strong className="font-mono">{String(row.binCode)}</strong>
                </div>
              )
            })}
          </div>
        </Section>

        <Section
          title={t('inventory.inv2CountTitle')}
          actions={<ExportDatasetMenu title={t('inventory.inv2CountTitle')} />}
        >
          <div className="flex flex-wrap gap-2 items-end mb-3">
            <Select label={t('inventory.inv2Location')} value={countLoc} onChange={(e) => setCountLoc(e.target.value)}>
              <option value="MAIN">{t('inventory.inv2LocMain')}</option>
              <option value="SEWING">{t('inventory.inv2LocSewing')}</option>
              <option value="DTF">DTF</option>
              <option value="LC">{t('inventory.inv2LocLc')}</option>
            </Select>
            <label className="flex items-center gap-1 text-sm pb-2">
              <input type="checkbox" checked={isBlind} onChange={(e) => setIsBlind(e.target.checked)} />
              {t('inventory.inv2BlindCount')}
            </label>
            <Button
              onClick={async () => {
                const res = await window.api.createCountSession({ locationCode: countLoc, isBlind })
                setSessionId(res.sessionId)
                pushToast('success', t('inventory.inv2CountOpened', { number: res.sessionNumber }))
              }}
            >
              <ClipboardCheck className="w-4 h-4 ml-1" />{t('inventory.inv2StartCount')}
            </Button>
            {countQ.data && countQ.data.status === 'open' && (
              <Button
                variant="secondary"
                onClick={async () => {
                  await window.api.approveCountSession(countQ.data!.id)
                  pushToast('success', t('inventory.inv2CountApproved'))
                  void qc.invalidateQueries({ queryKey: ['inv2-count', sessionId] })
                }}
              >
                {t('inventory.inv2ManagerApprove')}
              </Button>
            )}
          </div>
          {countQ.data && (
            <div className="text-xs space-y-1">
              {countQ.data.lines.map((l) => (
                <div key={l.id} className="p-2 border rounded flex items-center justify-between gap-2">
                  <span>{l.itemName}</span>
                  <span>{t('inventory.inv2SystemQty')} {l.systemQtyInt === null ? t('inventory.inv2HiddenBlind') : l.systemQtyInt / 1000}</span>
                  <input
                    type="number"
                    className="w-20 border rounded px-1 py-0.5"
                    placeholder={t('inventory.inv2CountPlaceholder')}
                    onBlur={async (e) => {
                      if (e.target.value !== '') {
                        await window.api.recordCountEntry(countQ.data!.id, l.itemId, Number(e.target.value), t('inventory.inv2CountPeriodic'))
                        void qc.invalidateQueries({ queryKey: ['inv2-count', sessionId] })
                      }
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      <Section title={t('inventory.inv2StockCardTitle')}>
        <div className="flex gap-3 items-end mb-3">
          <Select label={t('inventory.itmItem')} value={cardItemId} onChange={(e) => setCardItemId(Number(e.target.value))}>
            <option value={0}>{t('inventory.itmSelectItem')}</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={String(it.id)} value={Number(it.id)}>
                {String(it.code)} — {String(it.name)}
              </option>
            ))}
          </Select>
          {cardQ.data && (
            <div className="text-sm pb-2">
              {t('inventory.inv2ClosingQty')} <strong>{cardQ.data.closingQty} {cardQ.data.item.unit}</strong>
            </div>
          )}
        </div>
        {cardQ.data && (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                <th className="p-2">{t('inventory.inv2ColDate')}</th>
                <th className="p-2">{t('inventory.inv2ColMovement')}</th>
                <th className="p-2">{t('inventory.inv2ColDocument')}</th>
                <th className="p-2">{t('inventory.inv2ColIn')}</th>
                <th className="p-2">{t('inventory.inv2ColOut')}</th>
                <th className="p-2">{t('inventory.itmBalanceCol')}</th>
              </tr>
            </thead>
            <tbody>
              {cardQ.data.lines.map((l, idx) => (
                <tr key={idx} className="border-b">
                  <td className="p-2"><span dir="ltr">{l.date}</span></td>
                  <td className="p-2">{l.movementType}</td>
                  <td className="p-2">{l.documentNo}</td>
                  <td className="p-2">{l.qtyIn}</td>
                  <td className="p-2">{l.qtyOut}</td>
                  <td className="p-2 font-bold">{l.runningQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section
        title={t('inventory.inv2ReportsTitle')}
        actions={
          <SectionExportBar
            actions={[
              {
                key: 'excel',
                label: t('export.excel'),
                icon: <FileSpreadsheet className="w-4 h-4 ml-1" />,
                onClick: () => void window.api.exportInv2Report(repKind, 'xlsx')
              },
              {
                key: 'pdf',
                label: t('export.pdf'),
                icon: <FileDown className="w-4 h-4 ml-1" />,
                onClick: () => void window.api.exportInv2Report(repKind, 'pdf')
              },
              {
                key: 'word',
                label: t('export.word'),
                icon: <FileDown className="w-4 h-4 ml-1" />,
                onClick: () => void window.api.exportInv2Report(repKind, 'word')
              },
              ...(onExportValuation
                ? [
                    {
                      key: 'valuation',
                      label: t('inventory.exportValuation'),
                      icon: <FileSpreadsheet className="w-4 h-4 ml-1" />,
                      onClick: onExportValuation
                    }
                  ]
                : []),
              ...(onExportStockByLocationPdf
                ? [
                    {
                      key: 'stock-by-location',
                      label: t('inventory.exportStockByLocationPdf'),
                      icon: <FileDown className="w-4 h-4 ml-1" />,
                      onClick: onExportStockByLocationPdf
                    }
                  ]
                : [])
            ]}
          />
        }
      >
        <div className="flex flex-wrap gap-3 items-end mb-3">
          <Select label={t('inventory.inv2ReportKind')} value={repKind} onChange={(e) => setRepKind(e.target.value as typeof repKind)}>
            <option value="valuation_vs_ledger">{t('inventory.inv2RepValuation')}</option>
            <option value="stock_by_location_owner">{t('inventory.inv2RepByLocation')}</option>
            <option value="low_stock_reorder">{t('inventory.inv2RepLowStock')}</option>
            <option value="slow_dead_stock">{t('inventory.inv2RepSlow')}</option>
            <option value="abc_by_value">{t('inventory.inv2RepAbc')}</option>
            <option value="expiring_lots">{t('inventory.inv2RepExpiring')}</option>
            <option value="quarantine_rejected">{t('inventory.inv2RepQuarantine')}</option>
          </Select>
        </div>
        {repQ.data && (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                {repQ.data.columns.map((c) => (
                  <th key={c.key} className="p-2">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {repQ.data.rows.map((r, i) => {
                const row = r as Record<string, unknown>
                return (
                  <tr key={i} className="border-b">
                    {repQ.data!.columns.map((c) => (
                      <td key={c.key} className="p-2">{String(row[c.key] ?? '—')}</td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  )
}
