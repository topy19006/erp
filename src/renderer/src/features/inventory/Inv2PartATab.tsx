import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Archive, FileSpreadsheet, Layers, Plus, ShoppingCart } from 'lucide-react'
import { fromMoneyInt, fromQtyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function Inv2PartATab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const itemsQ = useQuery({ queryKey: ['inv2-items'], queryFn: () => window.api.listItemMaster() })
  const reorderQ = useQuery({
    queryKey: ['inv2-reorder'],
    queryFn: () => window.api.getReorderSuggestions()
  })

  const [sku, setSku] = useState('')
  const [name, setName] = useState('')
  const [unit, setUnit] = useState(t('inventory.itmUnitDefault'))
  const [itemType, setItemType] = useState('fabric')
  const [trackingMode, setTrackingMode] = useState<'none' | 'roll' | 'lot'>('none')
  const [minQty, setMinQty] = useState('10')
  const [maxQty, setMaxQty] = useState('100')
  const [reorderQty, setReorderQty] = useState('25')
  // بيانات الشراء والتخزين: المورد الافتراضي والباركود والرف وسعر الشراء.
  const [supplierId, setSupplierId] = useState(0)
  const [barcode, setBarcode] = useState('')
  const [binId, setBinId] = useState(0)
  const [purchasePrice, setPurchasePrice] = useState('')

  const suppliersQ = useQuery({ queryKey: ['parties', 'supplier'], queryFn: () => window.api.listParties('supplier') })
  type BinRow = { id: number; locationName: string; binCode: string }
  const binsQ = useQuery({
    queryKey: ['inv2-bins'],
    queryFn: async () => (await window.api.listInvBins()) as BinRow[]
  })

  const [parentItemId, setParentItemId] = useState(0)
  const [colorsStr, setColorsStr] = useState('')
  const [sizesStr, setSizesStr] = useState('M,L,XL')

  const [recItemId, setRecItemId] = useState(0)
  const [recQty, setRecQty] = useState('10')
  const [recAccepted, setRecAccepted] = useState('10')
  const [recRejected, setRecRejected] = useState('0')
  const [recUnitPrice, setRecUnitPrice] = useState('50')
  const [recLandedCost, setRecLandedCost] = useState('0')
  const [recLandedMethod, setRecLandedMethod] = useState<'value' | 'weight' | 'qty'>('value')

  const saveMut = useMutation({
    mutationFn: () =>
      window.api.saveItemMaster({
        sku: sku.trim(),
        name: name.trim(),
        unit,
        itemType,
        trackingMode,
        minQty: Number(minQty) || 0,
        maxQty: Number(maxQty) || 0,
        reorderQty: Number(reorderQty) || 0,
        defaultSupplierId: supplierId || null,
        defaultBinId: binId || null,
        barcode: barcode.trim(),
        purchasePrice: Number(purchasePrice) || 0
      }),
    onSuccess: () => {
      pushToast('success', t('inventory.itmSaved'))
      setSku('')
      setName('')
      setBarcode('')
      setPurchasePrice('')
      setSupplierId(0)
      setBinId(0)
      void qc.invalidateQueries({ queryKey: ['inv2-items'] })
      void qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
    },
    onError: (e) => pushToast('error', e instanceof Error ? e.message : String(e))
  })

  const variantsMut = useMutation({
    mutationFn: () =>
      window.api.generateItemVariants({
        parentItemId,
        colors: colorsStr.split(',').map((s) => s.trim()).filter(Boolean),
        sizes: sizesStr.split(',').map((s) => s.trim()).filter(Boolean)
      }),
    onSuccess: (res) => {
      pushToast('success', t('inventory.itmVariantsCreated', { count: res.createdIds.length }))
      void qc.invalidateQueries({ queryKey: ['inv2-items'] })
    }
  })

  const receiptMut = useMutation({
    mutationFn: async () => {
      const targetId = recItemId || Number((itemsQ.data ?? [])[0]?.id ?? 0)
      if (!targetId) throw new Error(t('inventory.itmSelectFirst'))
      const rec = await window.api.createAndInspectReceipt({
        ownerType: 'own',
        landedCostMethod: recLandedMethod,
        landedCostTotalEgp: Number(recLandedCost) || 0,
        lines: [
          {
            itemId: targetId,
            unitName: unit,
            factorToBase: 1,
            receivedQty: Number(recQty) || 0,
            acceptedQty: Number(recAccepted) || 0,
            rejectedQty: Number(recRejected) || 0,
            unitPriceEgp: Number(recUnitPrice) || 0
          }
        ]
      })
      return window.api.postReceipt(rec.receiptId)
    },
    onSuccess: () => {
      pushToast('success', t('inventory.itmReceiptSaved'))
      void qc.invalidateQueries({ queryKey: ['inv2-items'] })
      void qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
    },
    onError: (e) => pushToast('error', e instanceof Error ? e.message : String(e))
  })

  return (
    <div className="space-y-4">
      <Section title={t('inventory.itmTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Input label="SKU" value={sku} onChange={(e) => setSku(e.target.value)} />
          <Input label={t('inventory.itmName')} value={name} onChange={(e) => setName(e.target.value)} />
          <Input label={t('inventory.itmUnit')} value={unit} onChange={(e) => setUnit(e.target.value)} />
          <Select label={t('inventory.itmType')} value={itemType} onChange={(e) => setItemType(e.target.value)}>
            <option value="fabric">{t('inventory.itmFabric')}</option>
            <option value="thread">{t('inventory.itmThread')}</option>
            <option value="trim">{t('inventory.itmTrim')}</option>
            <option value="ink">{t('inventory.itmInk')}</option>
            <option value="film">{t('inventory.itmFilm')}</option>
            <option value="powder">{t('inventory.itmPowder')}</option>
            <option value="laser_material">{t('inventory.itmLaserMaterial')}</option>
            <option value="packaging">{t('inventory.itmPackaging')}</option>
            <option value="finished_good">{t('inventory.itmFinishedGood')}</option>
          </Select>
          <Select label={t('inventory.itmTracking')} value={trackingMode} onChange={(e) => setTrackingMode(e.target.value as typeof trackingMode)}>
            <option value="none">{t('inventory.itmTrackNone')}</option>
            <option value="roll">{t('inventory.itmTrackRoll')}</option>
            <option value="lot">{t('inventory.itmTrackLot')}</option>
          </Select>
          <Input label={t('inventory.itmMinQty')} value={minQty} onChange={(e) => setMinQty(e.target.value)} />
          <Input label={t('inventory.itmReorderPoint')} value={reorderQty} onChange={(e) => setReorderQty(e.target.value)} />
          <Input label={t('inventory.itmMaxQty')} value={maxQty} onChange={(e) => setMaxQty(e.target.value)} />
          <Select
            label={t('inventory.itmDefaultSupplier')}
            value={supplierId}
            onChange={(e) => setSupplierId(Number(e.target.value))}
          >
            <option value={0}>{t('inventory.itmNoSupplier')}</option>
            {(suppliersQ.data ?? []).map((p) => (
              <option key={String(p.id)} value={Number(p.id)}>
                {String(p.name)}
              </option>
            ))}
          </Select>
          <Input
            label={t('inventory.itmBarcode')}
            value={barcode}
            placeholder={t('inventory.itmBarcodeHint')}
            onChange={(e) => setBarcode(e.target.value)}
          />
          <Select label={t('inventory.itmBin')} value={binId} onChange={(e) => setBinId(Number(e.target.value))}>
            <option value={0}>{t('inventory.itmNoBin')}</option>
            {(binsQ.data ?? []).map((b) => (
              <option key={String(b.id)} value={Number(b.id)}>
                {String(b.locationName)} — {String(b.binCode)}
              </option>
            ))}
          </Select>
          <Input
            label={t('inventory.itmPurchasePrice')}
            value={purchasePrice}
            inputMode="decimal"
            placeholder={t('inventory.itmPurchasePriceHint')}
            onChange={(e) => setPurchasePrice(e.target.value)}
          />
        </div>
        <div className="mt-3">
          <Button onClick={() => saveMut.mutate()} disabled={!sku.trim() || !name.trim()}>
            <Plus className="w-4 h-4 ml-1" />{t('inventory.itmAddItem')}
          </Button>
        </div>
      </Section>

      <Section title={t('inventory.itmVariantTitle')}>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <Select label={t('inventory.itmParentItem')} value={parentItemId} onChange={(e) => setParentItemId(Number(e.target.value))}>
            <option value={0}>{t('inventory.itmSelectItem')}</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={String(it.id)} value={Number(it.id)}>
                {String(it.code)} — {String(it.name)}
              </option>
            ))}
          </Select>
          <Input label={t('inventory.itmColors')} value={colorsStr} onChange={(e) => setColorsStr(e.target.value)} />
          <Input label={t('inventory.itmSizes')} value={sizesStr} onChange={(e) => setSizesStr(e.target.value)} />
          <Button variant="secondary" onClick={() => variantsMut.mutate()} disabled={!parentItemId}>
            <Layers className="w-4 h-4 ml-1" />{t('inventory.itmGenerateVariants')}
          </Button>
        </div>
      </Section>

      <Section title={t('inventory.itmReceiptTitle')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Select label={t('inventory.itmItem')} value={recItemId} onChange={(e) => setRecItemId(Number(e.target.value))}>
            <option value={0}>{t('inventory.itmSelectItemPlaceholder')}</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={String(it.id)} value={Number(it.id)}>
                {String(it.name)}
              </option>
            ))}
          </Select>
          <Input label={t('inventory.itmRecvQty')} value={recQty} onChange={(e) => setRecQty(e.target.value)} />
          <Input label={t('inventory.itmAcceptedQty')} value={recAccepted} onChange={(e) => setRecAccepted(e.target.value)} />
          <Input label={t('inventory.itmRejectedQty')} value={recRejected} onChange={(e) => setRecRejected(e.target.value)} />
          <Input label={t('inventory.itmUnitPrice')} value={recUnitPrice} onChange={(e) => setRecUnitPrice(e.target.value)} />
          <Input label={t('inventory.itmLandedCost')} value={recLandedCost} onChange={(e) => setRecLandedCost(e.target.value)} />
          <Select label={t('inventory.itmLandedMethod')} value={recLandedMethod} onChange={(e) => setRecLandedMethod(e.target.value as typeof recLandedMethod)}>
            <option value="value">{t('inventory.itmLandedByValue')}</option>
            <option value="weight">{t('inventory.itmLandedByWeight')}</option>
            <option value="qty">{t('inventory.itmLandedByQty')}</option>
          </Select>
          <div className="pt-6">
            <Button onClick={() => receiptMut.mutate()}>{t('inventory.itmConfirmReceipt')}</Button>
          </div>
        </div>
      </Section>

      <Section title={t('inventory.itmReorderTitle')}>
        <div className="mb-3 flex gap-2">
          <Button variant="secondary" onClick={() => void window.api.exportReorderSuggestionsExcel()}>
            <FileSpreadsheet className="w-4 h-4 ml-1" />{t('inventory.itmExportExcel')}
          </Button>
        </div>
        <div className="sys-table-wrap">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                <th className="p-2">{t('inventory.itmDefaultSupplier')}</th>
                <th className="p-2">{t('inventory.itmItem')}</th>
                <th className="p-2">{t('inventory.itmActual')}</th>
                <th className="p-2">{t('inventory.itmReserved')}</th>
                <th className="p-2">{t('inventory.itmAvailable')}</th>
                <th className="p-2">{t('inventory.itmSuggestedQty')}</th>
                <th className="p-2">{t('inventory.itmAction')}</th>
              </tr>
            </thead>
            <tbody>
              {(reorderQ.data ?? []).map((r) => (
                <tr key={r.itemId} className="border-b">
                  <td className="p-2">{r.supplierName}</td>
                  <td className="p-2">{r.name}</td>
                  <td className="p-2">{r.onHand}</td>
                  <td className="p-2">{r.reserved}</td>
                  <td className="p-2">{r.available}</td>
                  <td className="p-2 font-bold text-amber-700">{r.suggestedOrderQty}</td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const po = await window.api.createManualPurchaseOrder({
                          supplierId: r.supplierId,
                          itemId: r.itemId,
                          orderedQtyBase: r.suggestedOrderQty
                        })
                        pushToast('success', t('inventory.itmPoCreated', { number: po.poNumber }))
                        void qc.invalidateQueries({ queryKey: ['inv2-reorder'] })
                      }}
                    >
                      <ShoppingCart className="w-3.5 h-3.5 ml-1" />{t('inventory.itmManualPo')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t('inventory.itmListTitle')}>
        <div className="sys-table-wrap">
          <table className="w-full text-sm text-right border-collapse">
            <thead>
              <tr className="sys-thead">
                <th className="p-2">{t('inventory.itmCode')}</th>
                <th className="p-2">SKU</th>
                <th className="p-2">{t('inventory.itmNameCol')}</th>
                <th className="p-2">{t('inventory.itmTypeCol')}</th>
                <th className="p-2">{t('inventory.itmBalanceCol')}</th>
                <th className="p-2">{t('inventory.itmPurchasePrice')}</th>
                <th className="p-2">WAC</th>
                <th className="p-2">{t('inventory.itmDefaultSupplier')}</th>
                <th className="p-2">{t('inventory.itmBarcode')}</th>
                <th className="p-2">{t('inventory.itmBin')}</th>
                <th className="p-2">{t('inventory.itmArchiveCol')}</th>
              </tr>
            </thead>
            <tbody>
              {(itemsQ.data ?? []).map((it) => (
                <tr key={String(it.id)} className="border-b">
                  <td className="p-2 font-mono">{String(it.code)}</td>
                  <td className="p-2 font-mono">{String(it.sku)}</td>
                  <td className="p-2">{String(it.name)}</td>
                  <td className="p-2">{String(it.itemType)}</td>
                  <td className="p-2">{fromQtyInt(Number(it.currentQtyInt)).toNumber()} {String(it.unit)}</td>
                  <td className="p-2">
                    {it.purchasePriceInt === null || Number(it.purchasePriceInt) === 0
                      ? '—'
                      : `${fromMoneyInt(Number(it.purchasePriceInt)).toFixed(2)} ${t('common.currencyEgp')}`}
                  </td>
                  <td className="p-2">
                    {it.avgCostInt === null ? '—' : `${fromMoneyInt(Number(it.avgCostInt)).toFixed(2)} ${t('common.currencyEgp')}`}
                  </td>
                  <td className="p-2">
                    {(suppliersQ.data ?? []).find((p) => Number(p.id) === Number(it.defaultSupplierId))?.name ?? '—'}
                  </td>
                  <td className="p-2 font-mono">{String(it.barcode || '—')}</td>
                  <td className="p-2">
                    {(() => {
                      const bin = (binsQ.data ?? []).find((b) => Number(b.id) === Number(it.defaultBinId))
                      return bin ? `${String(bin.locationName)} — ${String(bin.binCode)}` : '—'
                    })()}
                  </td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await window.api.archiveItem(Number(it.id))
                        void qc.invalidateQueries({ queryKey: ['inv2-items'] })
                      }}
                    >
                      <Archive className="w-3.5 h-3.5 text-text-muted" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}
