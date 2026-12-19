import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRememberedId } from '@renderer/lib/lastUsed'
import { useTranslation } from 'react-i18next'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'

export function LcMachinesTab() {
  const { t } = useTranslation()
  const q = useQuery({ queryKey: ['lc-machines'], queryFn: () => window.api.listLcMachines() })
  return (
    <Section title={t('lc.tabMachines')}>
      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('common.code')}</th>
              <th className="py-2 px-3">{t('common.name')}</th>
              <th className="py-2 px-3">{t('lc.colType')}</th>
              <th className="py-2 px-3">{t('lc.colWorkArea')}</th>
              <th className="py-2 px-3">{t('lc.colCostPerMinute')}</th>
              <th className="py-2 px-3">{t('lc.colTubeWear')}</th>
              <th className="py-2 px-3">{t('lc.colBladeWear')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((m) => (
              <tr key={m.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono">{m.code}</td>
                <td className="py-2 px-3 font-semibold">{m.name}</td>
                <td className="py-2 px-3">{m.machineType}</td>
                <td className="py-2 px-3 tabular-nums">{m.workWidthMm} × {m.workHeightMm}</td>
                <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(m.derivedCostPerMinInt).toFixed(3)}</td>
                <td className="py-2 px-3 tabular-nums">{fromMoneyInt(m.derivedWearPerMinInt).toFixed(3)}</td>
                <td className="py-2 px-3 tabular-nums">{fromMoneyInt(m.derivedBladeWearPerMeterInt).toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function LcMaterialsTab() {
  const { t } = useTranslation()
  const q = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })
  return (
    <Section title={t('lc.tabMaterials')}>
      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">SKU</th>
              <th className="py-2 px-3">{t('common.name')}</th>
              <th className="py-2 px-3">{t('lc.colCategory')}</th>
              <th className="py-2 px-3">{t('lc.colThickness')}</th>
              <th className="py-2 px-3">{t('lc.colSize')}</th>
              <th className="py-2 px-3">{t('lc.colCost')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((m) => (
              <tr key={m.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono">{m.sku}</td>
                <td className="py-2 px-3 font-semibold">{m.name}</td>
                <td className="py-2 px-3">{m.category}</td>
                <td className="py-2 px-3 tabular-nums">{m.thicknessMm}</td>
                <td className="py-2 px-3 tabular-nums">{m.widthMm} × {m.lengthMm}</td>
                <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(m.effectiveUnitCostInt).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function LcCompatibilityTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const q = useQuery({ queryKey: ['lc-compatibility'], queryFn: () => window.api.listLcCompatibility() })

  const [cat, setCat] = useState('acrylic')
  const [mType, setMType] = useState<'co2_laser' | 'cutter_plotter'>('co2_laser')
  const [status, setStatus] = useState<'allowed' | 'allowed_with_warning' | 'forbidden'>('allowed')
  const [note, setNote] = useState('')

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveLcCompatibility({
        materialCategory: cat,
        machineType: mType,
        status,
        safetyNote: note
      })
      pushToast('success', t('common.saved'))
      setNote('')
      await qc.invalidateQueries({ queryKey: ['lc-compatibility'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const toneMap = { allowed: 'success', allowed_with_warning: 'warning', forbidden: 'danger' } as const

  return (
    <Section title={t('lc.tabCompatibility')}>
      <form onSubmit={handleSave} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end mb-4">
        <Input label={t('lc.materialCategoryLabel')} value={cat} onChange={(e) => setCat(e.target.value)} required />
        <Select label={t('lc.machineTypeLabel')} value={mType} onChange={(e) => setMType(e.target.value as 'co2_laser' | 'cutter_plotter')}>
          <option value="co2_laser">CO2 Laser</option>
          <option value="cutter_plotter">Cutter-Plotter</option>
        </Select>
        <Select label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value as 'allowed' | 'allowed_with_warning' | 'forbidden')}>
          <option value="allowed">{t('lc.permAllowed')}</option>
          <option value="allowed_with_warning">{t('lc.permAllowedWarning')}</option>
          <option value="forbidden">{t('lc.permForbidden')}</option>
        </Select>
        <Input label={t('lc.safetyNoteLabel')} value={note} onChange={(e) => setNote(e.target.value)} />
        <Button type="submit" size="sm">{t('common.save')}</Button>
      </form>

      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('lc.colCategory')}</th>
              <th className="py-2 px-3">{t('lc.colMachine')}</th>
              <th className="py-2 px-3">{t('common.status')}</th>
              <th className="py-2 px-3">{t('lc.safetyNoteLabel')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-semibold">{r.materialCategory}</td>
                <td className="py-2 px-3">{r.machineType}</td>
                <td className="py-2 px-3"><Badge tone={toneMap[r.status]}>{r.status}</Badge></td>
                <td className="py-2 px-3">{r.safetyNote}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function LcRemnantsTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const q = useQuery({ queryKey: ['lc-remnants'], queryFn: () => window.api.listLcRemnants() })
  const matsQ = useQuery({ queryKey: ['lc-materials'], queryFn: () => window.api.listLcMaterials() })

  const [matId, setMatId] = useRememberedId('lc.remnant.materialId', matsQ.data ?? [])
  const [wMm, setWMm] = useState('400')
  const [lMm, setLMm] = useState('300')

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.addLcRemnant({
        materialId: matId,
        widthMm: Number(wMm),
        lengthMm: Number(lMm),
        isIrregular: false,
        ownerType: 'own'
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['lc-remnants'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section title={t('lc.tabRemnants')}>
      <form onSubmit={handleAdd} className="grid grid-cols-4 gap-3 items-end mb-4">
        <Select label={t('lc.materialLabel')} value={matId} onChange={(e) => setMatId(Number(e.target.value))}>
          <option value={0}>{t('common.selectPlaceholder')}</option>
          {(matsQ.data ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Select>
        <Input label={t('lc.widthLabel')} type="number" value={wMm} onChange={(e) => setWMm(e.target.value)} />
        <Input label={t('lc.lengthLabel')} type="number" value={lMm} onChange={(e) => setLMm(e.target.value)} />
        <Button type="submit" size="sm">{t('common.save')}</Button>
      </form>
      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('lc.materialLabel')}</th>
              <th className="py-2 px-3">{t('lc.colSize')}</th>
              <th className="py-2 px-3">{t('lc.colOwnership')}</th>
              <th className="py-2 px-3">{t('lc.colUsable')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border/40">
                <td className="py-2 px-3">{r.materialName}</td>
                <td className="py-2 px-3 tabular-nums">{r.widthMm} × {r.lengthMm}</td>
                <td className="py-2 px-3">{r.ownerType}</td>
                <td className="py-2 px-3">{r.isUsable ? t('lc.yes') : t('lc.no')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
