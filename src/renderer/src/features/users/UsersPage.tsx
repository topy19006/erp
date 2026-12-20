/** أسماء وحدات الصلاحيات بالعربي بدل المفتاح الخام. */
const MODULE_LABELS: Record<string, string> = {
  accounting: 'الحسابات',
  expenses: 'المصروفات',
  inventory: 'المخزن',
  production: 'الإنتاج',
  customers: 'العملاء',
  reports: 'التقارير',
  system: 'النظام',
  users: 'المستخدمون',
  settings: 'الإعدادات',
  hr: 'الموارد البشرية',
  silkscreen: 'السلك سكرين',
  dtf: 'طباعة DTF',
  lc: 'القص والنقش',
  sewing: 'الخياطة',
  work_centers: 'مراكز العمل',
  costing: 'التكاليف',
  pricing: 'التسعير'
}

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { ColumnDef } from '@tanstack/react-table'
import { KeyRound, Pencil, Unlock, UserPlus } from 'lucide-react'
import { ROLES, type UserRole } from '@shared/constants'
import type { UserDto } from '@shared/contracts'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { DataTable } from '@renderer/components/ui/DataTable'
import { Section } from '@renderer/components/ui/Layout'
import { ConfirmDialog, Modal } from '@renderer/components/ui/Modal'
import { StatusBadge } from '@renderer/components/ui/Feedback'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { useToastStore } from '@renderer/components/ui/Toast'
import { ExportDatasetMenu } from '@renderer/features/_shared/ExportDatasetMenu'

