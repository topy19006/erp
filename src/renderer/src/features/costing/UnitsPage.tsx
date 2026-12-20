import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Save, Trash2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import type { UnitConversionRow } from '@main/modules/costing/units'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/**
 * وحدات القياس والتحويل (حل 17).
 *
 * بتشتري بالكيلو وبتستهلك بالجرام، وباللفة وبتستهلك بالمتر. المعامل بين
 * الوحدتين هنا في الشاشة، مش في الكود — وكل صف بيعرض المعامل بشكل مفهوم
 * (١ كجم = ١٠٠٠ جم) عشان الغلطة فيه بتتكرر بصمت على كل الأوامر.
 */

const MATERIAL_UNITS = ['kg', 'g', 'l', 'ml', 'm', 'm2', 'piece', 'sheet', 'hour'] as const
const RECIPE_UNITS = ['g', 'kg', 'ml', 'l', 'cm', 'm', 'cm2', 'm2', 'piece', 'sheet', 'hour'] as const

const UNIT_LABELS: Record<string, string> = {
  kg: 'كجم',
  g: 'جم',
  l: 'لتر',
  ml: 'مللي',
  m: 'متر',
  cm: 'سم',
  m2: 'متر مربع',
  cm2: 'سم مربع',
  piece: 'قطعة',
  sheet: 'شيت',
  hour: 'ساعة'
}

function round6(n: number): string {
  return String(Number(n.toFixed(6)))
}

/**
 * المعامل مكتوب بشكل مفهوم بالعربي: «1 كجم = 1000 جم» — بأرقام غربية وأسماء وحدات
 * عربية زي باقي الشاشة، بدل أكواد إنجليزية (kg/g) كانت بتتقص في العرض.
 */
function previewFor(row: UnitConversionRow): string {
  if (!row.factor) return '—'
  const from = UNIT_LABELS[row.materialUnit] ?? row.materialUnit
  const to = UNIT_LABELS[row.recipeUnit] ?? row.recipeUnit
  return `1 ${from} = ${round6(1 / row.factor)} ${to}`
}

