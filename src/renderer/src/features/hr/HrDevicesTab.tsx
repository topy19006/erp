import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Fingerprint, Plug, RefreshCw, Trash2, Upload } from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { EmptyState } from '@renderer/components/ui/Feedback'
import { Icon } from '@renderer/components/ui/Icon'
import { useToastStore } from '@renderer/components/ui/Toast'
import { localIsoDate } from '@renderer/lib/format'
import type { EmployeeDto } from '@shared/contracts'

type DeviceKind = 'lan' | 'file' | 'adms'

const CONFLICT_KEYS: Record<string, string> = {
  manual: 'hr.conflictManual',
  leave: 'hr.conflictLeave',
  no_shift: 'hr.conflictNoShift',
  payroll_locked: 'hr.conflictPayroll',
  applied: 'hr.conflictApplied'
}

export function HrDevicesTab({ month }: { month: string }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)

  const devicesQ = useQuery({ queryKey: ['hr-devices'], queryFn: () => window.api.listHrDevices() })
  const employeesQ = useQuery({ queryKey: ['hr-employees'], queryFn: () => window.api.listEmployees() })
  const deviceUsersQ = useQuery({
    queryKey: ['hr-device-users'],
    queryFn: () => window.api.listHrDeviceUsers()
  })
  const punchesQ = useQuery({
    queryKey: ['hr-punches'],
    queryFn: () => window.api.listHrPunches({ limit: 20 })
  })
  const proposalQ = useQuery({
    queryKey: ['hr-proposal', month],
    queryFn: () => window.api.proposeHrAttendance({ month })
  })
  const admsQ = useQuery({ queryKey: ['hr-adms'], queryFn: () => window.api.getHrAdmsStatus() })

  const [name, setName] = useState('')
  const [kind, setKind] = useState<DeviceKind>('lan')
  const [ip, setIp] = useState('')
  const [port, setPort] = useState('4370')
  const [password, setPassword] = useState('')
  const [serial, setSerial] = useState('')
  const [fromDate, setFromDate] = useState(`${month}-01`)
  const [toDate, setToDate] = useState(localIsoDate())
  const [admsPort, setAdmsPort] = useState('8081')

  const invalidateDevices = () => {
    void qc.invalidateQueries({ queryKey: ['hr-devices'] })
    void qc.invalidateQueries({ queryKey: ['hr-device-users'] })
    void qc.invalidateQueries({ queryKey: ['hr-punches'] })
    void qc.invalidateQueries({ queryKey: ['hr-proposal', month] })
  }

  const saveDeviceMut = useMutation({
    mutationFn: () =>
      window.api.saveHrDevice({
        name: name.trim(),
        kind,
        ip,
        port: Number(port) || 4370,
        commPassword: password,
        serialNo: serial
      }),
    onSuccess: () => {
      pushToast('success', t('common.saved'))
      setName('')
      setIp('')
      setPassword('')
      setSerial('')
      invalidateDevices()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const testMut = useMutation({
    mutationFn: (id: number) => window.api.testHrDevice(id),
    onSuccess: (res) => pushToast(res.ok ? 'success' : 'error', res.message),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const syncMut = useMutation({
    mutationFn: (id: number) => window.api.syncHrDevice({ id, fromDate, toDate }),
    onSuccess: (res) => {
      pushToast(res.ok ? 'success' : 'error', res.message)
      invalidateDevices()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const importMut = useMutation({
    mutationFn: (deviceId: number | null) => window.api.importHrAttendanceFile({ deviceId }),
    onSuccess: (res) => {
      if (res.canceled) return
      pushToast('success', res.message ?? t('common.saved'))
      invalidateDevices()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const deleteMut = useMutation({
    mutationFn: (id: number) => window.api.deleteHrDevice(id),
    onSuccess: () => {
      pushToast('success', t('hr.deviceDeleted'))
      invalidateDevices()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const mapMut = useMutation({
    mutationFn: (input: { id: number; employeeId: number | null }) =>
      window.api.mapHrDeviceUser(input),
    onSuccess: () => invalidateDevices(),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const autoMapMut = useMutation({
    mutationFn: () => window.api.autoMapHrDeviceUsers(),
    onSuccess: (res) => {
      pushToast('success', t('hr.autoMapped', { count: res.mapped }))
      invalidateDevices()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const applyMut = useMutation({
    mutationFn: (input: { employeeId: number; workDate: string; overwriteManual?: boolean }) =>
      window.api.applyHrDeviceAttendance(input),
    onSuccess: () => {
      pushToast('success', t('hr.attendanceApplied'))
      invalidateDevices()
      void qc.invalidateQueries({ queryKey: ['hr-daily'] })
      void qc.invalidateQueries({ queryKey: ['hr-monthly-summary', month] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const applyAllMut = useMutation({
    mutationFn: () => window.api.applyHrAttendanceProposal({ month }),
    onSuccess: (res) => {
      pushToast(
        'success',
        t('hr.applyAllDone', { applied: res.applied, skipped: res.skipped })
      )
      invalidateDevices()
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const admsStartMut = useMutation({
    mutationFn: () => window.api.startHrAdms(Number(admsPort) || 8081),
    onSuccess: (res) => {
      pushToast(res.ok ? 'success' : 'error', res.message)
      void qc.invalidateQueries({ queryKey: ['hr-adms'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const admsStopMut = useMutation({
    mutationFn: () => window.api.stopHrAdms(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['hr-adms'] }),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const portTestMut = useMutation({
    mutationFn: () => window.api.testHrAdmsPort(Number(admsPort) || 8081),
    onSuccess: (res) => pushToast(res.ok ? 'success' : 'error', res.message),
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const devices = devicesQ.data ?? []
  const unmatched = (deviceUsersQ.data ?? []).filter((u) => u.employeeId === null)
  const proposal = proposalQ.data ?? []
  const adms = admsQ.data

  return (
    <div className="space-y-4">
      <Section title={t('hr.devicesTitle')} description={t('hr.devicesHint')}>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mb-3">
          <Input label={t('hr.deviceName')} value={name} onChange={(e) => setName(e.target.value)} />
          <Select label={t('hr.deviceKind')} value={kind} onChange={(e) => setKind(e.target.value as DeviceKind)}>
            <option value="lan">{t('hr.deviceKinds.lan')}</option>
            <option value="file">{t('hr.deviceKinds.file')}</option>
            <option value="adms">{t('hr.deviceKinds.adms')}</option>
          </Select>
          <Input label={t('hr.deviceIp')} value={ip} onChange={(e) => setIp(e.target.value)} dir="ltr" />
          <Input label={t('hr.devicePort')} value={port} onChange={(e) => setPort(e.target.value)} dir="ltr" />
          <Input label={t('hr.devicePassword')} value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" />
          <Input label={t('hr.deviceSerial')} value={serial} onChange={(e) => setSerial(e.target.value)} dir="ltr" />
        </div>
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Button size="sm" onClick={() => saveDeviceMut.mutate()} disabled={!name.trim()}>
            <Icon icon={Fingerprint} size={14} />
            <span>{t('hr.addDevice')}</span>
          </Button>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-text-muted">{t('hr.syncRange')}</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs tabular-nums"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => importMut.mutate(null)}>
            <Icon icon={Upload} size={14} />
            <span>{t('hr.importFile')}</span>
          </Button>
        </div>

        {devices.length === 0 ? (
          <EmptyState
            icon={<Icon icon={Fingerprint} size={20} />}
            title={t('hr.devicesEmptyTitle')}
            description={t('hr.devicesEmptyHint')}
          />
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.deviceName')}</th>
                <th className="p-2">{t('hr.deviceKind')}</th>
                <th className="p-2">{t('hr.deviceIp')}</th>
                <th className="p-2">{t('hr.lastSync')}</th>
                <th className="p-2">{t('hr.unmatchedShort')}</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {devices.map((device) => (
                <tr key={device.id} className="border-b">
                  <td className="p-2 font-semibold">{device.name}</td>
                  <td className="p-2">{t(`hr.deviceKinds.${device.kind}`)}</td>
                  <td className="p-2 tabular-nums" dir="ltr">
                    {device.ip ? `${device.ip}:${device.port}` : '—'}
                  </td>
                  <td className="p-2">
                    {device.lastSyncAt ? `${device.lastSyncAt.slice(0, 16).replace('T', ' ')}` : '—'}
                    {device.lastSyncStatus ? ` · ${device.lastSyncStatus}` : ''}
                  </td>
                  <td className="p-2">{device.unmatchedUsers}</td>
                  <td className="p-2">
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => testMut.mutate(device.id)}>
                        <Icon icon={Plug} size={13} />
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => syncMut.mutate(device.id)}>
                        <Icon icon={RefreshCw} size={13} />
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => deleteMut.mutate(device.id)}>
                        <Icon icon={Trash2} size={13} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('hr.unmatchedTitle')} description={t('hr.unmatchedHint')}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-text-muted">{t('hr.unmatchedCount', { count: unmatched.length })}</span>
          <Button size="sm" variant="secondary" onClick={() => autoMapMut.mutate()} disabled={unmatched.length === 0}>
            {t('hr.autoMap')}
          </Button>
        </div>
        {unmatched.length === 0 ? (
          <p className="text-xs text-text-muted">{t('common.noData')}</p>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.deviceUserName')}</th>
                <th className="p-2">{t('hr.deviceUserId')}</th>
                <th className="p-2">{t('hr.deviceName')}</th>
                <th className="p-2">{t('hr.mapToEmployee')}</th>
              </tr>
            </thead>
            <tbody>
              {unmatched.map((user) => (
                <tr key={user.id} className="border-b">
                  <td className="p-2 font-semibold">{user.deviceUserName || '—'}</td>
                  <td className="p-2 tabular-nums" dir="ltr">
                    {user.deviceUserId}
                  </td>
                  <td className="p-2">{user.deviceName}</td>
                  <td className="p-2">
                    <select
                      className="h-8 px-2 rounded-lg bg-surface border border-border-strong text-xs"
                      value={0}
                      onChange={(e) => {
                        const employeeId = Number(e.target.value)
                        if (employeeId > 0) mapMut.mutate({ id: user.id, employeeId })
                      }}
                    >
                      <option value={0}>{t('hr.chooseEmployee')}</option>
                      {(employeesQ.data ?? []).map((emp: EmployeeDto) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.fullName}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('hr.proposalTitle')} description={t('hr.proposalHint')}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-text-muted">{month}</span>
          <Button size="sm" onClick={() => applyAllMut.mutate()} disabled={proposal.length === 0}>
            {t('hr.applyAllClean')}
          </Button>
        </div>
        {proposal.length === 0 ? (
          <p className="text-xs text-text-muted">{t('hr.proposalEmpty')}</p>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.employee')}</th>
                <th className="p-2">{t('hr.date')}</th>
                <th className="p-2">{t('hr.devicePunch')}</th>
                <th className="p-2">{t('hr.manualPunch')}</th>
                <th className="p-2">{t('hr.conflicts')}</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {proposal.slice(0, 100).map((row) => (
                <tr key={`${row.employeeId}-${row.workDate}`} className="border-b">
                  <td className="p-2 font-semibold">{row.employeeName}</td>
                  <td className="p-2 tabular-nums">{row.workDate}</td>
                  <td className="p-2 tabular-nums">
                    {row.deviceIn} - {row.deviceOut || '—'}
                  </td>
                  <td className="p-2 tabular-nums">
                    {row.manualStatus ? `${row.manualIn || '—'} - ${row.manualOut || '—'}` : '—'}
                  </td>
                  <td className="p-2">
                    {row.conflicts.length === 0
                      ? '—'
                      : row.conflicts.map((c) => t(CONFLICT_KEYS[c] ?? 'hr.conflictManual')).join(' · ')}
                  </td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={row.conflicts.some((c) => c === 'leave' || c === 'payroll_locked' || c === 'no_shift')}
                      onClick={() =>
                        applyMut.mutate({
                          employeeId: row.employeeId,
                          workDate: row.workDate,
                          overwriteManual: row.conflicts.includes('manual')
                        })
                      }
                    >
                      {t('hr.apply')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('hr.punchesTitle')} description={t('hr.punchesHint')}>
        {(punchesQ.data ?? []).length === 0 ? (
          <p className="text-xs text-text-muted">{t('common.noData')}</p>
        ) : (
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b text-text-muted">
                <th className="p-2">{t('hr.employee')}</th>
                <th className="p-2">{t('hr.deviceUserId')}</th>
                <th className="p-2">{t('hr.punchTime')}</th>
                <th className="p-2">{t('hr.punchSource')}</th>
              </tr>
            </thead>
            <tbody>
              {(punchesQ.data ?? []).map((punch) => (
                <tr key={punch.id} className="border-b">
                  <td className="p-2">{punch.employeeName ?? t('hr.notMapped')}</td>
                  <td className="p-2 tabular-nums" dir="ltr">
                    {punch.deviceUserId}
                  </td>
                  <td className="p-2 tabular-nums">{punch.punchAt.replace('T', ' ')}</td>
                  <td className="p-2">{t(`hr.punchSources.${punch.source}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('hr.admsTitle')} description={t('hr.admsHint')}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <Input label={t('hr.admsPort')} value={admsPort} onChange={(e) => setAdmsPort(e.target.value)} dir="ltr" />
          <div className="flex items-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => portTestMut.mutate()}>
              {t('hr.testPort')}
            </Button>
            <Button size="sm" onClick={() => admsStartMut.mutate()}>
              {t('hr.startReceiving')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => admsStopMut.mutate()}>
              {t('hr.stopReceiving')}
            </Button>
          </div>
          <div className="flex flex-col justify-end text-xs">
            <span className="text-text-muted">{t('hr.admsStatus')}</span>
            <strong>{adms?.running ? t('hr.admsRunning') : t('hr.admsStopped')}</strong>
          </div>
          <div className="flex flex-col justify-end text-xs">
            <span className="text-text-muted">{t('hr.admsReceived')}</span>
            <strong className="tabular-nums">{adms?.punchesReceived ?? 0}</strong>
          </div>
        </div>
        {adms?.lastError ? <p className="text-xs text-rose-600 mb-2">{adms.lastError}</p> : null}
        <p className="text-xs text-text-muted">{t('hr.admsFirewallNote')}</p>
      </Section>

      <Section title={t('hr.helpTitle')} description={t('hr.helpHint')}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-border bg-surface-subtle p-3">
            <h4 className="font-bold mb-2">{t('hr.helpLanTitle')}</h4>
            <ol className="list-decimal pr-4 space-y-1 text-text-muted">
              <li>{t('hr.helpLanStep1')}</li>
              <li>{t('hr.helpLanStep2')}</li>
              <li>{t('hr.helpLanStep3')}</li>
              <li>{t('hr.helpLanStep4')}</li>
            </ol>
          </div>
          <div className="rounded-xl border border-border bg-surface-subtle p-3">
            <h4 className="font-bold mb-2">{t('hr.helpFileTitle')}</h4>
            <ol className="list-decimal pr-4 space-y-1 text-text-muted">
              <li>{t('hr.helpFileStep1')}</li>
              <li>{t('hr.helpFileStep2')}</li>
              <li>{t('hr.helpFileStep3')}</li>
            </ol>
          </div>
          <div className="rounded-xl border border-border bg-surface-subtle p-3">
            <h4 className="font-bold mb-2">{t('hr.helpAdmsTitle')}</h4>
            <ol className="list-decimal pr-4 space-y-1 text-text-muted">
              <li>{t('hr.helpAdmsStep1')}</li>
              <li>{t('hr.helpAdmsStep2')}</li>
              <li>{t('hr.helpAdmsStep3')}</li>
            </ol>
          </div>
        </div>
        <p className="text-xs text-text-muted mt-3">{t('hr.helpSupported')}</p>
      </Section>
    </div>
  )
}
