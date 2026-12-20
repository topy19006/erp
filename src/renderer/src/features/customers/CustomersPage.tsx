import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Archive, Eye, GitMerge, Pencil, Plus } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { paymentTermsLabel } from '@shared/partyText'
import { Button } from '@renderer/components/ui/Button'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { ExcelExportButton } from '@renderer/components/shared/ExcelExportButton'
import { Tabs } from '@renderer/components/ui/Tabs'
import { StatusDot } from '@renderer/components/ui/System'
import { useToastStore } from '@renderer/components/ui/Toast'
import { createArabicFuse, fuzzySearch } from '@renderer/lib/fuzzy'
import { Customer360View } from './Customer360View'
import { CustomerReportsTab } from './CustomerReportsTab'

export function CustomersPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const pushToast = useToastStore((s) => s.push)
  const [tab, setTab] = useState<'list' | 'specs' | 'merge' | 'reports'>('list')
  const [view360Id, setView360Id] = useState<number | null>(null)
  const [searchQ, setSearchQ] = useState('')
  const [roleFilter, setRoleFilter] = useState<'all' | 'customer' | 'supplier' | 'both'>('all')
  const remindersQ = useQuery({
    queryKey: ['cus-reminders'],
    queryFn: () => window.api.getCustomerReminders()
  })

  const partiesQ = useQuery({
    queryKey: ['party-master'],
    queryFn: () => window.api.listPartyMaster()
  })

  const [name, setName] = useState('')
  const [partyRole, setPartyRole] = useState<'customer' | 'supplier' | 'both'>('customer')
  const [partyType, setPartyType] = useState<'individual' | 'company' | 'factory_cmt' | 'internal_dept'>('company')
  const [phone, setPhone] = useState('')
  const [taxRegNo, setTaxRegNo] = useState('')
  const [creditLimit, setCreditLimit] = useState('10000')
  const [openingBalance, setOpeningBalance] = useState('0')
  const [openingType, setOpeningType] = useState<'debit' | 'credit'>('debit')
  const [email, setEmail] = useState('')
  const [addressLine, setAddressLine] = useState('')
  const [addressCity, setAddressCity] = useState('')
  const [addressGovernorate, setAddressGovernorate] = useState('')
  const [paymentTermsDays, setPaymentTermsDays] = useState('0')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [dupWarnings, setDupWarnings] = useState<Array<{ code: string; name: string; reason: string }>>([])

  const [selectedPartyId, setSelectedPartyId] = useState<number>(0)
  const [specDept, setSpecDept] = useState<'sewing' | 'silkscreen' | 'dtf_lc' | 'general'>('sewing')
  const [specKey, setSpecKey] = useState('size_chart')
  const [specValue, setSpecValue] = useState('')

  const [mergeSrc, setMergeSrc] = useState<number>(0)
  const [mergeTgt, setMergeTgt] = useState<number>(0)
  const [mergeConfirm, setMergeConfirm] = useState(false)

  const specsQ = useQuery({
    queryKey: ['party-specs', selectedPartyId],
    queryFn: () => window.api.listPartySpecs(selectedPartyId),
    enabled: selectedPartyId > 0
  })

  const saveMut = useMutation({
    mutationFn: () =>
      window.api.savePartyMaster({
        id: editingId ?? undefined,
        partyRole,
        partyType,
        name: name.trim(),
        phone,
        taxRegNo,
        email: email.trim(),
        addressLine: addressLine.trim(),
        addressCity: addressCity.trim(),
        addressGovernorate: addressGovernorate.trim(),
        paymentTermsDays: Math.max(0, Math.trunc(Number(paymentTermsDays) || 0)),
        creditLimitEgp: Number(creditLimit) || 0,
        openingBalanceEgp: Number(openingBalance) || 0,
        openingBalanceType: openingType
      }),
    onSuccess: () => {
      pushToast('success', editingId ? t('parties.updatedOk') : t('parties.savedOk'))
      setName('')
      setPhone('')
      setTaxRegNo('')
      setEmail('')
      setAddressLine('')
      setAddressCity('')
      setAddressGovernorate('')
      setPaymentTermsDays('0')
      setEditingId(null)
      setDupWarnings([])
      void qc.invalidateQueries({ queryKey: ['party-master'] })
      void qc.invalidateQueries({ queryKey: ['parties'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const archiveMut = useMutation({
    mutationFn: (partyId: number) => window.api.archiveParty(partyId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['party-master'] })
  })

  const mergeMut = useMutation({
    mutationFn: () =>
      window.api.mergeParties({
        sourcePartyId: mergeSrc,
        targetPartyId: mergeTgt,
        confirmDifferentRoleOrStatus: mergeConfirm
      }),
    onSuccess: () => {
      pushToast('success', t('parties.mergedOk'))
      void qc.invalidateQueries({ queryKey: ['party-master'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const parties = useMemo(() => partiesQ.data ?? [], [partiesQ.data])
  // فهرس بحث واحد بيتبني لما القائمة تتغير بس، والبحث نفسه تسامح مع الأخطاء
  // الإملائية وأشكال الحروف العربية (أ/ا، ى/ي، ة/ه، التشكيل، الأرقام العربية).
  const partyFuse = useMemo(
    () =>
      createArabicFuse(parties, {
        keys: ['name', 'code', 'phone', 'taxRegNo', 'tradeName']
      }),
    [parties]
  )
  const list = useMemo(() => {
    const roleFiltered = parties.filter((p) => roleFilter === 'all' || p.partyRole === roleFilter)
    if (!searchQ.trim()) return roleFiltered
    const matched = new Set(fuzzySearch(partyFuse, searchQ, parties.length).map((p) => p.id))
    return roleFiltered.filter((p) => matched.has(p.id))
  }, [parties, partyFuse, roleFilter, searchQ])

  if (view360Id !== null) {
    return <Customer360View partyId={view360Id} onBack={() => setView360Id(null)} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('parties.pageTitle')}
        subtitle={t('parties.pageSubtitle')}
        actions={<ExcelExportButton kind="customers" />}
      />

      {(remindersQ.data?.totalAlerts ?? 0) > 0 && (
        <div className="sys-notice sys-notice-warn">
          <strong>{t('parties.alertsTitle', { count: remindersQ.data!.totalAlerts })}</strong>
          <span>{t('parties.followUps')} {remindersQ.data!.followUps.length}</span>
          <span>{t('parties.overCredit')} {remindersQ.data!.overCredit.length}</span>
          <span>{t('parties.overdueInvoices')} {remindersQ.data!.overdueInvoices.length}</span>
          <span>{t('parties.oldCustody')} {remindersQ.data!.oldCustody.length}</span>
        </div>
      )}

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as typeof tab)}
        items={[
          { value: 'list', label: t('parties.tabList') },
          { value: 'specs', label: t('parties.tabSpecs') },
          { value: 'merge', label: t('parties.tabMerge') },
          { value: 'reports', label: t('parties.tabReports') }
        ]}
      />

      {tab === 'list' && (
        <div className="space-y-4">
          <Section title={t('parties.newPartyTitle')}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Input
                label={t('parties.name')}
                value={name}
                onChange={async (e) => {
                  const val = e.target.value
                  setName(val)
                  if (val.trim().length >= 2) {
                    const dups = await window.api.findDuplicateParties({ name: val, phone, taxRegNo })
                    setDupWarnings(dups)
                  } else {
                    setDupWarnings([])
                  }
                }}
              />
              <Select label={t('parties.role')} value={partyRole} onChange={(e) => setPartyRole(e.target.value as typeof partyRole)}>
                <option value="customer">{t('parties.roleCustomer')}</option>
                <option value="supplier">{t('parties.roleSupplier')}</option>
                <option value="both">{t('parties.roleBoth')}</option>
              </Select>
              <Select label={t('parties.type')} value={partyType} onChange={(e) => setPartyType(e.target.value as typeof partyType)}>
                <option value="company">{t('parties.typeCompany')}</option>
                <option value="individual">{t('parties.typeIndividual')}</option>
                <option value="factory_cmt">{t('parties.typeFactory')}</option>
                <option value="internal_dept">{t('parties.typeInternal')}</option>
              </Select>
              <Input label={t('parties.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} />
              <Input label={t('parties.taxRegNo')} value={taxRegNo} onChange={(e) => setTaxRegNo(e.target.value)} />
              <Input label={t('parties.creditLimit')} value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
              <Input label={t('parties.openingBalance')} value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} />
              <Select label={t('parties.openingType')} value={openingType} onChange={(e) => setOpeningType(e.target.value as 'debit' | 'credit')}>
                <option value="debit">{t('parties.debit')}</option>
                <option value="credit">{t('parties.credit')}</option>
              </Select>
              <Input
                label={t('parties.email')}
                type="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Input
                label={t('parties.paymentTermsDays')}
                type="number"
                min={0}
                value={paymentTermsDays}
                onChange={(e) => setPaymentTermsDays(e.target.value)}
              />
              <Input
                label={t('parties.addressLine')}
                value={addressLine}
                onChange={(e) => setAddressLine(e.target.value)}
              />
              <Input
                label={t('parties.addressCity')}
                value={addressCity}
                onChange={(e) => setAddressCity(e.target.value)}
              />
              <Input
                label={t('parties.addressGovernorate')}
                value={addressGovernorate}
                onChange={(e) => setAddressGovernorate(e.target.value)}
              />
            </div>

            {dupWarnings.length > 0 && (
              <div className="mt-3 sys-notice sys-notice-warn">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                {t('parties.dupWarning')} {dupWarnings.map((d) => `${d.code} (${d.name})`).join(', ')}
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => saveMut.mutate()} disabled={!name.trim() || saveMut.isPending}>
                <Plus className="w-4 h-4 ml-1" />
                {editingId ? t('parties.saveEdit') : t('parties.saveParty')}
              </Button>
              {editingId !== null && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditingId(null)
                    setName('')
                    setPhone('')
                    setTaxRegNo('')
                    setEmail('')
                    setAddressLine('')
                    setAddressCity('')
                    setAddressGovernorate('')
                    setPaymentTermsDays('0')
                    setCreditLimit('10000')
                    setOpeningBalance('0')
                    setOpeningType('debit')
                    setDupWarnings([])
                  }}
                >
                  {t('common.cancel')}
                </Button>
              )}
            </div>
          </Section>

          <Section title={t('parties.listTitle')}>
            <div className="mb-3 flex flex-wrap gap-3">
              <Input
                label={t('parties.searchPlaceholder')}
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
              />
              <Select label={t('parties.filterRole')} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}>
                <option value="all">{t('parties.all')}</option>
                <option value="customer">{t('parties.customers')}</option>
                <option value="supplier">{t('parties.suppliers')}</option>
                <option value="both">{t('parties.roleBoth')}</option>
              </Select>
            </div>
            <div className="sys-table-wrap">
              <table className="w-full text-sm text-right border-collapse">
                <thead>
                  <tr className="sys-thead">
                    <th className="p-2">{t('parties.colCode')}</th>
                    <th className="p-2">{t('parties.name')}</th>
                    <th className="p-2">{t('parties.role')}</th>
                    <th className="p-2">{t('parties.phone')}</th>
                    <th className="p-2">{t('parties.email')}</th>
                    <th className="p-2">{t('parties.addressLine')}</th>
                    <th className="p-2">{t('parties.paymentTermsDays')}</th>
                    <th className="p-2">{t('parties.colCreditLimit')}</th>
                    <th className="p-2">{t('parties.colBalance')}</th>
                    <th className="p-2">{t('common.status')}</th>
                    <th className="p-2">{t('parties.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.length === 0 && (
                    <tr>
                      <td colSpan={11} className="px-3 py-10 text-center text-[13px] text-text-muted">
                        {t('common.noData')}
                      </td>
                    </tr>
                  )}
                  {list.map((r) => (
                    <tr key={String(r.id)} className="border-b border-slate-100">
                      <td className="p-2 font-mono font-bold">{String(r.code)}</td>
                      <td className="p-2">{String(r.name)}</td>
                      <td className="p-2">
                        {r.partyRole === 'supplier'
                          ? t('parties.roleSupplier')
                          : r.partyRole === 'both'
                            ? t('parties.roleBoth')
                            : t('parties.roleCustomer')}
                      </td>
                      <td className="p-2">{String(r.phone || '—')}</td>
                      <td className="p-2" dir="ltr">{String(r.email || '—')}</td>
                      <td className="p-2">
                        {String(
                          [r.addressLine, r.addressCity, r.addressGovernorate]
                            .map((part) => String(part ?? '').trim())
                            .filter(Boolean)
                            .join(' — ') || '—'
                        )}
                      </td>
                      <td className="p-2">
                        {paymentTermsLabel(Number(r.paymentTermsDays ?? 0))}
                      </td>
                      <td className="p-2">
                        {r.creditLimitInt === null ? '—' : `${fromMoneyInt(Number(r.creditLimitInt)).toFixed(2)} ${t('common.currencyEgp')}`}
                      </td>
                      <td className="p-2">
                        {r.balanceInt === null ? '—' : `${fromMoneyInt(Number(r.balanceInt)).toFixed(2)} ${t('common.currencyEgp')}`}
                      </td>
                      <td className="p-2">
                        <StatusDot
                          tone={
                            r.status === 'blocked'
                              ? 'danger'
                              : r.status === 'active'
                                ? 'success'
                                : 'warning'
                          }
                        >
                          {r.status === 'blocked'
                            ? t('common.statusBlocked')
                            : r.status === 'active'
                              ? t('common.statusActive')
                              : t('common.statusInactive')}
                        </StatusDot>
                      </td>
                      <td className="p-2 flex gap-1">
                        <Button size="sm" variant="secondary" onClick={() => setView360Id(Number(r.id))} title={t('parties.profile360')}>
                          <Eye className="w-3.5 h-3.5 ml-1" /> 360
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title={t('parties.editParty')}
                          onClick={() => {
                            setEditingId(Number(r.id))
                            setName(String(r.name ?? ''))
                            setPartyRole((r.partyRole as typeof partyRole) ?? 'customer')
                            setPartyType((r.partyType as typeof partyType) ?? 'company')
                            setPhone(String(r.phone ?? ''))
                            setTaxRegNo(String(r.taxRegNo ?? ''))
                            setEmail(String(r.email ?? ''))
                            setAddressLine(String(r.addressLine ?? ''))
                            setAddressCity(String(r.addressCity ?? ''))
                            setAddressGovernorate(String(r.addressGovernorate ?? ''))
                            setPaymentTermsDays(String(r.paymentTermsDays ?? 0))
                            setCreditLimit(
                              r.creditLimitInt === null || r.creditLimitInt === undefined
                                ? '0'
                                : String(fromMoneyInt(Number(r.creditLimitInt)).toFixed(2))
                            )
                            setOpeningBalance('0')
                            setOpeningType('debit')
                            setDupWarnings([])
                          }}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => archiveMut.mutate(Number(r.id))} title={t('parties.archive')}>
                          <Archive className="w-4 h-4 text-text-muted" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        </div>
      )}

      {tab === 'specs' && (
        <Section title={t('parties.specsTitle')}>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            <Select label={t('parties.party')} value={selectedPartyId} onChange={(e) => setSelectedPartyId(Number(e.target.value))}>
              <option value={0}>{t('parties.selectParty')}</option>
              {(partiesQ.data ?? []).map((p) => (
                <option key={String(p.id)} value={Number(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <Select label={t('parties.department')} value={specDept} onChange={(e) => setSpecDept(e.target.value as typeof specDept)}>
              <option value="sewing">{t('parties.deptSewing')}</option>
              <option value="silkscreen">{t('parties.deptSilk')}</option>
              <option value="dtf_lc">{t('parties.deptDtfLc')}</option>
              <option value="general">{t('parties.deptGeneral')}</option>
            </Select>
            <Input label={t('parties.specKey')} value={specKey} onChange={(e) => setSpecKey(e.target.value)} />
            <Input label={t('parties.specValue')} value={specValue} onChange={(e) => setSpecValue(e.target.value)} />
          </div>
          <Button
            disabled={!selectedPartyId}
            onClick={async () => {
              await window.api.savePartySpec({
                partyId: selectedPartyId,
                department: specDept,
                specKey,
                specValue
              })
              setSpecValue('')
              void qc.invalidateQueries({ queryKey: ['party-specs', selectedPartyId] })
            }}
          >
            {t('parties.saveSpec')}
          </Button>
          <div className="mt-4 space-y-1 text-sm">
            {(specsQ.data ?? []).map((s) => (
              <div key={s.id} className="p-2 bg-surface-subtle rounded border flex justify-between">
                <span><strong>[{t(`departments.${s.department}`)}]</strong> {s.specKey}</span>
                <span>{s.specValue}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {tab === 'merge' && (
        <Section title={t('parties.mergeTitle')}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <Select label={t('parties.mergeSource')} value={mergeSrc} onChange={(e) => setMergeSrc(Number(e.target.value))}>
              <option value={0}>{t('common.selectPlaceholder')}</option>
              {(partiesQ.data ?? []).map((p) => (
                <option key={String(p.id)} value={Number(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <Select label={t('parties.mergeTarget')} value={mergeTgt} onChange={(e) => setMergeTgt(Number(e.target.value))}>
              <option value={0}>{t('common.selectPlaceholder')}</option>
              {(partiesQ.data ?? []).map((p) => (
                <option key={String(p.id)} value={Number(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-2 text-sm pt-6">
              <input type="checkbox" checked={mergeConfirm} onChange={(e) => setMergeConfirm(e.target.checked)} />
              {t('parties.mergeConfirmCheckbox')}
            </label>
          </div>
          <Button onClick={() => mergeMut.mutate()} disabled={!mergeSrc || !mergeTgt || !mergeConfirm}>
            <GitMerge className="w-4 h-4 ml-1" />{t('parties.executeMerge')}
          </Button>
        </Section>
      )}

      {tab === 'reports' && <CustomerReportsTab />}
    </div>
  )
}