export function UnitsPage(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [editing, setEditing] = useState<Record<number, string>>({})
  const [draft, setDraft] = useState({ materialUnit: 'kg', recipeUnit: 'g', factor: '0.001' })

  const unitsQ = useQuery({ queryKey: ['unit-conversions'], queryFn: () => window.api.listUnitConversions() })
  const missingQ = useQuery({ queryKey: ['missing-conversions'], queryFn: () => window.api.listMissingConversions() })
  const rows = unitsQ.data ?? []
  const missing = missingQ.data ?? []

  const grouped = useMemo(() => {
    const map = new Map<string, UnitConversionRow[]>()
    for (const row of rows) {
      const list = map.get(row.materialUnit) ?? []
      list.push(row)
      map.set(row.materialUnit, list)
    }
    return [...map.entries()]
  }, [rows])

  const saveMut = useMutation({
    mutationFn: (input: { materialUnit: string; recipeUnit: string; factor: number }) =>
      window.api.saveUnitConversion(input as never),
    onSuccess: () => {
      pushToast('success', t('units.saved'))
      setEditing({})
      void qc.invalidateQueries({ queryKey: ['unit-conversions'] })
      void qc.invalidateQueries({ queryKey: ['missing-conversions'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteMut = useMutation({
    mutationFn: (id: number) => window.api.deleteUnitConversion(id),
    onSuccess: () => {
      pushToast('success', t('units.deleted'))
      void qc.invalidateQueries({ queryKey: ['unit-conversions'] })
      void qc.invalidateQueries({ queryKey: ['missing-conversions'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <PageHeader title={t('units.title')} subtitle={t('units.subtitle')} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('units.title')} />
      </div>

      {missing.length > 0 && (
        <div className="rounded-[10px] bg-warn-bg px-3 py-2 text-[11.5px] text-warn">
          {t('units.missingWarning')}
          <ul className="mt-1 list-disc pr-5">
            {missing.map((row) => (
              <li key={`${row.materialUnit}-${row.recipeUnit}`}>
                {UNIT_LABELS[row.materialUnit] ?? row.materialUnit} ← {UNIT_LABELS[row.recipeUnit] ?? row.recipeUnit} —{' '}
                {t('units.usedByLines', { count: row.lines })}
              </li>
            ))}
          </ul>
        </div>
      )}

      {grouped.map(([materialUnit, list]) => (
        <Section key={materialUnit} title={t('units.groupTitle', { unit: UNIT_LABELS[materialUnit] ?? materialUnit })}>
          <div className="space-y-2">
            {list.map((row) => {
              const value = editing[row.id] ?? String(row.factor)
              return (
                <div
                  key={row.id}
                  className="grid grid-cols-1 gap-2 rounded-[10px] border border-border bg-surface px-3 py-2 md:grid-cols-12 md:items-end"
                >
                  <div className="md:col-span-3 text-[12px] text-text">
                    {t('units.toUnit', { unit: UNIT_LABELS[row.recipeUnit] ?? row.recipeUnit })}
                  </div>
                  <label className="space-y-1 md:col-span-3">
                    <span className="text-[11px] text-text-muted">{t('units.factor')}</span>
                    <Input
                      value={value}
                      dir="ltr"
                      inputMode="decimal"
                      onChange={(e) => setEditing((prev) => ({ ...prev, [row.id]: e.target.value }))}
                    />
                  </label>
                  <div className="md:col-span-4 text-[11.5px] text-text-subtle tabular-nums leading-5">
                    {previewFor(row)}
                  </div>
                  <div className="md:col-span-2 flex justify-end gap-1">
                    <Button variant="ghost" onClick={() => deleteMut.mutate(row.id)} disabled={deleteMut.isPending}>
                      <Trash2 size={14} />
                    </Button>
                    <Button
                      onClick={() =>
                        saveMut.mutate({
                          materialUnit: row.materialUnit,
                          recipeUnit: row.recipeUnit,
                          factor: Number(value)
                        })
                      }
                      disabled={saveMut.isPending}
                    >
                      <Save size={14} /> {t('units.save')}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </Section>
      ))}

      <Section title={t('units.addTitle')}>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-12 md:items-end">
          <label className="space-y-1 md:col-span-3">
            <span className="text-[11px] text-text-muted">{t('units.materialUnit')}</span>
            <Select
              value={draft.materialUnit}
              onChange={(e) => setDraft({ ...draft, materialUnit: e.target.value })}
            >
              {MATERIAL_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {UNIT_LABELS[unit]}
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1 md:col-span-3">
            <span className="text-[11px] text-text-muted">{t('units.recipeUnit')}</span>
            <Select value={draft.recipeUnit} onChange={(e) => setDraft({ ...draft, recipeUnit: e.target.value })}>
              {RECIPE_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {UNIT_LABELS[unit]}
                </option>
              ))}
            </Select>
          </label>
          <label className="space-y-1 md:col-span-3">
            <span className="text-[11px] text-text-muted">{t('units.factor')}</span>
            <Input value={draft.factor} dir="ltr" inputMode="decimal" onChange={(e) => setDraft({ ...draft, factor: e.target.value })} />
          </label>
          <div className="md:col-span-3 flex justify-end">
            <Button
              onClick={() =>
                saveMut.mutate({
                  materialUnit: draft.materialUnit,
                  recipeUnit: draft.recipeUnit,
                  factor: Number(draft.factor)
                })
              }
              disabled={saveMut.isPending}
            >
              <Save size={14} /> {t('units.add')}
            </Button>
          </div>
        </div>
        <div className="mt-2 text-[11px] text-text-subtle">{t('units.note')}</div>
      </Section>
    </div>
  )
}
