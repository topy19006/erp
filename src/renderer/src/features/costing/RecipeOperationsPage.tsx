import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Save, Trash2 } from 'lucide-react'
import { computeOperationsCost, type RecipeOperationInput } from '@shared/recipeOperations'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney } from '@renderer/lib/format'
import type { RecipeOperationDto } from '@main/modules/costing/recipeOperations'
import type { WorkCenterDto } from '@main/modules/workCenters/service'

/**
 * شاشة عمليات الوصفة (الحل 2): مسار التشغيل من التصميم للتغليف.
 *
 * كل سطر بيوريك سعر الساعة اللي جاي من مركز العمل، والزمن لكل قطعة أو لكل أمر،
 * والتكلفة المحسوبة من الاتنين قدام عينك. الإجمالي تحت الجدول هو مجموع السطور
 * عند نفس الكمية — مش رقم تاني بيتحسب لوحده.
 */

interface RowDraft {
  name: string
  workCenterId: string
  minutesPerPiece: string
  minutesPerOrder: string
}

const EMPTY_ROW: RowDraft = { name: '', workCenterId: '', minutesPerPiece: '', minutesPerOrder: '' }

function rowPreview(draft: RowDraft, rate: number, qty: number) {
  const perPiece = Number(draft.minutesPerPiece) || 0
  const perOrder = Number(draft.minutesPerOrder) || 0
  if (perPiece <= 0 && perOrder <= 0) return null
  const inputs: RecipeOperationInput[] = []
  if (perPiece > 0) inputs.push({ name: draft.name || '—', hourlyRateEgp: rate, minutes: perPiece, scope: 'per_piece' })
  if (perOrder > 0) inputs.push({ name: draft.name || '—', hourlyRateEgp: rate, minutes: perOrder, scope: 'per_order' })
  try {
    const res = computeOperationsCost(inputs, qty)
    return {
      costEgp: Number((res.perPieceEgp + res.perOrderEgp).toFixed(4)),
      perPieceShareEgp: res.totalPerPieceEgp
    }
  } catch {
    return null
  }
}

