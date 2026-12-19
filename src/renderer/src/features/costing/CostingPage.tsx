import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2, Save, Calculator, Package, ListChecks } from 'lucide-react'
import type { CostDepartmentKey, CostMaterialDto, CostRecipeDto } from '@shared/contracts'
import {
  MATERIAL_UNITS,
  RECIPE_UNITS,
  computeRecipeCost,
  recipeUnitsFor,
  type CostEngineResult,
  type MaterialUnit,
  type RecipeUnit
} from '@shared/costEngine'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Section } from '@renderer/components/ui/Layout'
import { StatCard, IconChip, StatusDot } from '@renderer/components/ui/System'
import { Icon } from '@renderer/components/ui/Icon'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney } from '@renderer/lib/format'

const DEPARTMENTS: Array<{ key: CostDepartmentKey; labelKey: string }> = [
  { key: 'silk_screen', labelKey: 'departments.silk_screen' },
  { key: 'dtf', labelKey: 'departments.dtf' },
  { key: 'lc', labelKey: 'departments.lc' },
  { key: 'sewing', labelKey: 'departments.sewing_own' }
]

const DEPARTMENT_LABEL_KEYS: Record<CostDepartmentKey, string> = {
  silk_screen: 'departments.silk_screen',
  dtf: 'departments.dtf',
  lc: 'departments.lc',
  sewing: 'departments.sewing_own'
}

const UNIT_LABELS: Record<string, string> = {
  kg: 'كجم',
  g: 'جرام',
  l: 'لتر',
  ml: 'مللي',
  m: 'متر',
  m2: 'متر مربع',
  cm: 'سم',
  cm2: 'سم مربع',
  piece: 'قطعة',
  sheet: 'ورقة',
  hour: 'ساعة'
}

type TabKey = 'materials' | 'recipes' | 'calculator'

