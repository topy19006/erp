import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { arabicCount } from '@renderer/lib/plural'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

/**
 * مستويات التسعير (حل 8): جملة / تجزئة / مصنع / براند.
 *
 * كل مستوى له هامش على السعر، والعميل بيتحط على مستوى. المصفوفة بعد كده
 * بتتسعّر بهامش المستوى بدل ما كل عميل ياخد سعر بمزاج البائع.
 */

interface LevelDraft {
  code: string
  nameAr: string
  marginPct: string
  isDefault: boolean
}

const EMPTY: LevelDraft = { code: '', nameAr: '', marginPct: '0', isDefault: false }

export function PriceLevelsPage(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [draft, setDraft] = useState<LevelDraft>(EMPTY)
  const [editing, setEditing] = useState<Record<number, LevelDraft>>({})

  const levelsQ = useQuery({ queryKey: ['price-levels'], queryFn: () => window.api.listPriceLevels() })
  const partiesQ = useQuery({ queryKey: ['party-levels'], queryFn: () => window.api.listPartyLevels() })
  const levels = levelsQ.data ?? []
  const parties = partiesQ.data ?? []

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['price-levels'] })
    void qc.invalidateQueries({ queryKey: ['party-levels'] })
  }

  const saveMut = useMutation({
    mutationFn: (input: { id?: number; code: string; nameAr: string; marginPct: number; isDefault?: boolean }) =>
      window.api.savePriceLevel(input),
    onSuccess: () => {
      pushToast('success', t('priceLevels.saved'))
      setDraft(EMPTY)
      setEditing({})
      refresh()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteMut = useMutation({
    mutationFn: (id: number) => window.api.deletePriceLevel(id),
    onSuccess: () => {
      pushToast('success', t('priceLevels.deleted'))
      refresh()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const assignMut = useMutation({
    mutationFn: (input: { partyId: number; priceLevelId: number | null }) =>
      window.api.assignPartyLevel(input),
    onSuccess: () => {
      pushToast('success', t('priceLevels.saved'))
      refresh()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  return (
    <div className="space-y-4">
      <PageHeader title={t('priceLevels.title')} subtitle={t('priceLevels.subtitle')} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('priceLevels.title')} />
      </div>

      <Section title={t('priceLevels.levels')}>
        <div className="space-y-2">
          {levels.map((level) => {
            const d: LevelDraft =
              editing[level.id] ?? {
                code: level.code,
                nameAr: level.nameAr,
                marginPct: String(level.marginPct),
                isDefault: level.isDefault
              }
            const set = (key: keyof LevelDraft) => (e: { target: { value: string } }) =>
              setEditing((prev) => ({ ...prev, [level.id]: { ...d, [key]: e.target.value } }))
            return (
              <div
                key={level.id}
                className="grid grid-cols-1 gap-2 rounded-[10px] border border-border bg-surface px-3 py-2 md:grid-cols-12 md:items-end"
              >
                <label className="space-y-1 md:col-span-2">
                  <span className="text-[11px] text-text-muted">{t('priceLevels.code')}</span>
                  <Input value={d.code} onChange={set('code')} dir="ltr" />
                </label>
                <label className="space-y-1 md:col-span-3">
                  <span className="text-[11px] text-text-muted">{t('priceLevels.name')}</span>
                  <Input value={d.nameAr} onChange={set('nameAr')} />
                </label>
                <label className="space-y-1 md:col-span-2">
                  <span className="text-[11px] text-text-muted">{t('priceLevels.margin')}</span>
                  <Input value={d.marginPct} onChange={set('marginPct')} inputMode="decimal" />
                </label>
                <div className="md:col-span-2 text-[11px] text-text-subtle">
                  {level.partiesCount}{' '}
                  {arabicCount(level.partiesCount, {
                    one: t('priceLevels.partyOne'),
                    two: t('priceLevels.partyTwo'),
                    few: t('priceLevels.partyFew'),
                    many: t('priceLevels.partyMany')
                  })}
                  {level.isDefault && <div className="text-primary">{t('priceLevels.default')}</div>}
                  {level.marginPct === 0 && <div className="text-warn">{t('priceLevels.zeroMarginWarn')}</div>}
                </div>
                <div className="md:col-span-3 flex justify-end gap-1">
                  <Button variant="ghost" onClick={() => deleteMut.mutate(level.id)} disabled={deleteMut.isPending}>
                    <Trash2 size={14} /> {t('priceLevels.remove')}
                  </Button>
                  <Button
                    onClick={() =>
                      saveMut.mutate({
                        id: level.id,
                        code: d.code,
                        nameAr: d.nameAr,
                        marginPct: Number(d.marginPct) || 0,
                        isDefault: d.isDefault
                      })
                    }
                    disabled={saveMut.isPending}
                  >
                    <Save size={14} /> {t('priceLevels.save')}
                  </Button>
                </div>
              </div>
            )
          })}

          <div className="grid grid-cols-1 gap-2 rounded-[10px] border border-dashed border-border px-3 py-2 md:grid-cols-12 md:items-end">
            <label className="space-y-1 md:col-span-2">
              <span className="text-[11px] text-text-muted">{t('priceLevels.code')}</span>
              <Input value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} dir="ltr" />
            </label>
            <label className="space-y-1 md:col-span-3">
              <span className="text-[11px] text-text-muted">{t('priceLevels.name')}</span>
              <Input value={draft.nameAr} onChange={(e) => setDraft({ ...draft, nameAr: e.target.value })} />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-[11px] text-text-muted">{t('priceLevels.margin')}</span>
              <Input
                value={draft.marginPct}
                onChange={(e) => setDraft({ ...draft, marginPct: e.target.value })}
                inputMode="decimal"
              />
            </label>
            <div className="md:col-span-5 flex justify-end">
              <Button
                onClick={() =>
                  saveMut.mutate({
                    code: draft.code,
                    nameAr: draft.nameAr,
                    marginPct: Number(draft.marginPct) || 0
                  })
                }
                disabled={saveMut.isPending || !draft.code.trim() || !draft.nameAr.trim()}
              >
                <Plus size={14} /> {t('priceLevels.add')}
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Section title={t('priceLevels.parties')}>
        <div className="space-y-2">
          {parties.length === 0 && <div className="text-[12px] text-text-muted">{t('priceLevels.noParties')}</div>}
          {parties.map((party) => (
            <div key={party.partyId} className="flex items-center justify-between gap-2 border-b border-border/40 py-1.5">
              <div className="text-[12px] text-text">
                {party.name} <span className="text-text-subtle">({party.code})</span>
              </div>
              <Select
                className="w-48"
                value={party.priceLevelId ? String(party.priceLevelId) : ''}
                onChange={(e) =>
                  assignMut.mutate({
                    partyId: party.partyId,
                    priceLevelId: e.target.value ? Number(e.target.value) : null
                  })
                }
              >
                <option value="">{t('priceLevels.noLevel')}</option>
                {levels.map((level) => (
                  <option key={level.id} value={String(level.id)}>
                    {level.nameAr} — {level.marginPct}%
                  </option>
                ))}
              </Select>
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}
