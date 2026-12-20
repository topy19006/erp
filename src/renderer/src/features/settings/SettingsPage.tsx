import { useCallback, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { z } from 'zod'
import { Archive, Building2, CheckCheck, Database, FileText, Settings as SettingsIcon, ShieldAlert, Trash2, Upload, FileCheck2 } from 'lucide-react'
import type { AppSettingDto, BackupLogDto } from '@shared/contracts'
import { formatDateTime } from '@renderer/lib/format'
import { BrandLockup } from '@renderer/components/ui/Brand'
import { useSettings } from '@renderer/lib/settings'
import {
  DOCUMENT_KEYS,
  DOCUMENT_LABELS,
  DOCUMENT_SECTIONS,
  buildHiddenSectionsJson,
  parseHiddenSections,
  type DocumentKey
} from '@shared/documentSections'
import { useErrorText } from '@renderer/lib/errors'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { EmptyState, ErrorState, PageSkeleton, StatusBadge } from '@renderer/components/ui/Feedback'
import { ConfirmDialog } from '@renderer/components/ui/Modal'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Section } from '@renderer/components/ui/Layout'
import { Tabs } from '@renderer/components/ui/Tabs'
import { ApprovalLimitsTab } from './ApprovalLimitsTab'
import { useToastStore } from '@renderer/components/ui/Toast'
import { SystemAuditTab } from './SystemAuditTab'
import { SystemHealthBackupTab } from './SystemHealthBackupTab'
import { RecycleBinTab } from './RecycleBinTab'
import { ImportExcelTab } from './ImportExcelTab'
import { ArchiveTab } from './ArchiveTab'

type SysTab = 'company' | 'settings' | 'backup_health' | 'recycle' | 'import' | 'archive' | 'audit' | 'approvals'

const COMPANY_KEYS = [
  { key: 'company_name', labelKey: 'settings.companyName' },
  { key: 'company_address', labelKey: 'settings.companyAddress' },
  { key: 'company_phone', labelKey: 'settings.companyPhone' },
  { key: 'company_tax_id', labelKey: 'settings.companyTaxId' },
  { key: 'company_commercial_reg', labelKey: 'settings.companyCommercialReg' },
  { key: 'print_footer_note', labelKey: 'settings.footerNote' }
] as const

function classifySetting(key: string): string {
  if (key.startsWith('company_') || key === 'print_footer_note') return 'company'
  if (key.startsWith('auth_') || key === 'backup_retention_count') return 'security'
  if (key.includes('vat') || key.includes('wht') || key.includes('tax') || key.includes('acc_')) return 'accounting'
  if (key.includes('hourly') || key.includes('overtime') || key.includes('hr_')) return 'hr'
  if (key.includes('exp_')) return 'expenses'
  return 'production'
}

