import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, RotateCcw, Save, Search } from 'lucide-react'
import type { AppSettingDto } from '@shared/contracts'
import { useErrorText } from '@renderer/lib/errors'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select, Switch } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { useToastStore } from '@renderer/components/ui/Toast'
import {
  SETTING_GROUPS,
  settingDef,
  type SettingDef,
  type SettingOption
} from './settingsCatalog'

/** المفاتيح اللي بتتظبط من تاب «هوية المنشأة» أو «النسخ الاحتياطي» مش من هنا. */
const OWNED_ELSEWHERE = new Set([
  'company_name',
  'company_address',
  'company_phone',
  'company_tax_id',
  'company_commercial_reg',
  'print_footer_note',
  'company_logo_data_url',
  'backup_folder',
  'document_hidden_sections'
])

type Drafts = Record<string, string>

function isBlank(value: string): boolean {
  return value.trim() === ''
}

/** قواعد التحقق لكل نوع حقل، ورسالة عربي مفهومة لكل خطأ. */
function validate(def: SettingDef | undefined, dto: AppSettingDto, value: string): string | null {
  const kind = def?.kind ?? 'text'
  if (kind === 'bool' || kind === 'enum') return null
  if (kind === 'number') {
    if (isBlank(value)) return 'اكتب قيمة رقمية'
    const num = Number(value)
    if (!Number.isFinite(num)) return 'القيمة لازم تكون رقم'
    const min = dto.min !== null ? Number(dto.min) : null
    const max = dto.max !== null ? Number(dto.max) : null
    if (min !== null && max !== null && (num < min || num > max)) {
      return `المسموح من ${min} إلى ${max}`
    }
    if (min !== null && num < min) return `أقل قيمة مسموحة ${min}`
    if (max !== null && num > max) return `أكبر قيمة مسموحة ${max}`
    return null
  }
  if (def?.kind === 'enum' && def.options) {
    if (!def.options.some((o) => o.value === value)) return 'اختر قيمة من القائمة'
    return null
  }
  // نصوص حرة: مفيش إلزام، بس الطول الزايد بيتقص
  if (value.length > 500) return 'النص أطول من المسموح (500 حرف)'
  return null
}

function defaultLabel(key: string): string {
  const words = key.split('_').join(' ')
  return `إعداد ${words}`
}