export function CostingPage() {
  const { t } = useTranslation()
  const [department, setDepartment] = useState<CostDepartmentKey>('silk_screen')
  const [allDepartments, setAllDepartments] = useState(false)
  const [tab, setTab] = useState<TabKey>('materials')

  return (
    <div className="flex flex-col gap-[var(--space-lg)]">
      <PageHeader
        title={t('costing.title')}
        subtitle={t('costing.subtitle')}
      />

      <div className="flex flex-wrap items-center gap-2">
        {DEPARTMENTS.map((dept) => (
          <button
            key={dept.key}
            type="button"
            onClick={() => {
              setDepartment(dept.key)
              setAllDepartments(false)
            }}
            className={`h-[34px] px-3 rounded-full text-[13px] transition-colors ${
              department === dept.key
                ? 'bg-primary text-on-primary font-semibold'
                : 'bg-surface-muted text-text-muted hover:text-text'
            }`}
          >
            {t(dept.labelKey)}
          </button>
        ))}
        {tab === 'materials' && (
          <button
            type="button"
            onClick={() => setAllDepartments((v) => !v)}
            className={`h-[34px] px-3 rounded-full text-[13px] border transition-colors ${
              allDepartments
                ? 'border-primary text-primary font-semibold'
                : 'border-border text-text-muted hover:text-text'
            }`}
          >
            {t('costing.allDepartments')}
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 border-b border-border">
        {(
          [
            ['materials', 'costing.tabMaterials', <Package size={15} key="m" />],
            ['recipes', 'costing.tabRecipes', <ListChecks size={15} key="r" />],
            ['calculator', 'costing.tabCalculator', <Calculator size={15} key="c" />]
          ] as Array<[TabKey, string, JSX.Element]>
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 h-[38px] px-3 text-[13px] border-b-2 -mb-px transition-colors ${
              tab === key
                ? 'border-primary text-primary font-semibold'
                : 'border-transparent text-text-muted hover:text-text'
            }`}
          >
            {icon}
            {t(label)}
          </button>
        ))}
      </div>

      {tab === 'materials' && (
        <MaterialsTab department={allDepartments ? null : department} />
      )}
      {tab === 'recipes' && <RecipesTab department={department} />}
      {tab === 'calculator' && <CalculatorTab department={department} />}
    </div>
  )
}

function MaterialsTab({ department }: { department: CostDepartmentKey | null }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const materialsQ = useQuery({
    queryKey: ['cost-materials', department ?? 'all'],
    queryFn: () => window.api.listCostMaterials(department ?? undefined)
  })
  const [draft, setDraft] = useState<{
    nameAr: string
    unit: MaterialUnit
    unitPriceEgp: string
    supplier: string
  }>({ nameAr: '', unit: 'kg', unitPriceEgp: '', supplier: '' })

  async function saveMaterial(material: CostMaterialDto, patch: Partial<CostMaterialDto>) {
    try {
      await window.api.saveCostMaterial({
        id: material.id,
        department: material.department,
        nameAr: patch.nameAr ?? material.nameAr,
        nameEn: material.nameEn,
        unit: (patch.unit ?? material.unit) as MaterialUnit,
        unitPriceEgp: patch.unitPriceEgp ?? material.unitPriceEgp,
        supplier: patch.supplier ?? material.supplier,
        note: material.note,
        isActive: true
      })
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['cost-materials'] })
      await qc.invalidateQueries({ queryKey: ['cost-recipes'] })
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : t('common.error'))
    }
  }

  async function addMaterial(event: React.FormEvent) {
    event.preventDefault()
    if (!draft.nameAr.trim()) return
    try {
      await window.api.saveCostMaterial({
        department: department ?? 'silk_screen',
        nameAr: draft.nameAr.trim(),
        nameEn: '',
        unit: draft.unit,
        unitPriceEgp: Number(draft.unitPriceEgp) || 0,
        supplier: draft.supplier,
        note: '',
        isActive: true
      })
      pushToast('success', t('common.saved'))
      setDraft({ nameAr: '', unit: 'kg', unitPriceEgp: '', supplier: '' })
      await qc.invalidateQueries({ queryKey: ['cost-materials'] })
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : t('common.error'))
    }
  }

  async function removeMaterial(material: CostMaterialDto) {
    try {
      await window.api.deleteCostMaterial(material.id)
      pushToast('success', t('common.saved'))
      await qc.invalidateQueries({ queryKey: ['cost-materials'] })
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : t('common.error'))
    }
  }

  const rows = materialsQ.data ?? []

  return (
    <div className="flex flex-col gap-[var(--space-md)]">
      <Section title={t('costing.materialsTitle')} description={t('costing.materialsHint')}>
        <form
          onSubmit={addMaterial}
          className="grid grid-cols-1 md:grid-cols-[1.4fr_110px_120px_1fr_auto] items-end gap-2 pb-4"
        >
          <label className="flex flex-col gap-1 text-[12px] text-text-muted">
            {t('costing.materialName')}
            <Input
              value={draft.nameAr}
              onChange={(e) => setDraft({ ...draft, nameAr: e.target.value })}
              placeholder={t('costing.materialName')}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-text-muted">
            {t('costing.unit')}
            <Select
              value={draft.unit}
              onChange={(e) => setDraft({ ...draft, unit: e.target.value as MaterialUnit })}
              className=""
            >
              {MATERIAL_UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {UNIT_LABELS[unit]}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-text-muted">
            {t('costing.unitPrice')}
            <Input
              type="number"
              step="0.01"
              min="0"
              value={draft.unitPriceEgp}
              onChange={(e) => setDraft({ ...draft, unitPriceEgp: e.target.value })}
              dir="ltr"
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-text-muted">
            {t('costing.supplier')}
            <Input
              value={draft.supplier}
              onChange={(e) => setDraft({ ...draft, supplier: e.target.value })}
            />
          </label>
          <Button type="submit" variant="primary" className="h-[34px] whitespace-nowrap">
            <Icon icon={Plus} size={15} />
            {t('costing.addMaterial')}
          </Button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-text-muted text-[12px] bg-surface-subtle">
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.materialName')}</th>
                {department === null && (
                  <th className="text-start font-medium px-3 h-[34px]">{t('costing.department')}</th>
                )}
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.unit')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.unitPrice')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.supplier')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.updatedAt')}</th>
                <th className="px-3 h-[34px]" />
              </tr>
            </thead>
            <tbody>
              {rows.map((material) => (
                <MaterialRow
                  key={material.id}
                  material={material}
                  showDepartment={department === null}
                  onSave={(patch) => saveMaterial(material, patch)}
                  onDelete={() => removeMaterial(material)}
                />
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={department === null ? 7 : 6} className="px-3 h-[34px] text-text-subtle">
                    {t('costing.emptyMaterials')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}

function MaterialRow({
  material,
  showDepartment,
  onSave,
  onDelete
}: {
  material: CostMaterialDto
  showDepartment?: boolean
  onSave: (patch: Partial<CostMaterialDto>) => void
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const [price, setPrice] = useState(String(material.unitPriceEgp))
  const [supplier, setSupplier] = useState(material.supplier)

  return (
    <tr className="border-t border-border h-[34px]">
      <td className="px-3 font-medium">{material.nameAr}</td>
      {showDepartment && (
        <td className="px-3 text-text-muted">{t(DEPARTMENT_LABEL_KEYS[material.department] ?? 'departments.silk_screen')}</td>
      )}
      <td className="px-3 text-text-muted">{UNIT_LABELS[material.unit] ?? material.unit}</td>
      <td className="px-3">
        <input
          type="number"
          step="0.01"
          min="0"
          dir="ltr"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          onBlur={() => Number(price) !== material.unitPriceEgp && onSave({ unitPriceEgp: Number(price) })}
          className="h-[26px] w-[110px] px-2 rounded-md border border-border-strong bg-surface text-text tabular-nums"
        />
      </td>
      <td className="px-3">
        <input
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          onBlur={() => supplier !== material.supplier && onSave({ supplier })}
          className="h-[26px] w-[150px] px-2 rounded-md border border-border-strong bg-surface text-text"
        />
      </td>
      <td className="px-3 text-text-subtle tabular-nums" dir="ltr">
        {material.updatedAt.slice(0, 10)}
      </td>
      <td className="px-3 text-end">
        <button
          type="button"
          onClick={onDelete}
          className="text-text-subtle hover:text-danger"
          title="delete"
        >
          <Icon icon={Trash2} size={15} />
        </button>
      </td>
    </tr>
  )
}

function RecipesTab({ department }: { department: CostDepartmentKey }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const recipesQ = useQuery({
    queryKey: ['cost-recipes', department],
    queryFn: () => window.api.listCostRecipes(department)
  })
  const materialsQ = useQuery({ queryKey: ['cost-materials'], queryFn: () => window.api.listCostMaterials() })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const recipes = recipesQ.data ?? []
  const selected = recipes.find((r) => r.id === selectedId) ?? recipes[0] ?? null
  const materials = (materialsQ.data ?? []).filter((m) => m.department === department)

  if (!selected) {
    return <Section title={t('costing.recipesTitle')}>{t('costing.emptyRecipes')}</Section>
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-[var(--space-md)]">
      <Section title={t('costing.recipesTitle')} className="self-start">
        <div className="flex flex-col gap-1">
          {recipes.map((recipe) => (
            <button
              key={recipe.id}
              type="button"
              onClick={() => setSelectedId(recipe.id)}
              className={`text-start px-3 h-[34px] rounded-md text-[13px] ${
                selected.id === recipe.id
                  ? 'bg-primary-container text-on-primary-container font-semibold'
                  : 'text-text-muted hover:bg-surface-subtle'
              }`}
            >
              {recipe.nameAr}
              {recipe.isDefault && (
                <span className="ms-2 text-[11px] text-text-subtle">{t('costing.defaultBadge')}</span>
              )}
            </button>
          ))}
        </div>
      </Section>
      <RecipeEditor
        key={selected.id}
        recipe={selected}
        materials={materials}
        onSaved={async () => {
          pushToast('success', t('common.saved'))
          await qc.invalidateQueries({ queryKey: ['cost-recipes'] })
        }}
        onError={(message) => pushToast('error', message)}
      />
    </div>
  )
}

function RecipeEditor({
  recipe,
  materials,
  onSaved,
  onError
}: {
  recipe: CostRecipeDto
  materials: CostMaterialDto[]
  onSaved: () => void
  onError: (message: string) => void
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    nameAr: recipe.nameAr,
    laborMinutes: String(recipe.laborMinutesPerPiece),
    laborRate: String(recipe.laborRatePerHourEgp),
    wastePct: String(recipe.wastePct),
    overheadPerPiece: String(recipe.overheadPerPieceEgp),
    overheadPerOrder: String(recipe.overheadPerOrderEgp),
    marginPct: String(recipe.marginPct),
    manualPrice: recipe.manualSellingPriceEgp === null ? '' : String(recipe.manualSellingPriceEgp),
    isDefault: recipe.isDefault
  })
  const [lines, setLines] = useState(
    recipe.lines.map((line) => ({
      materialId: line.materialId,
      scope: line.scope,
      qty: String(line.qty),
      unit: line.unit
    }))
  )

  const preview = useMemo<CostEngineResult>(() => {
    const engineMaterials = materials.map((m) => ({
      materialId: m.id,
      name: m.nameAr,
      unit: m.unit as MaterialUnit,
      unitPriceEgp: m.unitPriceEgp
    }))
    return computeRecipeCost(
      {
        qty: 100,
        lines: lines.map((line) => ({
          materialId: line.materialId,
          qty: Number(line.qty) || 0,
          unit: line.unit as RecipeUnit,
          scope: line.scope
        })),
        laborMinutesPerPiece: Number(form.laborMinutes) || 0,
        laborRatePerHourEgp: Number(form.laborRate) || 0,
        wastePct: Number(form.wastePct) || 0,
        overheadPerPieceEgp: Number(form.overheadPerPiece) || 0,
        overheadPerOrderEgp: Number(form.overheadPerOrder) || 0,
        marginPct: Number(form.marginPct) || 0,
        manualSellingPriceEgp: form.manualPrice === '' ? null : Number(form.manualPrice)
      },
      engineMaterials
    )
  }, [form, lines, materials])

  async function save() {
    try {
      await window.api.saveCostRecipe({
        id: recipe.id,
        department: recipe.department,
        nameAr: form.nameAr,
        nameEn: recipe.nameEn,
        laborMinutesPerPiece: Number(form.laborMinutes) || 0,
        laborRatePerHourEgp: Number(form.laborRate) || 0,
        wastePct: Number(form.wastePct) || 0,
        overheadPerPieceEgp: Number(form.overheadPerPiece) || 0,
        overheadPerOrderEgp: Number(form.overheadPerOrder) || 0,
        marginPct: Number(form.marginPct) || 0,
        manualSellingPriceEgp: form.manualPrice === '' ? null : Number(form.manualPrice),
        isDefault: form.isDefault,
        note: recipe.note,
        lines: lines.map((line) => ({
          materialId: line.materialId,
          scope: line.scope,
          qty: Number(line.qty) || 0,
          unit: line.unit as RecipeUnit,
          note: ''
        }))
      })
      onSaved()
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <Section
      title={recipe.nameAr}
      description={t('costing.recipeHint')}
      actions={
        <Button type="button" variant="primary" onClick={save} className="h-[34px]">
          <Icon icon={Save} size={15} />
          {t('common.save')}
        </Button>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 pb-4">
        <Field label={t('costing.recipeName')}>
          <Input value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} />
        </Field>
        <Field label={t('costing.laborMinutes')}>
          <Input
            type="number"
            step="0.1"
            min="0"
            dir="ltr"
            value={form.laborMinutes}
            onChange={(e) => setForm({ ...form, laborMinutes: e.target.value })}
          />
        </Field>
        <Field label={t('costing.laborRate')}>
          <Input
            type="number"
            step="0.5"
            min="0"
            dir="ltr"
            value={form.laborRate}
            onChange={(e) => setForm({ ...form, laborRate: e.target.value })}
          />
        </Field>
        <Field label={t('costing.wastePct')}>
          <Input
            type="number"
            step="0.5"
            min="0"
            dir="ltr"
            value={form.wastePct}
            onChange={(e) => setForm({ ...form, wastePct: e.target.value })}
          />
        </Field>
        <Field label={t('costing.overheadPerPiece')}>
          <Input
            type="number"
            step="0.05"
            min="0"
            dir="ltr"
            value={form.overheadPerPiece}
            onChange={(e) => setForm({ ...form, overheadPerPiece: e.target.value })}
          />
        </Field>
        <Field label={t('costing.overheadPerOrder')}>
          <Input
            type="number"
            step="1"
            min="0"
            dir="ltr"
            value={form.overheadPerOrder}
            onChange={(e) => setForm({ ...form, overheadPerOrder: e.target.value })}
          />
        </Field>
        <Field label={t('costing.marginPct')}>
          <Input
            type="number"
            step="1"
            min="0"
            dir="ltr"
            value={form.marginPct}
            onChange={(e) => setForm({ ...form, marginPct: e.target.value })}
          />
        </Field>
        <Field label={t('costing.manualPrice')}>
          <Input
            type="number"
            step="0.5"
            min="0"
            dir="ltr"
            placeholder="—"
            value={form.manualPrice}
            onChange={(e) => setForm({ ...form, manualPrice: e.target.value })}
          />
        </Field>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-text-muted text-[12px] bg-surface-subtle">
              <th className="text-start font-medium px-3 h-[34px]">{t('costing.material')}</th>
              <th className="text-start font-medium px-3 h-[34px]">{t('costing.scope')}</th>
              <th className="text-start font-medium px-3 h-[34px]">{t('costing.qty')}</th>
              <th className="text-start font-medium px-3 h-[34px]">{t('costing.unit')}</th>
              <th className="text-start font-medium px-3 h-[34px]">{t('costing.lineCost')}</th>
              <th className="px-3 h-[34px]" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const material = materials.find((m) => m.id === line.materialId)
              const lineResult = preview.lines.find((l) => l.materialId === line.materialId)
              const units = material ? recipeUnitsFor(material.unit as MaterialUnit) : RECIPE_UNITS
              return (
                <tr key={index} className="border-t border-border h-[34px]">
                  <td className="px-3">
                    <Select
                      value={line.materialId}
                      onChange={(e) => {
                        const next = [...lines]
                        next[index] = { ...line, materialId: Number(e.target.value) }
                        setLines(next)
                      }}
                      className="h-[26px] min-w-[180px]"
                    >
                      {materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.nameAr}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="px-3">
                    <Select
                      value={line.scope}
                      onChange={(e) => {
                        const next = [...lines]
                        next[index] = { ...line, scope: e.target.value as 'per_piece' | 'per_order' }
                        setLines(next)
                      }}
                      className="h-[26px] w-[120px]"
                    >
                      <option value="per_piece">{t('costing.perPiece')}</option>
                      <option value="per_order">{t('costing.perOrder')}</option>
                    </Select>
                  </td>
                  <td className="px-3">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      dir="ltr"
                      value={line.qty}
                      onChange={(e) => {
                        const next = [...lines]
                        next[index] = { ...line, qty: e.target.value }
                        setLines(next)
                      }}
                      className="h-[26px] w-[90px] px-2 rounded-md border border-border-strong bg-surface text-text tabular-nums"
                    />
                  </td>
                  <td className="px-3">
                    <Select
                      value={line.unit}
                      onChange={(e) => {
                        const next = [...lines]
                        next[index] = { ...line, unit: e.target.value }
                        setLines(next)
                      }}
                      className="h-[26px] w-[100px]"
                    >
                      {units.map((unit) => (
                        <option key={unit} value={unit}>
                          {UNIT_LABELS[unit]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="px-3 tabular-nums" dir="ltr">
                    {lineResult ? formatMoney(Math.round(lineResult.costEgp * 10000)) : '—'}
                  </td>
                  <td className="px-3 text-end">
                    <button
                      type="button"
                      onClick={() => setLines(lines.filter((_, i) => i !== index))}
                      className="text-text-subtle hover:text-danger"
                    >
                      <Icon icon={Trash2} size={15} />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-2 pt-3">
        <Button
          type="button"
          variant="secondary"
          className="h-[34px]"
          onClick={() =>
            setLines([
              ...lines,
              {
                materialId: materials[0]?.id ?? 0,
                scope: 'per_piece',
                qty: '0',
                unit: (materials[0] ? recipeUnitsFor(materials[0].unit as MaterialUnit)[0] : 'g') as string
              }
            ])
          }
          disabled={materials.length === 0}
        >
          <Icon icon={Plus} size={15} />
          {t('costing.addLine')}
        </Button>
        <label className="flex items-center gap-2 text-[12px] text-text-muted ms-auto">
          <input
            type="checkbox"
            checked={form.isDefault}
            onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
          />
          {t('costing.makeDefault')}
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 pt-4">
        <StatCard
          label={t('costing.unitCost')}
          value={formatMoney(Math.round(preview.unitCostEgp * 10000))}
          unit="ج"
          caption={t('costing.at100')}
        />
        <StatCard
          label={t('costing.unitSelling')}
          value={formatMoney(Math.round(preview.unitSellingPriceEgp * 10000))}
          unit="ج"
          tone="primary"
        />
        <StatCard
          label={t('costing.profitPerPiece')}
          value={formatMoney(Math.round(preview.profitPerPieceEgp * 10000))}
          unit="ج"
          tone={preview.profitPerPieceEgp >= 0 ? 'primary' : 'danger'}
        />
        <StatCard
          label={t('costing.marginPct')}
          value={`${preview.marginPct.toFixed(1)}%`}
          tone={preview.marginPct >= 10 ? 'neutral' : 'warning'}
        />
      </div>
    </Section>
  )
}

function CalculatorTab({ department }: { department: CostDepartmentKey }) {
  const { t } = useTranslation()
  const recipesQ = useQuery({
    queryKey: ['cost-recipes', department],
    queryFn: () => window.api.listCostRecipes(department)
  })
  const materialsQ = useQuery({ queryKey: ['cost-materials'], queryFn: () => window.api.listCostMaterials() })
  const recipes = recipesQ.data ?? []
  const [recipeId, setRecipeId] = useState<number | null>(null)
  const [qty, setQty] = useState('200')
  const [manualPrice, setManualPrice] = useState('')
  const recipe = recipes.find((r) => r.id === recipeId) ?? recipes[0] ?? null

  const result = useMemo(() => {
    if (!recipe) return null
    const materials = (materialsQ.data ?? [])
      .filter((m) => m.department === recipe.department)
      .map((m) => ({
        materialId: m.id,
        name: m.nameAr,
        unit: m.unit as MaterialUnit,
        unitPriceEgp: m.unitPriceEgp
      }))
    return computeRecipeCost(
      {
        qty: Number(qty) || 1,
        lines: recipe.lines.map((line) => ({
          materialId: line.materialId,
          qty: line.qty,
          unit: line.unit as RecipeUnit,
          scope: line.scope
        })),
        laborMinutesPerPiece: recipe.laborMinutesPerPiece,
        laborRatePerHourEgp: recipe.laborRatePerHourEgp,
        wastePct: recipe.wastePct,
        overheadPerPieceEgp: recipe.overheadPerPieceEgp,
        overheadPerOrderEgp: recipe.overheadPerOrderEgp,
        marginPct: recipe.marginPct,
        manualSellingPriceEgp: manualPrice === '' ? null : Number(manualPrice)
      },
      materials
    )
  }, [recipe, materialsQ.data, qty, manualPrice])

  if (!recipe || !result) {
    return <Section title={t('costing.tabCalculator')}>{t('costing.emptyRecipes')}</Section>
  }

  return (
    <div className="flex flex-col gap-[var(--space-md)]">
      <Section title={t('costing.calculatorTitle')} description={t('costing.calculatorHint')}>
        <div className="flex flex-wrap items-end gap-3 pb-4">
          <Field label={t('costing.recipe')}>
            <Select
              value={recipe.id}
              onChange={(e) => setRecipeId(Number(e.target.value))}
              className="w-[260px]"
            >
              {recipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nameAr}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('costing.qty')}>
            <Input
              type="number"
              min="1"
              dir="ltr"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-[120px]"
            />
          </Field>
          <Field label={t('costing.manualPrice')}>
            <Input
              type="number"
              min="0"
              step="0.5"
              dir="ltr"
              placeholder={t('costing.autoFromMargin')}
              value={manualPrice}
              onChange={(e) => setManualPrice(e.target.value)}
              className="w-[150px]"
            />
          </Field>
          <div className="ms-auto flex items-center gap-2 text-[12px] text-text-muted">
            <IconChip tone={result.priceSource === 'manual' ? 'warning' : 'primary'}>
              <Icon icon={Calculator} size={14} />
            </IconChip>
            {result.priceSource === 'manual' ? t('costing.priceManual') : t('costing.priceMargin')}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <StatCard
            label={t('costing.unitCost')}
            value={formatMoney(Math.round(result.unitCostEgp * 10000))}
            unit="ج"
            caption={`${t('costing.materials')}: ${formatMoney(Math.round(result.materialPerPieceEgp * 10000))} · ${t('costing.labor')}: ${formatMoney(Math.round(result.laborPerPieceEgp * 10000))}`}
          />
          <StatCard
            label={t('costing.totalCost')}
            value={formatMoney(Math.round(result.totalCostEgp * 10000))}
            unit="ج"
            caption={`${result.qty} ${t('costing.pieces')}`}
          />
          <StatCard
            label={t('costing.totalSelling')}
            value={formatMoney(Math.round(result.totalSellingEgp * 10000))}
            unit="ج"
            tone="primary"
          />
          <StatCard
            label={t('costing.totalProfit')}
            value={formatMoney(Math.round(result.totalProfitEgp * 10000))}
            unit="ج"
            caption={`${t('costing.margin')} ${result.marginPct.toFixed(1)}%`}
            tone={result.totalProfitEgp >= 0 ? 'primary' : 'danger'}
          />
        </div>

        <div className="pt-4 overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-text-muted text-[12px] bg-surface-subtle">
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.material')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.scope')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.consumption')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.unitPrice')}</th>
                <th className="text-start font-medium px-3 h-[34px]">{t('costing.lineCost')}</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={`${line.materialId}-${line.scope}`} className="border-t border-border h-[34px]">
                  <td className="px-3">{line.name}</td>
                  <td className="px-3 text-text-muted">
                    {line.scope === 'per_piece' ? t('costing.perPiece') : t('costing.perOrder')}
                  </td>
                  <td className="px-3 tabular-nums" dir="ltr">
                    {line.qty} {UNIT_LABELS[line.unit] ?? line.unit}
                  </td>
                  <td className="px-3 tabular-nums" dir="ltr">
                    {line.unitPriceEgp} / {UNIT_LABELS[recipe.lines.find((l) => l.materialId === line.materialId)?.unit ?? 'kg'] ?? ''}
                  </td>
                  <td className="px-3 tabular-nums" dir="ltr">
                    {formatMoney(Math.round(line.costEgp * 10000))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {result.warnings.length > 0 && (
          <div className="pt-3 flex flex-col gap-1">
            {result.warnings.map((warning) => (
              <StatusDot key={warning} tone="warning">
                {warning}
              </StatusDot>
            ))}
          </div>
        )}
      </Section>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[12px] text-text-muted">
      {label}
      {children}
    </label>
  )
}
