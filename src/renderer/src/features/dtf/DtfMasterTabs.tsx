import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { useSettings } from '@renderer/lib/settings'
import { localIsoDate } from '@renderer/lib/format'

const DTF_QUALITY_LABEL: Record<string, string> = {
  draft: 'سريع',
  normal: 'عادي',
  high: 'عالي'
}

const DTF_KIND_LABEL: Record<string, string> = {
  film: 'فيلم',
  powder: 'بودرة',
  cmyk_ink: 'حبر CMYK',
  white_ink: 'حبر أبيض',
  cleaning: 'تنظيف'
}

export function DtfPrintersTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const q = useQuery({ queryKey: ['dtf-printers'], queryFn: () => window.api.listDtfPrinters() })
  const settings = useSettings()

  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [widthCm, setWidthCm] = useState('')
  // عرض الرول الافتراضي من إعدادات التشغيل
  useEffect(() => {
    if (settings.all.length === 0) return
    setWidthCm((prev) => (prev === '' ? String(settings.num('dtf_roll_width_cm', 60)) : prev))
  }, [settings.all.length, settings])

  const [speedNormal, setSpeedNormal] = useState('12')

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveDtfPrinter({
        code,
        name,
        printableWidthCm: Number(widthCm),
        speedDraftM2Hr: Number(speedNormal) * 1.4,
        speedNormalM2Hr: Number(speedNormal),
        speedHighM2Hr: Number(speedNormal) * 0.7,
        whiteInkMode: true,
        electricityKw: 2.5,
        electricityTariff: 2.5,
        purchaseCost: 180000,
        lifeHours: 10000,
        headCost: 25000,
        headLifeM2: 2000,
        monthlyMaint: 1500,
        monthlyHours: 160,
        wasteInkMlPerJob: 5
      })
      pushToast('success', t('common.saved'))
      setCode('')
      setName('')
      await qc.invalidateQueries({ queryKey: ['dtf-printers'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section title={t('dtf.tabPrinters')}>
      <form onSubmit={handleSave} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end mb-4">
        <Input label={t('common.code')} value={code} onChange={(e) => setCode(e.target.value)} required />
        <Input label={t('common.name')} value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label={t('dtf.widthCmLabel')} type="number" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
        <div className="flex gap-2 items-end">
          <Input label={t('dtf.speedLabel')} type="number" step="0.5" value={speedNormal} onChange={(e) => setSpeedNormal(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </div>
      </form>

      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('common.code')}</th>
              <th className="py-2 px-3">{t('common.name')}</th>
              <th className="py-2 px-3">{t('dtf.colWidth')}</th>
              <th className="py-2 px-3">{t('dtf.colSpeed')}</th>
              <th className="py-2 px-3">{t('dtf.colCostPerHour')}</th>
              <th className="py-2 px-3">{t('dtf.colCostPerSqm')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((p) => (
              <tr key={p.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono">{p.code}</td>
                <td className="py-2 px-3 font-semibold">{p.name}</td>
                <td className="py-2 px-3 tabular-nums">{p.printableWidthCm} {t('dtf.cmUnit')}</td>
                <td className="py-2 px-3 tabular-nums"><span dir="ltr">{p.speedDraftM2Hr} / {p.speedNormalM2Hr} / {p.speedHighM2Hr}</span></td>
                <td className="py-2 px-3 tabular-nums">{fromMoneyInt(p.derivedCostPerHourInt).toFixed(2)}</td>
                <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(p.derivedCostPerM2Int).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function DtfConsumablesTab() {
  const { t } = useTranslation()
  const q = useQuery({
    queryKey: ['dtf-consumables'],
    queryFn: () => window.api.listDtfConsumables()
  })

  return (
    <Section title={t('dtf.tabConsumables')}>
      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('common.code')}</th>
              <th className="py-2 px-3">{t('common.name')}</th>
              <th className="py-2 px-3">{t('dtf.colType')}</th>
              <th className="py-2 px-3">{t('dtf.colActualPrice')}</th>
              <th className="py-2 px-3">{t('dtf.colPricePerMlGram')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((c) => (
              <tr key={c.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono">{c.code}</td>
                <td className="py-2 px-3 font-semibold">{c.name}</td>
                <td className="py-2 px-3">{DTF_KIND_LABEL[c.kind] ?? c.kind}</td>
                <td className="py-2 px-3 tabular-nums">{fromMoneyInt(c.effectiveUnitCostInt).toFixed(2)}</td>
                <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(c.derivedPerMlOrGInt).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function DtfRatesTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const q = useQuery({
    queryKey: ['dtf-rates'],
    queryFn: () => window.api.listDtfConsumptionRates()
  })

  const [quality, setQuality] = useState<'draft' | 'normal' | 'high'>('normal')
  const [cmyk, setCmyk] = useState('9')
  const [white, setWhite] = useState('13')
  const [powder, setPowder] = useState('18')
  const [source, setSource] = useState('calibration_test')

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveDtfConsumptionRate({
        qualityMode: quality,
        cmykMlPerM2: Number(cmyk),
        whiteMlPerM2: Number(white),
        powderGPerM2: Number(powder),
        defaultWhiteCoveragePct: 80,
        inkLossPct: 5,
        powderLossPct: 8,
        source,
        calibratedAt: localIsoDate(),
        notes: ''
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['dtf-rates'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section title={t('dtf.tabRates')}>
      <form onSubmit={handleSave} className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end mb-4">
        <Select label={t('dtf.qualityModeLabel')} value={quality} onChange={(e) => setQuality(e.target.value as 'draft' | 'normal' | 'high')}>
          <option value="draft">{t('dtf.qualityDraft')}</option>
          <option value="normal">{t('dtf.qualityNormal')}</option>
          <option value="high">{t('dtf.qualityHigh')}</option>
        </Select>
        <Input label={t('dtf.cmykMl')} type="number" step="0.5" value={cmyk} onChange={(e) => setCmyk(e.target.value)} />
        <Input label={t('dtf.whiteMl')} type="number" step="0.5" value={white} onChange={(e) => setWhite(e.target.value)} />
        <Input label={t('dtf.powderG')} type="number" step="0.5" value={powder} onChange={(e) => setPowder(e.target.value)} />
        <div className="flex gap-2 items-end">
          <Input label={t('dtf.source')} value={source} onChange={(e) => setSource(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </div>
      </form>

      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('dtf.colQuality')}</th>
              <th className="py-2 px-3">{t('dtf.cmykMl')}</th>
              <th className="py-2 px-3">{t('dtf.whiteMl')}</th>
              <th className="py-2 px-3">{t('dtf.powderG')}</th>
              <th className="py-2 px-3">{t('dtf.source')}</th>
              <th className="py-2 px-3">{t('common.date')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-semibold">{DTF_QUALITY_LABEL[r.qualityMode] ?? r.qualityMode}</td>
                <td className="py-2 px-3 tabular-nums">{r.cmykMlPerM2}</td>
                <td className="py-2 px-3 tabular-nums">{r.whiteMlPerM2}</td>
                <td className="py-2 px-3 tabular-nums">{r.powderGPerM2}</td>
                <td className="py-2 px-3">{r.source}</td>
                <td className="py-2 px-3 tabular-nums">{r.calibratedAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
