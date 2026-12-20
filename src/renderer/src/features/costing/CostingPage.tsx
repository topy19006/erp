import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2, Save, Package, ListChecks, Ruler } from 'lucide-react'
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
import { ExcelExportButton } from '@renderer/components/shared/ExcelExportButton'
import { Section } from '@renderer/components/ui/Layout'
import { StatCard } from '@renderer/components/ui/System'
import { Icon } from '@renderer/components/ui/Icon'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatMoney } from '@renderer/lib/format'
import { computeRollConsumption, DEFAULT_GAP_CM, DEFAULT_ROLL_LENGTH_M } from '@shared/rollConsumption'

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

type TabKey = 'materials' | 'recipes' | 'roll'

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
        actions={<ExcelExportButton kind="cost_materials" />}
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
            ['roll', 'costing.tabRoll', <Ruler size={15} key="rl" />]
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
      {tab === 'roll' && <RollTab department={department} />}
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
          className="grid grid-cols-1 md:grid-cols-[1.5fr_120px_130px_1.2fr_auto] items-end gap-2.5 mb-4 p-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle/60"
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
          <Button type="submit" variant="primary" className="h-9 whitespace-nowrap">
            <Icon icon={Plus} size={15} />
            {t('costing.addMaterial')}
          </Button>
        </form>

        <div className="sys-table-wrap">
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

  async function addRecipe() {
    try {
      const created = await window.api.saveCostRecipe({
        department,
        nameAr: t('costing.newRecipe'),
        nameEn: '',
        laborMinutesPerPiece: 0,
        laborRatePerHourEgp: 0,
        wastePct: 0,
        overheadPerPieceEgp: 0,
        overheadPerOrderEgp: 0,
        marginPct: 0,
        manualSellingPriceEgp: null,
        isDefault: recipes.length === 0,
        note: '',
        lines: []
      })
      setSelectedId(created?.id ?? null)
      await qc.invalidateQueries({ queryKey: ['cost-recipes'] })
      pushToast('success', t('common.saved'))
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  async function removeRecipe(recipe: CostRecipeDto) {
    if (!window.confirm(t('costing.deleteRecipeConfirm'))) return
    try {
      await window.api.deleteCostRecipe(recipe.id)
      setSelectedId(null)
      await qc.invalidateQueries({ queryKey: ['cost-recipes'] })
      pushToast('success', t('common.saved'))
    } catch (error) {
      pushToast('error', error instanceof Error ? error.message : String(error))
    }
  }

  const newRecipeButton = (
    <Button type="button" variant="secondary" onClick={addRecipe} className="h-[34px]">
      <Icon icon={Plus} size={15} />
      {t('costing.newRecipe')}
    </Button>
  )

  if (!selected) {
    return (
      <Section title={t('costing.recipesTitle')} actions={newRecipeButton}>
        <p className="text-[13px] text-text-subtle">{t('costing.emptyRecipes')}</p>
      </Section>
    )
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-[var(--space-md)]">
      <Section title={t('costing.recipesTitle')} className="self-start" actions={newRecipeButton}>
        <div className="flex flex-col gap-1">
          {recipes.map((recipe) => (
            <div key={recipe.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedId(recipe.id)}
                className={`flex-1 text-start px-3 h-[34px] rounded-md text-[13px] ${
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
              <button
                type="button"
                title={t('costing.deleteRecipe')}
                aria-label={t('costing.deleteRecipe')}
                onClick={() => removeRecipe(recipe)}
                className="h-[34px] w-[30px] inline-flex items-center justify-center rounded-md text-text-subtle hover:text-danger hover:bg-danger-container"
              >
                <Icon icon={Trash2} size={15} />
              </button>
            </div>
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

  const preview = useMemo<{ result: CostEngineResult | null; error: string | null }>(() => {
    const engineMaterials = materials.map((m) => ({
      materialId: m.id,
      name: m.nameAr,
      unit: m.unit as MaterialUnit,
      unitPriceEgp: m.unitPriceEgp
    }))
    try {
      return { result: computeRecipeCost(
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
      ), error: null }
    } catch (error) {
      // هامش غير صالح (صفر أو 100% أو أكتر) بيرمي رسالة عربي — بنعرضها بدل ما الشاشة تقع.
      return { result: null, error: error instanceof Error ? error.message : String(error) }
    }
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
        <Field label={t('costing.marginPctInput')}>
          <Input
            type="number"
            step="1"
            min="0"
            dir="ltr"
            value={form.marginPct}
            onChange={(e) => setForm({ ...form, marginPct: e.target.value })}
          />
          <span className="text-[11px] text-text-subtle leading-snug">{t('costing.marginPctHint')}</span>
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

      <div className="sys-table-wrap">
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
              const lineResult = preview.result?.lines.find((l) => l.materialId === line.materialId)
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

      {preview.error ? (
        <div className="mt-4 rounded-[var(--radius-control)] border border-danger/30 bg-danger-container px-3 py-2 text-[12px] text-on-danger-container">
          {preview.error}
        </div>
      ) : null}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 pt-4">
        <StatCard
          label={t('costing.unitCost')}
          value={preview.result ? formatMoney(Math.round(preview.result.unitCostEgp * 10000)) : '—'}
          unit="ج"
          caption={t('costing.at100')}
        />
        <StatCard
          label={t('costing.unitSelling')}
          value={preview.result ? formatMoney(Math.round(preview.result.unitSellingPriceEgp * 10000)) : '—'}
          unit="ج"
          tone="primary"
        />
        <StatCard
          label={t('costing.profitPerPiece')}
          value={preview.result ? formatMoney(Math.round(preview.result.profitPerPieceEgp * 10000)) : '—'}
          unit="ج"
          tone={preview.result && preview.result.profitPerPieceEgp < 0 ? 'danger' : 'primary'}
        />
        <StatCard
          label={t('costing.marginPct')}
          value={preview.result ? `${preview.result.marginPct.toFixed(1)}%` : '—'}
          tone={preview.result && preview.result.marginPct < 10 ? 'warning' : 'neutral'}
        />
      </div>
    </Section>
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

/** حاسبة استهلاك الرول: كام متر وكام رول لأمر طباعة/قص بعدد رسمات ومقاس معروف. */
function RollTab({ department }: { department: CostDepartmentKey }) {
  const { t } = useTranslation()
  const materialsQ = useQuery({
    queryKey: ['cost-materials', department],
    queryFn: () => window.api.listCostMaterials(department)
  })
  const materials = materialsQ.data ?? []
  const rollMaterials = materials.filter((m) => m.unit === 'm' || m.unit === 'm2')

  const [widthChoice, setWidthChoice] = useState('60')
  const [customWidth, setCustomWidth] = useState('')
  const [pieceWidth, setPieceWidth] = useState('20')
  const [pieceHeight, setPieceHeight] = useState('30')
  const [gap, setGap] = useState(String(DEFAULT_GAP_CM))
  const [qty, setQty] = useState('300')
  const [rollLength, setRollLength] = useState(String(DEFAULT_ROLL_LENGTH_M))
  const [materialId, setMaterialId] = useState('')

  const selectedMaterial =
    materials.find((m) => String(m.id) === materialId) ?? rollMaterials[0] ?? null
  const effectiveWidth = widthChoice === 'custom' ? customWidth : widthChoice

  const res = useMemo(
    () =>
      computeRollConsumption({
        rollWidthCm: Number(effectiveWidth),
        pieceWidthCm: Number(pieceWidth),
        pieceHeightCm: Number(pieceHeight),
        gapCm: Number(gap),
        qty: Number(qty),
        rollLengthM: Number(rollLength),
        pricePerMeterEgp: selectedMaterial ? selectedMaterial.unitPriceEgp : null
      }),
    [effectiveWidth, pieceWidth, pieceHeight, gap, qty, rollLength, selectedMaterial]
  )

  const savedByRotation = res.rotated
    ? Math.max(0, res.lengthWithoutRotationM - res.lengthWithRotationM)
    : 0

  return (
    <div className="flex flex-col gap-[var(--space-md)]">
      <Section title={t('costing.rollTitle')} description={t('costing.rollHint')}>
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
          <Field label={t('costing.rollWidth')}>
            <div className="flex gap-1">
              <Select value={widthChoice} onChange={(e) => setWidthChoice(e.target.value)}>
                <option value="30">30 {t('costing.cm')}</option>
                <option value="60">60 {t('costing.cm')}</option>
                <option value="custom">{t('costing.rollCustomWidth')}</option>
              </Select>
              {widthChoice === 'custom' && (
                <Input
                  type="number"
                  step="1"
                  min="0"
                  dir="ltr"
                  value={customWidth}
                  onChange={(e) => setCustomWidth(e.target.value)}
                  className="w-[90px]"
                />
              )}
            </div>
          </Field>
          <Field label={t('costing.pieceWidth')}>
            <Input
              type="number"
              step="0.5"
              min="0"
              dir="ltr"
              value={pieceWidth}
              onChange={(e) => setPieceWidth(e.target.value)}
            />
          </Field>
          <Field label={t('costing.pieceHeight')}>
            <Input
              type="number"
              step="0.5"
              min="0"
              dir="ltr"
              value={pieceHeight}
              onChange={(e) => setPieceHeight(e.target.value)}
            />
          </Field>
          <Field label={t('costing.gapBetween')}>
            <Input
              type="number"
              step="0.1"
              min="0"
              dir="ltr"
              value={gap}
              onChange={(e) => setGap(e.target.value)}
            />
          </Field>
          <Field label={t('costing.qtyRequired')}>
            <Input
              type="number"
              step="1"
              min="0"
              dir="ltr"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </Field>
          <Field label={t('costing.rollLength')}>
            <Input
              type="number"
              step="1"
              min="0"
              dir="ltr"
              value={rollLength}
              onChange={(e) => setRollLength(e.target.value)}
            />
          </Field>
          <Field label={t('costing.rollMaterial')}>
            <Select value={selectedMaterial ? String(selectedMaterial.id) : ''} onChange={(e) => setMaterialId(e.target.value)}>
              {rollMaterials.length === 0 && <option value="">{t('costing.rollNoMaterial')}</option>}
              {rollMaterials.map((m) => (
                <option key={m.id} value={String(m.id)}>
                  {m.nameAr} — {formatMoney(Math.round(m.unitPriceEgp * 10000))} ج/{t('costing.perMeter')}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Section>

      {res.error ? (
        <div className="rounded-[var(--radius-control)] border border-danger/30 bg-danger-container px-3 py-2 text-[13px] text-on-danger-container">
          {res.error}
        </div>
      ) : (
        <Section title={t('costing.rollResult')} description={t('costing.rollResultHint')}>
          {res.rotated && (
            <div className="mb-3 rounded-[var(--radius-control)] border border-primary/30 bg-primary-fixed px-3 py-2 text-[12px] text-on-primary-fixed">
              {t('costing.rollRotated', { meters: savedByRotation.toFixed(2) })}
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <StatCard
              label={t('costing.rollPerRow')}
              value={String(res.piecesPerRow)}
              caption={t('costing.rollPerRowCaption', {
                w: res.placedWidthCm,
                h: res.placedHeightCm
              })}
            />
            <StatCard label={t('costing.rollRows')} value={String(res.rows)} />
            <StatCard
              label={t('costing.rollLengthNeeded')}
              value={res.requiredLengthM.toFixed(2)}
              unit={t('costing.meter')}
              tone="primary"
            />
            <StatCard
              label={t('costing.rollCount')}
              value={String(res.rolls)}
              caption={t('costing.rollLengthCaption', { len: rollLength })}
            />
            <StatCard
              label={t('costing.rollWaste')}
              value={`${res.wastePct.toFixed(1)}%`}
              tone={res.wastePct > 40 ? 'warning' : 'neutral'}
            />
            <StatCard
              label={t('costing.rollCost')}
              value={res.materialCostEgp === null ? '—' : formatMoney(Math.round(res.materialCostEgp * 10000))}
              unit="ج"
              caption={
                selectedMaterial
                  ? t('costing.rollCostCaption', {
                      price: formatMoney(Math.round(selectedMaterial.unitPriceEgp * 10000))
                    })
                  : t('costing.rollNoMaterial')
              }
            />
            <StatCard
              label={t('costing.rollConsumed')}
              value={res.consumedAreaM2.toFixed(2)}
              unit={t('costing.sqm')}
            />
            <StatCard
              label={t('costing.rollUsed')}
              value={res.usedAreaM2.toFixed(2)}
              unit={t('costing.sqm')}
            />
          </div>
        </Section>
      )}
    </div>
  )
}