export function SettingsCatalogPanel({ settings }: { settings: AppSettingDto[] }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const errorText = useErrorText()

  const [drafts, setDrafts] = useState<Drafts>({})
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState<string>('all')
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState(false)

  const rows = useMemo(
    () => settings.filter((s) => !OWNED_ELSEWHERE.has(s.key)),
    [settings]
  )

  const meta = useMemo(() => {
    const byKey = new Map<string, SettingDef>()
    for (const row of rows) {
      const def = settingDef(row.key)
      if (def) byKey.set(row.key, def)
    }
    return byKey
  }, [rows])

  const stats = useMemo(() => {
    let adjusted = 0
    let example = 0
    let missing = 0
    for (const row of rows) {
      const def = settingDef(row.key)
      const kind = def?.kind ?? 'text'
      if (isBlank(row.value) && kind !== 'bool') missing += 1
      else if (row.isExample) example += 1
      else adjusted += 1
    }
    return { total: rows.length, adjusted, example, missing }
  }, [rows])

  const visibleGroups = useMemo(() => {
    const q = search.trim().toLowerCase()
    const byGroup = new Map<string, AppSettingDto[]>()
    for (const row of rows) {
      const def = settingDef(row.key)
      const gid = def?.group ?? 'other'
      if (group !== 'all' && gid !== group) continue
      if (q) {
        const haystack = [def?.label ?? '', def?.help ?? '', row.key, row.value]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) continue
      }
      const list = byGroup.get(gid) ?? []
      list.push(row)
      byGroup.set(gid, list)
    }
    return SETTING_GROUPS.filter((g) => (byGroup.get(g.id)?.length ?? 0) > 0).map((g) => ({
      ...g,
      rows: byGroup.get(g.id) ?? []
    }))
  }, [rows, search, group])

  const dirtyKeys = Object.keys(drafts).filter((key) => {
    const dto = rows.find((r) => r.key === key)
    return dto ? drafts[key] !== dto.value : false
  })

  const invalidKeys = dirtyKeys.filter((key) => {
    const dto = rows.find((r) => r.key === key)
    if (!dto) return false
    return validate(settingDef(key), dto, drafts[key] ?? dto.value) !== null
  })

  async function saveOne(key: string): Promise<void> {
    const dto = rows.find((r) => r.key === key)
    if (!dto) return
    const value = drafts[key] ?? dto.value
    if (validate(settingDef(key), dto, value) !== null) return
    setSavingKey(key)
    try {
      await window.api.updateSetting(key, value)
      setDrafts((d) => {
        const next = { ...d }
        delete next[key]
        return next
      })
      await qc.invalidateQueries({ queryKey: ['settings'] })
      pushToast('success', t('settings.savedOk'))
    } catch (err) {
      pushToast('error', errorText(err))
    } finally {
      setSavingKey(null)
    }
  }

  async function saveAll(): Promise<void> {
    if (invalidKeys.length > 0) return
    for (const key of dirtyKeys) {
      // نسير على المفاتيح واحدة واحدة عشان أي فشل يوقف ويظهر سببه
      await saveOne(key)
    }
  }

  async function approveExamples(): Promise<void> {
    setReviewing(true)
    try {
      const res = await window.api.markAllSettingsReviewed()
      await qc.invalidateQueries({ queryKey: ['settings'] })
      pushToast('success', t('settings.reviewedOk', { count: res.updatedCount }))
    } catch (err) {
      pushToast('error', errorText(err))
    } finally {
      setReviewing(false)
    }
  }

  function resetDraft(key: string): void {
    setDrafts((d) => {
      const next = { ...d }
      delete next[key]
      return next
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="sys-card px-[var(--card-p)] py-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <span className="text-[13px] font-semibold text-text">حالة الإعدادات</span>
            <span className="text-[11.5px] text-text-muted">
              {stats.adjusted} مضبوط · {stats.example} لسه افتراضي · {stats.missing} ناقص
            </span>
          </div>
          {stats.example > 0 && dirtyKeys.length === 0 && (
            <Button size="sm" variant="secondary" type="button" loading={reviewing} onClick={() => void approveExamples()}>
              <Check size={13} />
              <span>{t('settings.approveExamples', { count: stats.example })}</span>
            </Button>
          )}
          {dirtyKeys.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] text-text-muted">
                {dirtyKeys.length} تغيير لم يُحفظ
              </span>
              <Button size="sm" variant="secondary" type="button" onClick={() => setDrafts({})}>
                <RotateCcw size={13} />
                <span>تراجع</span>
              </Button>
              <Button
                size="sm"
                type="button"
                disabled={invalidKeys.length > 0}
                onClick={() => void saveAll()}
              >
                <Save size={13} />
                <span>حفظ التغييرات</span>
              </Button>
            </div>
          )}
        </div>
        <div
          className="h-1.5 rounded-full bg-surface-muted overflow-hidden"
          role="progressbar"
          aria-valuenow={stats.total === 0 ? 0 : Math.round((stats.adjusted / stats.total) * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-primary transition-all duration-normal"
            style={{ width: `${stats.total === 0 ? 0 : (stats.adjusted / stats.total) * 100}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-3 text-text-subtle"
            />
            <Input
              aria-label="بحث في الإعدادات"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم الإعداد أو كلمته..."
              className="pr-9"
            />
          </div>
          <Select
            aria-label="القسم"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
            className="w-52"
          >
            <option value="all">كل الأقسام</option>
            {SETTING_GROUPS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {visibleGroups.length === 0 && (
        <div className="sys-card px-[var(--card-p)] py-10 text-center text-[12.5px] text-text-muted">
          مفيش إعداد مطابق للبحث. جرّب كلمة تانية أو اختار «كل الأقسام».
        </div>
      )}

      {visibleGroups.map((g) => (
        <Section key={g.id} title={g.title} hint={g.hint}>
          <div className="flex flex-col">
            {g.rows.map((row) => (
              <SettingRow
                key={row.key}
                dto={row}
                def={meta.get(row.key)}
                value={drafts[row.key] ?? row.value}
                dirty={drafts[row.key] !== undefined && drafts[row.key] !== row.value}
                saving={savingKey === row.key}
                onChange={(v) => setDrafts((d) => ({ ...d, [row.key]: v }))}
                onReset={() => resetDraft(row.key)}
                onSave={() => void saveOne(row.key)}
              />
            ))}
          </div>
        </Section>
      ))}
    </div>
  )
}

function SettingRow({
  dto,
  def,
  value,
  dirty,
  saving,
  onChange,
  onReset,
  onSave
}: {
  dto: AppSettingDto
  def: SettingDef | undefined
  value: string
  dirty: boolean
  saving: boolean
  onChange: (value: string) => void
  onReset: () => void
  onSave: () => void
}) {
  const kind = def?.kind ?? 'text'
  const error = dirty ? validate(def, dto, value) : null
  const unit = def?.unit ?? (dto.unit && dto.unit !== 'نص' ? dto.unit : '')
  const limits =
    dto.min !== null || dto.max !== null
      ? `المدى المسموح: ${dto.min ?? '—'} إلى ${dto.max ?? '—'}`
      : ''

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] items-start gap-3 py-3 border-b border-border last:border-b-0">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-text">
            {def?.label ?? defaultLabel(dto.key)}
          </span>
          {dto.isExample && (
            <span className="text-[10.5px] px-1.5 h-[18px] inline-flex items-center rounded-pill bg-warning-container text-on-warning-container font-semibold">
              افتراضي
            </span>
          )}
          {isBlank(dto.value) && kind !== 'bool' && (
            <span className="text-[10.5px] px-1.5 h-[18px] inline-flex items-center gap-1 rounded-pill bg-danger-container text-on-danger-container font-semibold">
              <AlertTriangle size={11} />
              ناقص
            </span>
          )}
        </div>
        {def?.help && (
          <p className="text-[11.5px] leading-relaxed text-text-muted mt-0.5">{def.help}</p>
        )}
        {limits && <p className="text-[11px] text-text-subtle mt-0.5">{limits}</p>}
        {error && <p className="text-[11.5px] text-danger mt-1">{error}</p>}
      </div>

      <div className="flex items-center gap-2 justify-end">
        <div className="flex items-center gap-1.5">
          {kind === 'bool' ? (
            <Switch
              label={value === 'true' || value === '1' ? 'مفعّل' : 'متوقف'}
              checked={value === 'true' || value === '1'}
              onChange={(next) => onChange(next ? 'true' : 'false')}
            />
          ) : kind === 'enum' && def?.options ? (
            <Select
              aria-label={def.label}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              className="w-52"
            >
              {def.options.map((o: SettingOption) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          ) : (
            <Input
              aria-label={def?.label ?? dto.key}
              value={value}
              inputMode={kind === 'number' ? 'decimal' : undefined}
              dir={kind === 'number' ? 'ltr' : undefined}
              onChange={(e) => onChange(e.target.value)}
              className={kind === 'number' ? 'w-32 text-left' : 'w-64'}
              error={error ?? undefined}
            />
          )}
          {unit && <span className="text-[11.5px] text-text-subtle shrink-0">{unit}</span>}
        </div>
        <div className="w-[74px] flex justify-end">
          {dirty ? (
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" type="button" onClick={onReset} title="تراجع">
                <RotateCcw size={13} />
              </Button>
              <Button
                size="sm"
                type="button"
                loading={saving}
                disabled={Boolean(error)}
                onClick={onSave}
                title="حفظ"
              >
                <Check size={13} />
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
