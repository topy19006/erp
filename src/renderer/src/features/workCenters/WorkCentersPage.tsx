import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Save } from 'lucide-react'
import { computeWorkCenterRate, WORK_CENTER_DEPARTMENTS, type CostPeriod } from '@shared/workCenterRate'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney } from '@renderer/lib/format'
import type { WorkCenterDto } from '@main/modules/workCenters/service'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/**
 * شاشة مراكز العمل (الحل 1): بطاقة لكل مركز فيها تكاليفه الشهرية وساعاته
 * القابلة للبيع، وسعر الساعة بيتحسب قدام عين المستخدم من نفس المعادلة اللي
 * المحرك بيستخدمها — مش رقم بيتكتب.
 */

interface Draft {
  code: string
  name: string
  department: (typeof WORK_CENTER_DEPARTMENTS)[number]
  labor: string
  depreciation: string
  maintenance: string
  consumables: string
  space: string
  hours: string
  period: CostPeriod
}

const EMPTY_DRAFT: Draft = {
  code: '',
  name: '',
  department: 'silk_screen',
  labor: '',
  depreciation: '',
  maintenance: '',
  consumables: '',
  space: '',
  hours: '',
  period: 'monthly'
}

function toDraft(center: WorkCenterDto): Draft {
  return {
    code: center.code,
    name: center.name,
    department: center.department,
    labor: String(center.monthlyDirectLaborInt / 10000),
    depreciation: String(center.monthlyDepreciationInt / 10000),
    maintenance: String(center.monthlyMaintenanceInt / 10000),
    consumables: String(center.monthlyConsumablesInt / 10000),
    space: String(center.monthlySpaceInt / 10000),
    hours: String(center.billableHoursPerMonth),
    period: center.costPeriod
  }
}

function draftToInput(draft: Draft) {
  return {
    code: draft.code.trim(),
    name: draft.name.trim(),
    department: draft.department,
    monthlyDirectLaborEgp: Number(draft.labor) || 0,
    monthlyDepreciationEgp: Number(draft.depreciation) || 0,
    monthlyMaintenanceEgp: Number(draft.maintenance) || 0,
    monthlyConsumablesEgp: Number(draft.consumables) || 0,
    monthlySpaceEgp: Number(draft.space) || 0,
    billableHoursPerMonth: Number(draft.hours) || 0,
    costPeriod: draft.period
  }
}