export function UsersPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null)
  const [editTarget, setEditTarget] = useState<UserDto | null>(null)
  const [editFullName, setEditFullName] = useState('')
  const [editRole, setEditRole] = useState<UserRole>('operator')
  const [resetTarget, setResetTarget] = useState<UserDto | null>(null)
  const [resetPwd, setResetPwd] = useState('')

  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<UserRole>('operator')
  const [password, setPassword] = useState('')

  const { data = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['users'],
    queryFn: () => window.api.listUsers()
  })

  const rolesQ = useQuery({
    queryKey: ['roles-list'],
    queryFn: () => window.api.listRoles()
  })

  const [permRole, setPermRole] = useState<UserRole>('accountant')
  const permsQ = useQuery({
    queryKey: ['role-permissions', permRole],
    queryFn: () => window.api.listRolePermissions(permRole)
  })
  const loginHistQ = useQuery({
    queryKey: ['login-history'],
    queryFn: () => window.api.getLoginHistory(30)
  })

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    try {
      await window.api.createUser({ username, fullName, role, password })
      pushToast('success', t('users.createdOk'))
      setCreateOpen(false)
      setUsername('')
      setFullName('')
      setPassword('')
      await qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleDelete(id: number) {
    try {
      await window.api.softDeleteUser(id)
      pushToast('success', t('users.deletedOk'))
      await qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleUpdateUser(e: React.FormEvent) {
    e.preventDefault()
    if (!editTarget) return
    try {
      await window.api.updateUser({ id: editTarget.id, fullName: editFullName, role: editRole })
      pushToast('success', t('users.updatedOk'))
      setEditTarget(null)
      await qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault()
    if (!resetTarget) return
    try {
      await window.api.resetUserPassword(resetTarget.id, resetPwd)
      pushToast('success', t('users.passwordResetOk'))
      setResetTarget(null)
      setResetPwd('')
      await qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  async function handleUnlock(id: number) {
    try {
      await window.api.unlockUserAccount(id)
      pushToast('success', t('users.unlockedOk'))
      await qc.invalidateQueries({ queryKey: ['users'] })
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Error')
    }
  }

  const columns = useMemo<ColumnDef<UserDto, unknown>[]>(
    () => [
      {
        accessorKey: 'username',
        header: () => t('users.username'),
        cell: (ctx) => (
          <span className="font-mono text-xs font-semibold text-text">
            {ctx.getValue() as string}
          </span>
        )
      },
      { accessorKey: 'fullName', header: () => t('users.fullName') },
      {
        accessorKey: 'role',
        header: () => t('users.role'),
        cell: (ctx) => t(`roles.${ctx.getValue() as UserRole}`)
      },
      {
        id: 'status',
        header: () => t('users.status'),
        cell: ({ row }) =>
          row.original.isLocked ? (
            <StatusBadge tone="danger">{t('users.locked')}</StatusBadge>
          ) : row.original.mustChangePassword ? (
            <StatusBadge tone="warning">{t('users.mustChange')}</StatusBadge>
          ) : (
            <StatusBadge tone="success">{t('users.active')}</StatusBadge>
          )
      },
      {
        id: 'actions',
        header: () => t('users.actions'),
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => {
                setEditTarget(row.original)
                setEditFullName(row.original.fullName)
                setEditRole(row.original.role)
              }}
              title={t('users.editTitle')}
            >
              <Pencil size={13} />
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => {
                setResetTarget(row.original)
                setResetPwd('')
              }}
              title={t('users.resetTitle')}
            >
              <KeyRound size={13} />
            </Button>
            {row.original.isLocked && (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => void handleUnlock(row.original.id)}
                title={t('users.unlockTitle')}
              >
                <Unlock size={13} />
              </Button>
            )}
            <Button
              variant="danger"
              size="sm"
              type="button"
              onClick={() => setDeleteTarget(row.original.id)}
            >
              {t('common.delete')}
            </Button>
          </div>
        )
      }
    ],
    [t]
  )

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('users.title')}
        subtitle={t('users.subtitle')}
        actions={
          <Button size="sm" type="button" onClick={() => setCreateOpen(true)}>
            <UserPlus size={14} />
      <div className="flex justify-end px-1 pt-2">
        <ExportDatasetMenu title={t('users.title')} />
      </div>
            <span>{t('users.addUser')}</span>
          </Button>
        }
      />

      <DataTable
        data={data}
        columns={columns}
        loading={isLoading}
        error={isError ? t('common.loadError') : null}
        onRetry={() => void refetch()}
      />

      <Modal open={createOpen} onOpenChange={setCreateOpen} title={t('users.addUser')}>
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <Input
            label={t('users.username')}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
          <Input
            label={t('users.fullName')}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
          <Select
            label={t('users.role')}
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`roles.${r}`)}
              </option>
            ))}
          </Select>
          <Input
            label={t('users.password')}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t('users.confirmDeleteTitle')}
        message={t('users.confirmDeleteMsg')}
        danger
        onConfirm={() => {
          if (deleteTarget !== null) void handleDelete(deleteTarget)
        }}
      />

      <Modal open={editTarget !== null} onOpenChange={(o) => !o && setEditTarget(null)} title={t('users.editModalTitle')}>
        <form onSubmit={handleUpdateUser} className="flex flex-col gap-4">
          <Input label={t('users.fullName')} value={editFullName} onChange={(e) => setEditFullName(e.target.value)} required />
          <Select label={t('users.role')} value={editRole} onChange={(e) => setEditRole(e.target.value as UserRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`roles.${r}`)}
              </option>
            ))}
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setEditTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={resetTarget !== null} onOpenChange={(o) => !o && setResetTarget(null)} title={t('users.resetTitle')}>
        <form onSubmit={handleResetPassword} className="flex flex-col gap-4">
          <Input
            label={t('users.newPassword')}
            type="password"
            value={resetPwd}
            onChange={(e) => setResetPwd(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setResetTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit">{t('common.save')}</Button>
          </div>
        </form>
      </Modal>

      <Section title={t('users.permissionsMatrix')}>
        <div className="mb-3 w-52">
          <Select label={t('users.selectRole')} value={permRole} onChange={(e) => setPermRole(e.target.value as UserRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`roles.${r}`)}
              </option>
            ))}
          </Select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('users.colSection')}</th>
                <th className="p-2">{t('users.permView')}</th>
                <th className="p-2">{t('users.permCreate')}</th>
                <th className="p-2">{t('users.editTitle')}</th>
                <th className="p-2">{t('users.permDelete')}</th>
                <th className="p-2">{t('users.permApprove')}</th>
                <th className="p-2">{t('users.permExport')}</th>
              </tr>
            </thead>
            <tbody>
              {(permsQ.data ?? []).map((p) => {
                const toggle = (field: 'canView' | 'canCreate' | 'canEdit' | 'canDelete' | 'canApprove' | 'canExport') => {
                  void window.api
                    .saveRolePermission({
                      roleName: p.roleName,
                      moduleKey: p.moduleKey,
                      canView: p.canView,
                      canCreate: p.canCreate,
                      canEdit: p.canEdit,
                      canDelete: p.canDelete,
                      canApprove: p.canApprove,
                      canExport: p.canExport,
                      [field]: !p[field]
                    })
                    .then(() => {
                      pushToast('success', t('users.permissionSaved'))
                      void qc.invalidateQueries({ queryKey: ['role-permissions', permRole] })
                    })
                    .catch((err) => pushToast('error', err instanceof Error ? err.message : String(err)))
                }
                return (
                  <tr key={p.id} className="border-b">
                    <td className="p-2 font-semibold">{MODULE_LABELS[p.moduleKey] ?? p.moduleKey}</td>
                    {(['canView', 'canCreate', 'canEdit', 'canDelete', 'canApprove', 'canExport'] as const).map((f) => (
                      <td key={f} className="p-2">
                        <input type="checkbox" checked={p[f]} onChange={() => toggle(f)} />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t('users.rolesSummary')}>
        <table className="w-full text-xs text-right border-collapse">
          <thead>
            <tr className="border-b text-text-muted">
              <th className="p-2">{t('users.colRole')}</th>
              <th className="p-2">{t('users.colArabicName')}</th>
              <th className="p-2">{t('users.canViewCostCol')}</th>
            </tr>
          </thead>
          <tbody>
            {(rolesQ.data ?? []).map((r) => (
              <tr key={r.name} className="border-b">
                <td className="p-2 font-mono">{r.name}</td>
                <td className="p-2 font-semibold">{r.labelAr}</td>
                <td className="p-2">
                  <StatusBadge tone={r.canViewCost ? 'success' : 'neutral'}>
                    {r.canViewCost ? t('users.allowed') : t('users.blocked')}
                  </StatusBadge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title={t('users.loginHistoryTitle')}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('users.colDate')}</th>
                <th className="p-2">{t('users.colUser')}</th>
                <th className="p-2">{t('users.colEvent')}</th>
              </tr>
            </thead>
            <tbody>
              {(loginHistQ.data ?? []).map((l) => (
                <tr key={l.id} className="border-b">
                  <td className="p-2 tabular-nums">{l.createdAt.slice(0, 19).replace('T', ' ')}</td>
                  <td className="p-2 font-mono">{l.username}</td>
                  <td className="p-2 font-mono text-text">{l.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}
