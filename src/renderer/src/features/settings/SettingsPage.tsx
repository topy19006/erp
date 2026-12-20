import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { Archive, Building2, Database, Settings as SettingsIcon, ShieldAlert, Trash2, Upload, FileCheck2 } from 'lucide-react'
import type { BackupLogDto } from '@shared/contracts'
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
import { Input } from '@renderer/components/ui/FormControls'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { ConfirmDialog } from '@renderer/components/ui/Modal'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Section } from '@renderer/components/ui/Layout'
import { Tabs } from '@renderer/components/ui/Tabs'
import { ApprovalLimitsTab } from './ApprovalLimitsTab'
import { PayrollStatutoryTab } from './PayrollStatutoryTab'
import { useToastStore } from '@renderer/components/ui/Toast'
import { SystemAuditTab } from './SystemAuditTab'
import { SystemHealthBackupTab } from './SystemHealthBackupTab'
import { RecycleBinTab } from './RecycleBinTab'
import { ImportExcelTab } from './ImportExcelTab'
import { ArchiveTab } from './ArchiveTab'
import { SettingsCatalogPanel } from './SettingsCatalogPanel'
import { SETTINGS_OWNED_ELSEWHERE } from './settingsCatalog'

/** أنواع النسخ الاحتياطي في قاعدة البيانات → عربي مفهوم على الشاشة. */
const BACKUP_TRIGGER_LABELS: Record<string, string> = {
  manual: 'يدوية',
  daily: 'يومية',
  shutdown: 'عند الإغلاق',
  pre_migration: 'قبل ترقية',
  pre_restore: 'قبل استعادة',
  scheduled: 'تلقائية مجدولة'
}

type SysTab =
  | 'company'
  | 'settings'
  | 'backup_health'
  | 'recycle'
  | 'import'
  | 'archive'
  | 'audit'
  | 'approvals'
  | 'statutory'

const COMPANY_KEYS = [
  { key: 'company_name', labelKey: 'settings.companyName' },
  { key: 'company_address', labelKey: 'settings.companyAddress' },
  { key: 'company_phone', labelKey: 'settings.companyPhone' },
  { key: 'company_tax_id', labelKey: 'settings.companyTaxId' },
  { key: 'company_commercial_reg', labelKey: 'settings.companyCommercialReg' },
  { key: 'print_footer_note', labelKey: 'settings.footerNote' }
] as const

export function SettingsPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [tab, setTab] = useState<SysTab>('company')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [restoreId, setRestoreId] = useState<number | null>(null)

  const settings = useSettings()
  const errorText = useErrorText()

  const backupsQuery = useQuery({
    queryKey: ['backups'],
    queryFn: () => window.api.listBackups()
  })

  const backupFolderSetting =
    settings.all?.find((s) => s.key === 'backup_folder')?.value ?? ''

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
          <span dir="ltr" className="text-text-muted tabular-nums">
            {formatDateTime(c.getValue() as string)}
          </span>
        )
      },
      {
        accessorKey: 'triggerType',
        header: () => t('settings.trigger'),
        cell: (c) => BACKUP_TRIGGER_LABELS[String(c.getValue())] ?? String(c.getValue())
      },
      {
        accessorKey: 'sizeBytes',
        header: () => t('settings.size'),
        meta: { align: 'numeric' },
        cell: (c) => (
          <span dir="ltr" className="tabular-nums">
            {`${Math.round((c.getValue() as number) / 1024).toLocaleString('en-US')} ك.ب`}
          </span>
        )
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

  const [savingCompany, setSavingCompany] = useState(false)

  // العدد اللي على التاب لازم يساوي اللي في لوحة الحالة بالظبط، فبنستثني
  // المفاتيح اللي بتتظبط من تابات تانية (هوية المنشأة، النسخ، المستندات).
  const exampleCount = (settings.all ?? []).filter(
    (s) => s.isExample && !SETTINGS_OWNED_ELSEWHERE.has(s.key)
  ).length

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
          },
          {
            value: 'statutory',
            label: t('settings.tabStatutory'),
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

      {tab === 'settings' && <SettingsCatalogPanel settings={settings.all ?? []} />}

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
      {tab === 'statutory' && <PayrollStatutoryTab />}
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