function OperationRow({
  op,
  centers,
  qty,
  onChanged
}: {
  op: RecipeOperationDto
  centers: WorkCenterDto[]
  qty: number
  onChanged: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const pushToast = useToastStore((s) => s.push)
  const [draft, setDraft] = useState<RowDraft>({
    name: op.name,
    workCenterId: op.workCenterId ? String(op.workCenterId) : '',
    minutesPerPiece: op.minutesPerPiece ? String(op.minutesPerPiece) : '',
    minutesPerOrder: op.minutesPerOrder ? String(op.minutesPerOrder) : ''
  })

  const center = centers.find((c) => String(c.id) === draft.workCenterId)
  const rate = center?.hourlyRateEgp ?? op.hourlyRateEgp
  const preview = useMemo(() => rowPreview(draft, rate, qty), [draft, rate, qty])

  const saveMut = useMutation({
    mutationFn: () =>
      window.api.saveRecipeOperation({
        id: op.id,
        recipeId: op.recipeId,
        name: draft.name.trim(),
        workCenterId: draft.workCenterId ? Number(draft.workCenterId) : null,
        minutesPerPiece: Number(draft.minutesPerPiece) || 0,
        minutesPerOrder: Number(draft.minutesPerOrder) || 0,
        seq: op.seq
      }),
    onSuccess: () => {
      pushToast('success', t('recipeOps.saved'))
      onChanged()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteMut = useMutation({
    mutationFn: () => window.api.deleteRecipeOperation(op.id),
    onSuccess: () => {
      pushToast('success', t('recipeOps.deleted'))
      onChanged()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const set = (key: keyof RowDraft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }))

  return (
    <div className="grid grid-cols-1 gap-2 rounded-[10px] border border-border bg-surface px-3 py-2 md:grid-cols-12 md:items-end">
      <label className="space-y-1 md:col-span-3">
        <span className="text-[11px] text-text-muted">{t('recipeOps.operationName')}</span>
        <Input value={draft.name} onChange={set('name')} />
      </label>
      <label className="space-y-1 md:col-span-3">
        <span className="text-[11px] text-text-muted">{t('recipeOps.workCenter')}</span>
        <Select value={draft.workCenterId} onChange={set('workCenterId')}>
          <option value="">{t('recipeOps.noCenter')}</option>
          {centers.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name} — {formatMoney(c.hourlyRateInt, 2)} ج/س
            </option>
          ))}
        </Select>
      </label>
      <label className="space-y-1 md:col-span-2">
        <span className="text-[11px] text-text-muted">{t('recipeOps.minutesPerPiece')}</span>
        <Input value={draft.minutesPerPiece} onChange={set('minutesPerPiece')} inputMode="decimal" />
      </label>
      <label className="space-y-1 md:col-span-2">
        <span className="text-[11px] text-text-muted">{t('recipeOps.minutesPerOrder')}</span>
        <Input value={draft.minutesPerOrder} onChange={set('minutesPerOrder')} inputMode="decimal" />
      </label>
      <div className="md:col-span-2 text-left">
        <div className="text-[11px] text-text-muted">{t('recipeOps.lineCost')}</div>
        <div className="text-[13px] font-semibold text-text tabular-nums">
          {preview ? `${preview.costEgp.toFixed(4)} ج` : '—'}
        </div>
        {preview && (
          <div className="text-[10.5px] text-text-subtle tabular-nums">
            {t('recipeOps.perPieceShare')}: {preview.perPieceShareEgp.toFixed(4)} ج
          </div>
        )}
      </div>
      <div className="flex gap-1 md:col-span-12 md:justify-end">
        <Button variant="ghost" onClick={() => deleteMut.mutate()} disabled={deleteMut.isPending}>
          <Trash2 size={14} /> {t('recipeOps.remove')}
        </Button>
        <Button onClick={() => saveMut.mutate()} disabled={saveMut.isPending}>
          <Save size={14} /> {t('recipeOps.save')}
        </Button>
      </div>
      <div className="md:col-span-12 text-[10.5px] text-text-subtle tabular-nums" dir="ltr">
        {op.formula}
      </div>
    </div>
  )
}

export function RecipeOperationsPage(): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [recipeId, setRecipeId] = useState<number | null>(null)
  const [qty, setQty] = useState('500')
  const [newRow, setNewRow] = useState<RowDraft>(EMPTY_ROW)

  const recipesQ = useQuery({ queryKey: ['cost-recipes'], queryFn: () => window.api.listCostRecipes() })
  const centersQ = useQuery({ queryKey: ['work-centers'], queryFn: () => window.api.listWorkCenters() })
  const recipes = recipesQ.data ?? []
  const centers = centersQ.data ?? []
  const activeRecipeId = recipeId ?? recipes[0]?.id ?? null
  const qtyNum = Math.max(1, Math.floor(Number(qty) || 0))

  const opsQ = useQuery({
    queryKey: ['recipe-operations', activeRecipeId, qtyNum],
    queryFn: () => window.api.listRecipeOperations(activeRecipeId as number, qtyNum),
    enabled: activeRecipeId !== null
  })

  const view = opsQ.data
  const refresh = () => void qc.invalidateQueries({ queryKey: ['recipe-operations'] })

  const addMut = useMutation({
    mutationFn: () =>
      window.api.saveRecipeOperation({
        recipeId: activeRecipeId as number,
        name: newRow.name.trim(),
        workCenterId: newRow.workCenterId ? Number(newRow.workCenterId) : null,
        minutesPerPiece: Number(newRow.minutesPerPiece) || 0,
        minutesPerOrder: Number(newRow.minutesPerOrder) || 0
      }),
    onSuccess: () => {
      pushToast('success', t('recipeOps.saved'))
      setNewRow(EMPTY_ROW)
      refresh()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const setNew = (key: keyof RowDraft) => (e: { target: { value: string } }) =>
    setNewRow((d) => ({ ...d, [key]: e.target.value }))

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('recipeOps.title')}
        subtitle={t('recipeOps.subtitle')}
        actions={
          <div className="flex items-end gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('recipeOps.recipe')}</span>
              <Select
                value={activeRecipeId ? String(activeRecipeId) : ''}
                onChange={(e) => setRecipeId(Number(e.target.value))}
              >
                {recipes.map((r) => (
                  <option key={r.id} value={String(r.id)}>
                    {r.nameAr}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-text-muted">{t('recipeOps.qty')}</span>
              <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" className="w-24" />
            </label>
          </div>
        }
      />

      {recipes.length === 0 && (
        <Section title={t('recipeOps.title')}>
          <div className="text-[12px] text-text-muted">{t('recipeOps.noRecipes')}</div>
        </Section>
      )}

      {activeRecipeId !== null && (
        <Section title={t('recipeOps.operations')}>
          <div className="space-y-2">
            {view?.lines.map((op) => (
              <OperationRow key={op.id} op={op} centers={centers} qty={qtyNum} onChanged={refresh} />
            ))}
            {view && view.lines.length === 0 && (
              <div className="rounded-[10px] bg-surface-subtle px-3 py-2 text-[12px] text-text-muted">
                {t('recipeOps.noOperations')}
              </div>
            )}

            {view && (
              <div className="rounded-[var(--radius-card)] border border-border bg-surface-subtle px-4 py-3 space-y-1">
                <div className="flex justify-between text-[12px]">
                  <span className="text-text-muted">{t('recipeOps.perPieceTotal')}</span>
                  <span className="font-semibold tabular-nums">{view.perPieceEgp.toFixed(4)} ج</span>
                </div>
                <div className="flex justify-between text-[12px]">
                  <span className="text-text-muted">{t('recipeOps.perOrderTotal')}</span>
                  <span className="font-semibold tabular-nums">{view.perOrderEgp.toFixed(4)} ج</span>
                </div>
                <div className="flex justify-between text-[12px]">
                  <span className="text-text-muted">
                    {t('recipeOps.perOrderShare', { qty: view.qty })}
                  </span>
                  <span className="font-semibold tabular-nums">{view.perOrderSharePerPieceEgp.toFixed(4)} ج</span>
                </div>
                <div className="flex justify-between border-t border-border pt-1 text-[13px]">
                  <span className="font-semibold text-text">{t('recipeOps.totalPerPiece')}</span>
                  <span className="font-bold text-primary tabular-nums">{view.totalPerPieceEgp.toFixed(4)} ج</span>
                </div>
                {view.hasCenterWithoutRate && (
                  <div className="rounded-[10px] bg-warn-bg px-3 py-2 text-[11.5px] text-warn">
                    {t('recipeOps.centerWithoutRate')}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 rounded-[10px] border border-dashed border-border px-3 py-2 md:grid-cols-12 md:items-end">
              <label className="space-y-1 md:col-span-3">
                <span className="text-[11px] text-text-muted">{t('recipeOps.operationName')}</span>
                <Input value={newRow.name} onChange={setNew('name')} placeholder={t('recipeOps.operationPlaceholder')} />
              </label>
              <label className="space-y-1 md:col-span-3">
                <span className="text-[11px] text-text-muted">{t('recipeOps.workCenter')}</span>
                <Select value={newRow.workCenterId} onChange={setNew('workCenterId')}>
                  <option value="">{t('recipeOps.noCenter')}</option>
                  {centers.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} — {formatMoney(c.hourlyRateInt, 2)} ج/س
                    </option>
                  ))}
                </Select>
              </label>
              <label className="space-y-1 md:col-span-2">
                <span className="text-[11px] text-text-muted">{t('recipeOps.minutesPerPiece')}</span>
                <Input value={newRow.minutesPerPiece} onChange={setNew('minutesPerPiece')} inputMode="decimal" />
              </label>
              <label className="space-y-1 md:col-span-2">
                <span className="text-[11px] text-text-muted">{t('recipeOps.minutesPerOrder')}</span>
                <Input value={newRow.minutesPerOrder} onChange={setNew('minutesPerOrder')} inputMode="decimal" />
              </label>
              <div className="md:col-span-2 flex justify-end">
                <Button onClick={() => addMut.mutate()} disabled={addMut.isPending || !newRow.name.trim()}>
                  <Plus size={14} /> {t('recipeOps.addOperation')}
                </Button>
              </div>
            </div>
          </div>
        </Section>
      )}
    </div>
  )
}