function RateCard({
  center,
  onSaved
}: {
  center: WorkCenterDto
  onSaved: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [draft, setDraft] = useState<Draft>(() => toDraft(center))

  const preview = useMemo(() => {
    try {
      return computeWorkCenterRate({
        monthlyDirectLaborEgp: Number(draft.labor) || 0,
        monthlyDepreciationEgp: Number(draft.depreciation) || 0,
        monthlyMaintenanceEgp: Number(draft.maintenance) || 0,
        monthlyConsumablesEgp: Number(draft.consumables) || 0,
        monthlySpaceEgp: Number(draft.space) || 0,
        billableHoursPerMonth: Number(draft.hours) || 0,
        costPeriod: draft.period
      })
    } catch {
      return null
    }
  }, [draft])

  const saveMut = useMutation({
    mutationFn: () => window.api.saveWorkCenter({ id: center.id, ...draftToInput(draft) }),
    onSuccess: () => {
      pushToast('success', t('workCenters.saved'))
      onSaved()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const set = (key: keyof Draft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }))

  return (
    <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13.5px] font-semibold text-text">{center.name}</div>
          <div className="text-[11px] text-text-subtle">
            {center.code} · {t(`workCenters.departments.${center.department}`)}
          </div>
        </div>
        <div className="text-left">
          <div className="text-[11px] text-text-muted">{t('workCenters.hourlyRate')}</div>
          <div className="text-[17px] font-bold text-primary tabular-nums">
            {preview ? `${formatMoney(Math.round(preview.hourlyRateEgp * 10000), 4)} ج/س` : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.labor')}</span>
          <Input value={draft.labor} onChange={set('labor')} inputMode="decimal" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.depreciation')}</span>
          <Input value={draft.depreciation} onChange={set('depreciation')} inputMode="decimal" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.maintenance')}</span>
          <Input value={draft.maintenance} onChange={set('maintenance')} inputMode="decimal" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.consumables')}</span>
          <Input value={draft.consumables} onChange={set('consumables')} inputMode="decimal" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.space')}</span>
          <Input value={draft.space} onChange={set('space')} inputMode="decimal" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.billableHours')}</span>
          <Input value={draft.hours} onChange={set('hours')} inputMode="numeric" />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-text-muted">{t('workCenters.costPeriod')}</span>
          <Select
            value={draft.period}
            onChange={(e) => setDraft((d) => ({ ...d, period: e.target.value as CostPeriod }))}
          >
            <option value="monthly">{t('workCenters.periodMonthly')}</option>
            <option value="annual">{t('workCenters.periodAnnual')}</option>
          </Select>
        </label>
      </div>

      {preview ? (
        <div className="rounded-[10px] bg-surface-subtle border border-border px-3 py-2 text-[11.5px] text-text-muted">
          {t('workCenters.formula')}: <span dir="ltr" className="tabular-nums">{preview.formula}</span>
          {' = '}
          <span className="font-semibold text-text tabular-nums">
            {formatMoney(Math.round(preview.hourlyRateEgp * 10000), 4)} ج/ساعة
          </span>
        </div>
      ) : (
        <div className="rounded-[10px] bg-surface-muted px-3 py-2 text-[11.5px] text-text-muted">
          {t('workCenters.needCosts')}
        </div>
      )}

      {center.previousHourlyRateInt !== null && (
        <div className="rounded-[10px] bg-warn-bg px-3 py-2 text-[11.5px] text-warn">
          {t('workCenters.rateChanged', {
            from: formatMoney(center.previousHourlyRateInt, 4),
            to: formatMoney(center.hourlyRateInt, 4)
          })}
        </div>
      )}

      <div className="flex justify-end">
        <Button onClick={() => saveMut.mutate()} disabled={saveMut.isPending}>
          <Save size={14} /> {t('common.saveChanges')}
        </Button>
      </div>
    </div>
  )
}

export function WorkCentersPage(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [showNew, setShowNew] = useState(false)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)

  const centersQ = useQuery({ queryKey: ['work-centers'], queryFn: () => window.api.listWorkCenters() })

  const createMut = useMutation({
    mutationFn: () => window.api.saveWorkCenter(draftToInput(draft)),
    onSuccess: () => {
      pushToast('success', t('workCenters.saved'))
      setDraft(EMPTY_DRAFT)
      setShowNew(false)
      void qc.invalidateQueries({ queryKey: ['work-centers'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const centers = centersQ.data ?? []
  const set = (key: keyof Draft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }))

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('workCenters.title')}
        subtitle={t('workCenters.subtitle')}
        actions={
          <Button onClick={() => setShowNew((v) => !v)}>
            <Plus size={14} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('workCenters.title')} />
      </div> {t('workCenters.addCenter')}
          </Button>
        }
      />

      {showNew && (
        <Section title={t('workCenters.addCenter')}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.code')}</span>
              <Input value={draft.code} onChange={set('code')} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.name')}</span>
              <Input value={draft.name} onChange={set('name')} />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.department')}</span>
              <Select
                value={draft.department}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    department: e.target.value as Draft['department']
                  }))
                }
              >
                {WORK_CENTER_DEPARTMENTS.map((dep) => (
                  <option key={dep} value={dep}>
                    {t(`workCenters.departments.${dep}`)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.billableHours')}</span>
              <Input value={draft.hours} onChange={set('hours')} inputMode="numeric" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.labor')}</span>
              <Input value={draft.labor} onChange={set('labor')} inputMode="decimal" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.depreciation')}</span>
              <Input value={draft.depreciation} onChange={set('depreciation')} inputMode="decimal" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.maintenance')}</span>
              <Input value={draft.maintenance} onChange={set('maintenance')} inputMode="decimal" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.consumables')}</span>
              <Input value={draft.consumables} onChange={set('consumables')} inputMode="decimal" />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('workCenters.space')}</span>
              <Input value={draft.space} onChange={set('space')} inputMode="decimal" />
            </label>
          </div>
          <div className="mt-3 flex justify-end">
            <Button onClick={() => createMut.mutate()} disabled={createMut.isPending}>
              <Save size={14} /> {t('common.save')}
            </Button>
          </div>
        </Section>
      )}

      {centersQ.isLoading && <div className="text-[12px] text-text-muted">{t('common.loading')}</div>}

      {!centersQ.isLoading && centers.length === 0 && (
        <div className="rounded-[var(--radius-card)] border border-dashed border-border bg-surface p-6 text-center text-[12.5px] text-text-muted">
          {t('workCenters.empty')}
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {centers.map((center) => (
          <RateCard
            key={center.id}
            center={center}
            onSaved={() => void qc.invalidateQueries({ queryKey: ['work-centers'] })}
          />
        ))}
      </div>
    </div>
  )
}
