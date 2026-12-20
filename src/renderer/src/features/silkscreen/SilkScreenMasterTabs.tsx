import { useEffect, useState } from 'react'
import { useSettings } from '@renderer/lib/settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Badge } from '@renderer/components/ui/Feedback'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'

const SCREEN_STATUS_LABEL: Record<string, string> = {
  active: 'نشطة',
  reclaim: 'قيد الاسترجاع',
  retired: 'مسحوبة'
}

export function SilkScreenInksTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const inksQ = useQuery({ queryKey: ['silk-inks'], queryFn: () => window.api.listSilkInkTypes() })
  const depositsQ = useQuery({
    queryKey: ['silk-deposits'],
    queryFn: () => window.api.listSilkInkDeposits()
  })
  const itemsQ = useQuery({ queryKey: ['items'], queryFn: () => window.api.listItems() })
  const settings = useSettings()

  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [itemId, setItemId] = useState<number>(0)
  const [price, setPrice] = useState('')
  const [addPct, setAddPct] = useState('5')
  const [defPct, setDefPct] = useState('')
  const [isSpecial, setIsSpecial] = useState(false)

  const [depInkId, setDepInkId] = useState<number>(0)
  const [depMesh, setDepMesh] = useState('55')
  const [depFabric, setDepFabric] = useState('cotton')
  const [depGrams, setDepGrams] = useState('0.0045')
  const [depSource, setDepSource] = useState('workshop_test')

  // القيم الافتراضية تُقرأ من إعدادات التشغيل بدل تثبيتها في الكود، وتُزرع مرة واحدة
  useEffect(() => {
    if (settings.all.length === 0) return
    setPrice((prev) => (prev === '' ? String(settings.num('silk_ink_price_per_kg', 320)) : prev))
    setDefPct((prev) => (prev === '' ? String(settings.num('silk_screen_waste_pct', 3.5)) : prev))
  }, [settings.all.length, settings])

  const handleSaveInk = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveSilkInkType({
        code,
        name,
        itemId: itemId > 0 ? itemId : null,
        fallbackPricePerKg: Number(price),
        additivePct: Number(addPct),
        defaultDefectPct: Number(defPct),
        isSpecialInk: isSpecial
      })
      pushToast('success', t('common.saved'))
      setCode('')
      setName('')
      await qc.invalidateQueries({ queryKey: ['silk-inks'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  const handleSaveDeposit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveSilkInkDeposit({
        inkTypeId: depInkId,
        meshCount: Number(depMesh),
        fabricType: depFabric,
        gramsPerCm2: Number(depGrams),
        source: depSource,
        calibratedAt: localIsoDate(),
        notes: ''
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['silk-deposits'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <div className="space-y-4">
      <Section title={t('silkscreen.tabInks')}>
        <form onSubmit={handleSaveInk} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end mb-4">
          <Input label={t('common.code')} value={code} onChange={(e) => setCode(e.target.value)} required />
          <Input label={t('silkscreen.inkNameLabel')} value={name} onChange={(e) => setName(e.target.value)} required />
          <Select label={t('inventory.title')} value={itemId} onChange={(e) => setItemId(Number(e.target.value))}>
            <option value={0}>—</option>
            {(itemsQ.data ?? []).map((it) => (
              <option key={it.id} value={it.id}>
                {it.sku} — {it.name}
              </option>
            ))}
          </Select>
          <Input label={t('silkscreen.pricePerKgLabel')} type="number" step="0.1" value={price} onChange={(e) => setPrice(e.target.value)} />
          <Input label={t('silkscreen.additivePctLabel')} type="number" step="0.1" value={addPct} onChange={(e) => setAddPct(e.target.value)} />
          <Input label={t('silkscreen.wastePct')} type="number" step="0.1" value={defPct} onChange={(e) => setDefPct(e.target.value)} />
          <label className="flex items-center gap-2 text-xs pb-2 cursor-pointer">
            <input type="checkbox" checked={isSpecial} onChange={(e) => setIsSpecial(e.target.checked)} />
            <span>{t('silkscreen.specialInkLabel')}</span>
          </label>
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </form>

        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('common.code')}</th>
                <th className="py-2 px-3">{t('silkscreen.inkNameLabel')}</th>
                <th className="py-2 px-3">{t('silkscreen.pricePerKgLabel')}</th>
                <th className="py-2 px-3">{t('silkscreen.additivePctLabel')}</th>
                <th className="py-2 px-3">{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {(inksQ.data ?? []).map((ink) => (
                <tr key={ink.id} className="border-b border-border/40">
                  <td className="py-2 px-3 font-mono">{ink.code}</td>
                  <td className="py-2 px-3 font-semibold">{ink.name}</td>
                  <td className="py-2 px-3 tabular-nums">{fromMoneyInt(ink.effectivePricePerKgInt).toFixed(2)}</td>
                  <td className="py-2 px-3 tabular-nums">{ink.additivePct}%</td>
                  <td className="py-2 px-3">
                    {ink.isSpecialInk && <Badge tone="warning">{t('silkscreen.specialInkLabel')}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t('silkscreen.depositGramsLabel')}>
        <form onSubmit={handleSaveDeposit} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end mb-4">
          <Select label={t('silkscreen.inkNameLabel')} value={depInkId} onChange={(e) => setDepInkId(Number(e.target.value))}>
            {(inksQ.data ?? []).map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </Select>
          <Input label={t('silkscreen.meshCountLabel')} type="number" value={depMesh} onChange={(e) => setDepMesh(e.target.value)} required />
          <Select label={t('silkscreen.fabricTypeLabel')} value={depFabric} onChange={(e) => setDepFabric(e.target.value)}>
            <option value="cotton">{t('silkscreen.fabricCotton')}</option>
            <option value="poly">{t('silkscreen.fabricPoly')}</option>
            <option value="blend">{t('silkscreen.fabricBlend')}</option>
            <option value="fleece">{t('silkscreen.fabricFleece')}</option>
          </Select>
          <Input label={t('silkscreen.depositGramsLabel')} type="number" step="0.0001" value={depGrams} onChange={(e) => setDepGrams(e.target.value)} required />
          <Input label={t('silkscreen.sourceLabel')} value={depSource} onChange={(e) => setDepSource(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </form>

        <div className="overflow-x-auto text-xs">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-border text-text-muted">
                <th className="py-2 px-3">{t('silkscreen.inkNameLabel')}</th>
                <th className="py-2 px-3">{t('silkscreen.meshCountLabel')}</th>
                <th className="py-2 px-3">{t('silkscreen.fabricTypeLabel')}</th>
                <th className="py-2 px-3">{t('silkscreen.depositGramsLabel')}</th>
                <th className="py-2 px-3">{t('silkscreen.sourceLabel')}</th>
                <th className="py-2 px-3">{t('common.date')}</th>
              </tr>
            </thead>
            <tbody>
              {(depositsQ.data ?? []).map((d) => (
                <tr key={d.id} className="border-b border-border/40">
                  <td className="py-2 px-3">{d.inkName}</td>
                  <td className="py-2 px-3 tabular-nums">{d.meshCount}</td>
                  <td className="py-2 px-3">{d.fabricType}</td>
                  <td className="py-2 px-3 tabular-nums font-bold">{d.gramsPerCm2.toFixed(4)}</td>
                  <td className="py-2 px-3">{d.source}</td>
                  <td className="py-2 px-3 tabular-nums">{d.calibratedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}

export function SilkScreenPressesTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const settings = useSettings()
  const q = useQuery({ queryKey: ['silk-presses'], queryFn: () => window.api.listSilkPressRates() })

  const [code, setCode] = useState('')
  const [pressType, setPressType] = useState<'manual_carousel' | 'automatic'>('manual_carousel')
  const [name, setName] = useState('')
  const [colors, setColors] = useState('4')
  const [pph, setPph] = useState('100')
  const [setupMin, setSetupMin] = useState('15')
  const [machCost, setMachCost] = useState('')
  // تكلفة ساعة الماكينة الافتراضية من إعدادات التشغيل (hourly_rate_egp)
  useEffect(() => {
    if (settings.all.length === 0) return
    setMachCost((prev) => (prev === '' ? String(settings.num('hourly_rate_egp', 45)) : prev))
  }, [settings.all.length, settings])
  const [crew, setCrew] = useState('2')

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveSilkPressRate({
        code,
        pressType,
        name,
        colorCount: Number(colors),
        piecesPerHour: Number(pph),
        setupMinutesPerScreen: Number(setupMin),
        machineCostPerHour: Number(machCost),
        crewSize: Number(crew)
      })
      pushToast('success', t('common.saved'))
      setCode('')
      setName('')
      await qc.invalidateQueries({ queryKey: ['silk-presses'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section title={t('silkscreen.tabPresses')}>
      <form onSubmit={handleSave} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end mb-4">
        <Input label={t('common.code')} value={code} onChange={(e) => setCode(e.target.value)} required />
        <Select label={t('silkscreen.pressTypeLabel')} value={pressType} onChange={(e) => setPressType(e.target.value as 'manual_carousel' | 'automatic')}>
          <option value="manual_carousel">{t('silkscreen.pressManual')}</option>
          <option value="automatic">{t('silkscreen.pressAutomatic')}</option>
        </Select>
        <Input label={t('common.name')} value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label={t('silkscreen.colorCount')} type="number" value={colors} onChange={(e) => setColors(e.target.value)} required />
        <Input label={t('silkscreen.piecesPerHourLabel')} type="number" value={pph} onChange={(e) => setPph(e.target.value)} required />
        <Input label={t('silkscreen.setupMinutesLabel')} type="number" value={setupMin} onChange={(e) => setSetupMin(e.target.value)} />
        <Input label={t('silkscreen.machineCostHourLabel')} type="number" value={machCost} onChange={(e) => setMachCost(e.target.value)} />
        <div className="flex gap-2 items-end">
          <Input label={t('silkscreen.crewSizeLabel')} type="number" value={crew} onChange={(e) => setCrew(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </div>
      </form>

      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('common.code')}</th>
              <th className="py-2 px-3">{t('common.name')}</th>
              <th className="py-2 px-3">{t('silkscreen.colorCount')}</th>
              <th className="py-2 px-3">{t('silkscreen.piecesPerHourLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.setupMinutesLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.machineCostHourLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.crewSizeLabel')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((p) => (
              <tr key={p.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono">{p.code}</td>
                <td className="py-2 px-3 font-semibold">{p.name}</td>
                <td className="py-2 px-3 tabular-nums">{p.colorCount}</td>
                <td className="py-2 px-3 tabular-nums font-bold">{p.piecesPerHour}</td>
                <td className="py-2 px-3 tabular-nums">{p.setupMinutesPerScreen}</td>
                <td className="py-2 px-3 tabular-nums">{fromMoneyInt(p.machineCostPerHourInt).toFixed(2)}</td>
                <td className="py-2 px-3 tabular-nums">{p.crewSize}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function SilkScreenScreensTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const q = useQuery({ queryKey: ['silk-screens'], queryFn: () => window.api.listSilkScreens() })

  const [mesh, setMesh] = useState('55')
  const [frameSize, setFrameSize] = useState('50x70')
  const [design, setDesign] = useState('')
  const [maxUses, setMaxUses] = useState('50')
  const [frameCost, setFrameCost] = useState('200')
  const [meshCost, setMeshCost] = useState('80')
  const [emulsionCost, setEmulsionCost] = useState('25')
  const [filmCost, setFilmCost] = useState('40')

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveSilkScreen({
        meshCount: Number(mesh),
        frameSize,
        linkedDesign: design,
        maxUses: Number(maxUses),
        status: 'active',
        location: 'SILKSCREEN',
        frameCost: Number(frameCost),
        meshCost: Number(meshCost),
        emulsionCost: Number(emulsionCost),
        filmCost: Number(filmCost),
        chemicalCost: 15,
        prepMinutes: 30
      })
      pushToast('success', t('common.saved'))
      setDesign('')
      await qc.invalidateQueries({ queryKey: ['silk-screens'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section title={t('silkscreen.tabScreens')}>
      <form onSubmit={handleSave} className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end mb-4">
        <Input label={t('silkscreen.meshCountLabel')} type="number" value={mesh} onChange={(e) => setMesh(e.target.value)} required />
        <Input label={t('silkscreen.frameSize')} value={frameSize} onChange={(e) => setFrameSize(e.target.value)} required />
        <Input label={t('silkscreen.linkedDesignLabel')} value={design} onChange={(e) => setDesign(e.target.value)} />
        <Input label={t('silkscreen.usesLabel')} type="number" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
        <Input label="تكلفة الإطار" type="number" value={frameCost} onChange={(e) => setFrameCost(e.target.value)} />
        <Input label="تكلفة الحرير" type="number" value={meshCost} onChange={(e) => setMeshCost(e.target.value)} />
        <Input label={t('silkscreen.emulsionCost')} type="number" value={emulsionCost} onChange={(e) => setEmulsionCost(e.target.value)} />
        <div className="flex gap-2 items-end">
          <Input label={t('silkscreen.filmCost')} type="number" value={filmCost} onChange={(e) => setFilmCost(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </div>
      </form>

      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('silkscreen.screenCodeLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.meshCountLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.frameSize')}</th>
              <th className="py-2 px-3">{t('silkscreen.linkedDesignLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.usesLabel')}</th>
              <th className="py-2 px-3">{t('common.status')}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((s) => (
              <tr key={s.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono font-bold">{s.code}</td>
                <td className="py-2 px-3 tabular-nums">{s.meshCount}</td>
                <td className="py-2 px-3">{s.frameSize}</td>
                <td className="py-2 px-3">{s.linkedDesign || '—'}</td>
                <td className="py-2 px-3 tabular-nums"><span dir="ltr">{s.useCount} / {s.maxUses}</span></td>
                <td className="py-2 px-3"><Badge tone="info">{SCREEN_STATUS_LABEL[s.status] ?? s.status}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}

export function SilkScreenRecipesTab() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const recipesQ = useQuery({ queryKey: ['silk-recipes'], queryFn: () => window.api.listSilkColorRecipes() })
  const inksQ = useQuery({ queryKey: ['silk-inks'], queryFn: () => window.api.listSilkInkTypes() })

  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [ink1, setInk1] = useState(1)
  const [ratio1, setRatio1] = useState('70')
  const [ink2, setInk2] = useState(2)
  const [ratio2, setRatio2] = useState('30')

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await window.api.saveSilkColorRecipe({
        code,
        name,
        notes: '',
        components: [
          { inkTypeId: ink1, ratioPct: Number(ratio1) },
          ...(Number(ratio2) > 0 ? [{ inkTypeId: ink2, ratioPct: Number(ratio2) }] : [])
        ]
      })
      pushToast('success', t('common.saved'))
      setCode('')
      setName('')
      await qc.invalidateQueries({ queryKey: ['silk-recipes'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : t('common.error'))
    }
  }

  return (
    <Section title={t('silkscreen.tabRecipes')}>
      <form onSubmit={handleSave} className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end mb-4">
        <Input label={t('common.code')} value={code} onChange={(e) => setCode(e.target.value)} required />
        <Input label={t('silkscreen.recipeNameLabel')} value={name} onChange={(e) => setName(e.target.value)} required />
        <Select label="حبر 1" value={ink1} onChange={(e) => setInk1(Number(e.target.value))}>
          {(inksQ.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </Select>
        <Input label="نسبة 1 %" type="number" value={ratio1} onChange={(e) => setRatio1(e.target.value)} />
        <Select label="حبر 2" value={ink2} onChange={(e) => setInk2(Number(e.target.value))}>
          {(inksQ.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </Select>
        <div className="flex gap-2 items-end">
          <Input label="نسبة 2 %" type="number" value={ratio2} onChange={(e) => setRatio2(e.target.value)} />
          <Button type="submit" size="sm">{t('common.save')}</Button>
        </div>
      </form>

      <div className="overflow-x-auto text-xs">
        <table className="w-full text-right border-collapse">
          <thead>
            <tr className="border-b border-border text-text-muted">
              <th className="py-2 px-3">{t('common.code')}</th>
              <th className="py-2 px-3">{t('silkscreen.recipeNameLabel')}</th>
              <th className="py-2 px-3">{t('silkscreen.derivedCostKgLabel')}</th>
              <th className="py-2 px-3">المكونات</th>
            </tr>
          </thead>
          <tbody>
            {(recipesQ.data ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border/40">
                <td className="py-2 px-3 font-mono">{r.code}</td>
                <td className="py-2 px-3 font-semibold">{r.name}</td>
                <td className="py-2 px-3 tabular-nums font-bold">{fromMoneyInt(r.derivedCostPerKgInt).toFixed(2)}</td>
                <td className="py-2 px-3">{r.components.map((c) => `${c.inkName} (${c.ratioPct}%)`).join(' + ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