export function SettingsPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [tab, setTab] = useState<SysTab>('company')
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({})
  const [restoreId, setRestoreId] = useState<number | null>(null)

  const settings = useSettings()
  const errorText = useErrorText()

  const backupsQuery = useQuery({
    queryKey: ['backups'],
    queryFn: () => window.api.listBackups()
  })

  const backupFolderSetting =
    settings.all?.find((s) => s.key === 'backup_folder')?.value ?? ''

  const handleSaveSetting = useCallback(
    async (s: AppSettingDto) => {
      const rawVal = drafts[s.key] ?? s.value
      const hasBounds = s.min !== null || s.max !== null
      if (hasBounds) {
        let numSchema = z.number()
        if (s.min !== null) numSchema = numSchema.min(Number(s.min))
        if (s.max !== null) numSchema = numSchema.max(Number(s.max))
        const parsed = numSchema.safeParse(Number(rawVal))
        if (!parsed.success || rawVal.trim() === '') {
          setDraftErrors((e) => ({
            ...e,
            [s.key]: parsed.error?.issues[0]?.message ?? 'Invalid value'
          }))
          return
        }
      } else if (s.key !== 'backup_folder' && rawVal.trim() === '') {
        setDraftErrors((e) => ({ ...e, [s.key]: 'Required' }))
        return
      }
      setDraftErrors((e) => {
        const next = { ...e }
        delete next[s.key]
        return next
      })

      try {
        await window.api.updateSetting(s.key, rawVal)
        pushToast('success', t('settings.savedOk'))
        await qc.invalidateQueries({ queryKey: ['settings'] })
      } catch (err) {
        pushToast('error', errorText(err))
      }
    },
    [drafts, errorText, pushToast, qc, t]
  )

  const documentSectionsValue =
    (settings.all ?? []).find((x) => x.key === 'document_hidden_sections')?.value ?? '{}'
  const hiddenMap = useMemo(() => parseHiddenSections(documentSectionsValue), [documentSectionsValue])

  async function toggleDocumentSection(doc: DocumentKey, sectionKey: string): Promise<void> {
    const current = new Set(hiddenMap[doc] ?? [])
    if (current.has(sectionKey)) current.delete(sectionKey)
    else current.add(sectionKey)
    const next = { ...hiddenMap, [doc]: Array.from(current) }
    try {
      await window.api.updateSetting('document_hidden_sections', buildHiddenSectionsJson(next))
      pushToast('success', t('settings.savedOk'))
      await qc.invalidateQueries({ queryKey: ['settings'] })
    } catch (err) {
      pushToast('error', errorText(err))
    }
  }

  async function handleSaveCompany() {
    const changed = COMPANY_KEYS.map(({ key }) =>
      (settings.all ?? []).find((x) => x.key === key)
    ).filter(
      (s): s is NonNullable<typeof s> => !!s && drafts[s.key] !== undefined && drafts[s.key] !== s.value
    )
    setSavingCompany(true)
    try {
      for (const s of changed) {
        await window.api.updateSetting(s.key, drafts[s.key] ?? s.value)
      }
      pushToast('success', t('settings.savedOk'))
      await qc.invalidateQueries({ queryKey: ['settings'] })
    } catch (err) {
      pushToast('error', errorText(err))
    } finally {
      setSavingCompany(false)
    }
  }

  async function handlePickFolder() {
    const folder = await window.api.pickBackupFolder()
    if (folder) {
      pushToast('success', folder)
      await qc.invalidateQueries({ queryKey: ['settings'] })
    }
  }

  async function handleBackupNow() {
    try {
      await window.api.createBackupNow()
      pushToast('success', t('settings.backupCreatedOk'))
      await qc.invalidateQueries({ queryKey: ['backups'] })
      await qc.invalidateQueries({ queryKey: ['session'] })
    } catch (err) {
      pushToast('error', errorText(err))
    }
  }

  async function handleRestore(id: number) {
    try {
      await window.api.restoreBackup(id)
    } catch (err) {
      pushToast('error', errorText(err))
    }
  }

  const backupColumns = useMemo<ColumnDef<BackupLogDto, unknown>[]>(
    () => [
      {
        accessorKey: 'createdAt',
        header: () => t('settings.date'),
        cell: (c) => (
          <span className="text-text-muted tabular-nums">
            {formatDateTime(c.getValue() as string)}
          </span>
        )
      },
      { accessorKey: 'triggerType', header: () => t('settings.trigger') },
      {
        accessorKey: 'sizeBytes',
        header: () => t('settings.size'),
        meta: { align: 'numeric' },
        cell: (c) => `${Math.round((c.getValue() as number) / 1024)} KB`
      },
      {
        accessorKey: 'integrityOk',
        header: () => t('settings.integrity'),
        cell: (c) => {
          const ok = Boolean(c.getValue())
          return (
            <StatusBadge tone={ok ? 'success' : 'danger'}>
              {ok ? t('settings.integrityOk') : t('settings.integrityFail')}
            </StatusBadge>
          )
        }
      },
      {
        id: 'actions',
        header: () => '',
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={() => setRestoreId(row.original.id)}
          >
            {t('settings.restoreBtn')}
          </Button>
        )
      }
    ],
    [t]
  )

  const filteredSettings = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (settings.all ?? []).filter((s) => {
      const cat = classifySetting(s.key)
      if (cat === 'company') return false
      if (catFilter !== 'all' && cat !== catFilter) return false
      if (q && !s.key.toLowerCase().includes(q) && !s.value.toLowerCase().includes(q)) return false
      return true
    })
  }, [settings.all, search, catFilter])

  const [savingCompany, setSavingCompany] = useState(false)

  const exampleCount = (settings.all ?? []).filter((s) => s.isExample).length

  async function handleMarkReviewed() {
    try {
      const res = await window.api.markAllSettingsReviewed()
      pushToast('success', t('settings.reviewedOk', { count: res.updatedCount }))
      await qc.invalidateQueries({ queryKey: ['settings'] })
    } catch (err) {
      pushToast('error', errorText(err))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as SysTab)}
        items={[
          { value: 'company', label: t('settings.tabCompany'), icon: <Building2 size={14} /> },
          {
            value: 'settings',
            label: t('settings.tabSettings'),
            icon: <SettingsIcon size={14} />,
            badge: exampleCount > 0 ? exampleCount : undefined
          },
          { value: 'backup_health', label: t('settings.tabBackup'), icon: <Database size={14} /> },
          { value: 'recycle', label: t('ops.tabRecycle'), icon: <Trash2 size={14} /> },
          { value: 'import', label: t('ops.tabImport'), icon: <Upload size={14} /> },
          { value: 'archive', label: t('ops.tabArchive'), icon: <Archive size={14} /> },
          { value: 'audit', label: t('settings.tabAudit'), icon: <ShieldAlert size={14} /> },
          {
            value: 'approvals',
            label: t('settings.tabApprovals'),
            icon: <FileCheck2 size={14} />
          }
        ]}
      />

      {tab === 'company' && (
        <Section
          title={t('settings.companySectionTitle')}
          description={t('settings.companySectionDesc')}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {COMPANY_KEYS.map(({ key, labelKey }) => {
              const s = (settings.all ?? []).find((x) => x.key === key)
              const val = drafts[key] ?? s?.value ?? ''
              return (
                <div key={key}>
                  <Input
                    label={t(labelKey)}
                    value={val}
                    onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                  />
                </div>
              )
            })}
          </div>

          <div className="mt-4 flex justify-end">
            <Button type="button" disabled={savingCompany} onClick={() => void handleSaveCompany()}>
              {t('common.saveChanges')}
            </Button>
          </div>

          <div className="mt-5 pt-4 border-t border-border space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-semibold text-text">
                  {t('settings.logoLabel')}
                </div>
                <p className="text-[11.5px] text-text-subtle">{t('settings.logoHint')}</p>
              </div>
              <label className="inline-flex items-center gap-2 h-9 px-3.5 rounded-[var(--radius-control)] border border-border bg-surface hover:bg-surface-muted cursor-pointer text-[12.5px] font-medium text-text transition-colors">
                <Upload size={14} />
                {t('settings.chooseLogo')}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (!file) return
                    const reader = new FileReader()
                    reader.onload = () => {
                      const dataUrl = String(reader.result ?? '')
                      // الشعار بيتحسّن في العملية الرئيسية قبل التخزين، والرسالة
                      // بتوري الحجم قبل/بعد عشان المستخدم يعرف إن الصورة اتصغّرت.
                      void window.api
                        .setCompanyLogo({ dataUrl })
                        .then((res) => {
                          const before = Math.round(res.bytesBefore / 1024)
                          const after = Math.round(res.bytesAfter / 1024)
                          pushToast(
                            'success',
                            res.changed
                              ? `${t('settings.logoSaved')} — ${before} ك.ب ← ${after} ك.ب`
                              : t('settings.logoSaved')
                          )
                          void qc.invalidateQueries({ queryKey: ['settings'] })
                        })
                        .catch((err) => pushToast('error', errorText(err)))
                    }
                    reader.readAsDataURL(file)
                  }}
                />
              </label>
            </div>

            <div className="p-4 rounded-[var(--radius-control)] border border-border bg-surface shadow-sm space-y-2">
              <div className="text-[11px] text-text-muted">{t('settings.previewLabel')}</div>
              <div className="flex items-start justify-between gap-4 border-b border-border pb-2.5">
                <div className="min-w-0">
                  <div className="font-bold text-[14px] text-text truncate">
                    {drafts['company_name'] ??
                      (settings.all ?? []).find((x) => x.key === 'company_name')?.value ??
                      t('settings.factoryNamePlaceholder')}
                  </div>
                  <div className="text-[11.5px] text-text-muted truncate">
                    {drafts['company_address'] ??
                      (settings.all ?? []).find((x) => x.key === 'company_address')?.value ??
                      ''}{' '}
                    |{' '}
                    {drafts['company_phone'] ??
                      (settings.all ?? []).find((x) => x.key === 'company_phone')?.value ??
                      ''}
                  </div>
                </div>
                {((settings.all ?? []).find((x) => x.key === 'company_logo_data_url')?.value ?? '') ? (
                  <img
                    src={(settings.all ?? []).find((x) => x.key === 'company_logo_data_url')!.value}
                    alt={t('settings.logoAlt')}
                    className="h-9 w-auto object-contain shrink-0"
                  />
                ) : (
                  <BrandLockup tone="black" height={26} className="shrink-0" />
                )}
              </div>
              <div className="text-[11px] text-center text-text-subtle pt-0.5">
                {drafts['print_footer_note'] ??
                  (settings.all ?? []).find((x) => x.key === 'print_footer_note')?.value ??
                  ''}
              </div>
            </div>
          </div>
        </Section>
      )}

      {tab === 'settings' && (
        <Section
          title={t('settings.documentsTitle')}
          description={t('settings.documentsDesc')}
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {DOCUMENT_KEYS.map((doc) => (
              <div key={doc} className="rounded-lg border border-border p-3">
                <div className="text-[12.5px] font-semibold mb-2">{DOCUMENT_LABELS[doc]}</div>
                <div className="flex flex-col gap-1.5">
                  {DOCUMENT_SECTIONS[doc].map((sec) => {
                    const visible = !(hiddenMap[doc] ?? []).includes(sec.key)
                    return (
                      <label
                        key={sec.key}
                        className="flex items-center gap-2 text-[12px] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={visible}
                          onChange={() => void toggleDocumentSection(doc, sec.key)}
                        />
                        <span>{sec.label}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-text-subtle mt-2">{t('settings.documentsHint')}</p>
        </Section>
      )}

      {tab === 'settings' && (
        <Section
          title={t('settings.key')}
          actions={
            exampleCount > 0 ? (
              <Button size="sm" variant="secondary" type="button" onClick={() => void handleMarkReviewed()}>
                <CheckCheck size={14} />
                <span>{t('settings.approveExamples', { count: exampleCount })}</span>
              </Button>
            ) : undefined
          }
        >
          <div className="flex flex-wrap gap-3 mb-4">
            <div className="w-64">
              <Input
                label={t('settings.searchLabel')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('settings.searchPlaceholder')}
              />
            </div>
            <div className="w-52">
              <Select label={t('settings.categoryLabel')} value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="all">{t('settings.catAll')}</option>
                <option value="security">{t('settings.catSecurity')}</option>
                <option value="accounting">{t('settings.catAccounting')}</option>
                <option value="production">{t('settings.catProduction')}</option>
                <option value="hr">{t('settings.catHr')}</option>
                <option value="expenses">{t('settings.catExpenses')}</option>
              </Select>
            </div>
          </div>
          {settings.isLoading ? (
            <PageSkeleton rows={5} />
          ) : settings.isError ? (
            <ErrorState onRetry={() => void settings.refetch()} />
          ) : filteredSettings.length === 0 ? (
            <EmptyState title={t('common.noData')} />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-surface-subtle text-text-muted text-xs font-semibold border-b border-border">
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('settings.key')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('settings.value')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('settings.unit')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]">{t('settings.range')}</th>
                    <th className="py-[var(--cell-py)] px-[var(--cell-px)]" />
                  </tr>
                </thead>
                <tbody className="tabular-nums divide-y divide-border">
                  {filteredSettings.map((s) => {
                    const err = draftErrors[s.key]
                    return (
                      <tr key={s.key} className="hover:bg-primary-fixed/25 transition-colors">
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)] font-mono text-xs font-semibold text-text">
                          <div className="flex items-center gap-2">
                            <FileText size={13} className="text-text-subtle" />
                            <span>{s.key}</span>
                            {s.isExample && (
                              <StatusBadge tone="warning">{t('settings.exampleTag')}</StatusBadge>
                            )}
                          </div>
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <div className="flex flex-col gap-1">
                            {s.key === 'payroll_absence_basis' ? (
                              <Select
                                value={drafts[s.key] ?? s.value}
                                onChange={(e) =>
                                  setDrafts((d) => ({ ...d, [s.key]: e.target.value }))
                                }
                              >
                                <option value="26">26 {t('settings.basis26')}</option>
                                <option value="30">30 {t('settings.basis30')}</option>
                                <option value="month">{t('settings.basisMonth')}</option>
                                <option value="work">{t('settings.basisWork')}</option>
                              </Select>
                            ) : (
                            <input
                              type="text"
                              value={drafts[s.key] ?? s.value}
                              onChange={(e) =>
                                setDrafts((d) => ({ ...d, [s.key]: e.target.value }))
                              }
                              aria-invalid={err ? true : undefined}
                              className={`h-[var(--control-h)] w-48 px-3 rounded-lg bg-surface border text-sm text-text outline-none focus:ring-2 ${
                                err
                                  ? 'border-danger focus:border-danger focus:ring-danger/20'
                                  : 'border-border-strong focus:border-primary focus:ring-primary/20'
                              }`}
                            />
                            )}
                            {err && <span className="text-xs text-danger">{err}</span>}
                          </div>
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)] text-text-muted text-sm">
                          {s.unit || '—'}
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)] text-text-subtle text-sm">
                          {s.min !== null || s.max !== null
                            ? `${s.min ?? '—'} .. ${s.max ?? '—'}`
                            : '—'}
                        </td>
                        <td className="py-[var(--cell-py)] px-[var(--cell-px)]">
                          <Button
                            size="sm"
                            type="button"
                            onClick={() => void handleSaveSetting(s)}
                          >
                            {t('common.save')}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {tab === 'backup_health' && (
        <SystemHealthBackupTab
          backupFolderSetting={backupFolderSetting}
          backupsData={backupsQuery.data ?? []}
          backupsLoading={backupsQuery.isLoading}
          backupsError={backupsQuery.isError}
          onRefetchBackups={() => void backupsQuery.refetch()}
          backupColumns={backupColumns}
          onPickFolder={() => void handlePickFolder()}
          onBackupNow={() => void handleBackupNow()}
        />
      )}

      {tab === 'recycle' && <RecycleBinTab />}
      {tab === 'import' && <ImportExcelTab />}
      {tab === 'archive' && <ArchiveTab />}
      {tab === 'approvals' && <ApprovalLimitsTab />}
      {tab === 'audit' && <SystemAuditTab />}

      <ConfirmDialog
        open={restoreId !== null}
        onOpenChange={(open) => !open && setRestoreId(null)}
        title={t('settings.confirmRestoreTitle')}
        message={t('settings.confirmRestoreMsg')}
        danger
        onConfirm={() => {
          if (restoreId !== null) void handleRestore(restoreId)
        }}
      />
    </div>
  )
}
