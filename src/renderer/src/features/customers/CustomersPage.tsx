import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Archive, Eye, FileSpreadsheet, GitMerge, Plus, ShieldBan } from 'lucide-react'
import { fromMoneyInt } from '@shared/money'
import { Button } from '@renderer/components/ui/Button'
import { Badge } from '@renderer/components/ui/Feedback'
import { Input, Select } from '@renderer/components/ui/FormControls'
import { Section } from '@renderer/components/ui/Layout'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Tabs } from '@renderer/components/ui/Tabs'
import { useToastStore } from '@renderer/components/ui/Toast'
import { Customer360View } from './Customer360View'
import { CustomerReportsTab } from './CustomerReportsTab'

export function CustomersPage() {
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
        partyRole,
        partyType,
        name: name.trim(),
        phone,
        taxRegNo,
        creditLimitEgp: Number(creditLimit) || 0,
        openingBalanceEgp: Number(openingBalance) || 0,
        openingBalanceType: openingType
      }),
    onSuccess: () => {
      pushToast('success', 'تم حفظ الطرف بنجاح')
      setName('')
      setPhone('')
      setTaxRegNo('')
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
      pushToast('success', 'تم دمج الطرفين بنجاح')
      void qc.invalidateQueries({ queryKey: ['party-master'] })
    },
    onError: (err) => pushToast('error', err instanceof Error ? err.message : String(err))
  })

  const list = (partiesQ.data ?? []).filter((p) => {
    if (roleFilter !== 'all' && p.partyRole !== roleFilter) return false
    if (searchQ.trim()) {
      const s = searchQ.trim().toLowerCase()
      return (
        String(p.name).toLowerCase().includes(s) ||
        String(p.code).toLowerCase().includes(s) ||
        String(p.phone).toLowerCase().includes(s) ||
        String(p.taxRegNo).toLowerCase().includes(s)
      )
    }
    return true
  })

  if (view360Id !== null) {
    return <Customer360View partyId={view360Id} onBack={() => setView360Id(null)} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="العملاء والموردون (دليل الأطراف الموحّد)"
        subtitle="إدارة الأطراف، ملف العميل 360، الحد الائتماني، المواصفات، والتقارير"
      />

      {(remindersQ.data?.totalAlerts ?? 0) > 0 && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex flex-wrap gap-4">
          <strong>تنبيهات العملاء ({remindersQ.data!.totalAlerts}):</strong>
          <span>متابعات مستحقة: {remindersQ.data!.followUps.length}</span>
          <span>تجاوز ائتمان: {remindersQ.data!.overCredit.length}</span>
          <span>فواتير متأخرة: {remindersQ.data!.overdueInvoices.length}</span>
          <span>عهدة قديمة: {remindersQ.data!.oldCustody.length}</span>
        </div>
      )}

      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v as typeof tab)}
        items={[
          { value: 'list', label: 'دليل الأطراف والائتمان' },
          { value: 'specs', label: 'مواصفات العميل والأسعار' },
          { value: 'merge', label: 'منع التكرار والدمج' },
          { value: 'reports', label: 'تقارير العملاء' }
        ]}
      />

      {tab === 'list' && (
        <div className="space-y-4">
          <Section title="إضافة طرف جديد (CUS-NNNN / SUP-NNNN)">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Input
                label="الاسم"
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
              <Select label="الدور" value={partyRole} onChange={(e) => setPartyRole(e.target.value as typeof partyRole)}>
                <option value="customer">عميل</option>
                <option value="supplier">مورد</option>
                <option value="both">عميل ومورد</option>
              </Select>
              <Select label="النوع" value={partyType} onChange={(e) => setPartyType(e.target.value as typeof partyType)}>
                <option value="company">شركة / براند</option>
                <option value="individual">فرد</option>
                <option value="factory_cmt">مصنع تشغيل (CMT)</option>
                <option value="internal_dept">قسم داخلي</option>
              </Select>
              <Input label="الهاتف" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <Input label="الرقم الضريبي" value={taxRegNo} onChange={(e) => setTaxRegNo(e.target.value)} />
              <Input label="الحد الائتماني (ج.م)" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
              <Input label="الرصيد الافتتاحي (ج.م)" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} />
              <Select label="طبيعة الرصيد" value={openingType} onChange={(e) => setOpeningType(e.target.value as 'debit' | 'credit')}>
                <option value="debit">مدين</option>
                <option value="credit">دائن</option>
              </Select>
            </div>

            {dupWarnings.length > 0 && (
              <div className="mt-3 p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                تحذير تكرار محتمل: {dupWarnings.map((d) => `${d.code} (${d.name})`).join('، ')}
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => saveMut.mutate()} disabled={!name.trim() || saveMut.isPending}>
                <Plus className="w-4 h-4 ml-1" /> حفظ الطرف
              </Button>
              <Button variant="secondary" onClick={() => void window.api.exportPartiesToExcel()}>
                <FileSpreadsheet className="w-4 h-4 ml-1" /> تصدير Excel
              </Button>
            </div>
          </Section>

          <Section title="قائمة الأطراف">
            <div className="mb-3 flex flex-wrap gap-3">
              <Input
                label="بحث (الاسم / الكود / الهاتف / الرقم الضريبي)"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
              />
              <Select label="تصفية الدور" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}>
                <option value="all">الكل</option>
                <option value="customer">العملاء</option>
                <option value="supplier">الموردون</option>
                <option value="both">عميل ومورد</option>
              </Select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="p-2">الكود</th>
                    <th className="p-2">الاسم</th>
                    <th className="p-2">الدور</th>
                    <th className="p-2">الهاتف</th>
                    <th className="p-2">الحد الائتماني</th>
                    <th className="p-2">الرصيد</th>
                    <th className="p-2">الحالة</th>
                    <th className="p-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={String(r.id)} className="border-b border-slate-100">
                      <td className="p-2 font-mono font-bold">{String(r.code)}</td>
                      <td className="p-2">{String(r.name)}</td>
                      <td className="p-2">{String(r.partyRole)}</td>
                      <td className="p-2">{String(r.phone || '—')}</td>
                      <td className="p-2">
                        {r.creditLimitInt === null ? '—' : `${fromMoneyInt(Number(r.creditLimitInt)).toFixed(2)} ج.م`}
                      </td>
                      <td className="p-2">
                        {r.balanceInt === null ? '—' : `${fromMoneyInt(Number(r.balanceInt)).toFixed(2)} ج.م`}
                      </td>
                      <td className="p-2">
                        <Badge tone={r.status === 'blocked' ? 'danger' : r.status === 'active' ? 'success' : 'warning'}>
                          {r.status === 'blocked' && <ShieldBan className="w-3 h-3 inline ml-1" />}
                          {String(r.status)}
                        </Badge>
                      </td>
                      <td className="p-2 flex gap-1">
                        <Button size="sm" variant="secondary" onClick={() => setView360Id(Number(r.id))} title="ملف 360">
                          <Eye className="w-3.5 h-3.5 ml-1" /> 360
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => archiveMut.mutate(Number(r.id))} title="أرشفة">
                          <Archive className="w-4 h-4 text-slate-500" />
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
        <Section title="مواصفات العميل حسب القسم">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            <Select label="الطرف" value={selectedPartyId} onChange={(e) => setSelectedPartyId(Number(e.target.value))}>
              <option value={0}>— اختر طرفاً —</option>
              {(partiesQ.data ?? []).map((p) => (
                <option key={String(p.id)} value={Number(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <Select label="القسم" value={specDept} onChange={(e) => setSpecDept(e.target.value as typeof specDept)}>
              <option value="sewing">الخياطة</option>
              <option value="silkscreen">السلك سكرين</option>
              <option value="dtf_lc">DTF / القص والنقش</option>
              <option value="general">عام</option>
            </Select>
            <Input label="المواصفة" value={specKey} onChange={(e) => setSpecKey(e.target.value)} />
            <Input label="القيمة" value={specValue} onChange={(e) => setSpecValue(e.target.value)} />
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
            حفظ المواصفة
          </Button>
          <div className="mt-4 space-y-1 text-sm">
            {(specsQ.data ?? []).map((s) => (
              <div key={s.id} className="p-2 bg-slate-50 rounded border flex justify-between">
                <span><strong>[{s.department}]</strong> {s.specKey}</span>
                <span>{s.specValue}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {tab === 'merge' && (
        <Section title="دمج الأطراف المكررة وإعادة ربط المستندات">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <Select label="الطرف المكرر (سيُؤرشف)" value={mergeSrc} onChange={(e) => setMergeSrc(Number(e.target.value))}>
              <option value={0}>— اختر —</option>
              {(partiesQ.data ?? []).map((p) => (
                <option key={String(p.id)} value={Number(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <Select label="الطرف الباقي (الهدف)" value={mergeTgt} onChange={(e) => setMergeTgt(Number(e.target.value))}>
              <option value={0}>— اختر —</option>
              {(partiesQ.data ?? []).map((p) => (
                <option key={String(p.id)} value={Number(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-2 text-sm pt-6">
              <input type="checkbox" checked={mergeConfirm} onChange={(e) => setMergeConfirm(e.target.checked)} />
              تأكيد الدمج حتى لو اختلف الدور أو الحالة
            </label>
          </div>
          <Button onClick={() => mergeMut.mutate()} disabled={!mergeSrc || !mergeTgt}>
            <GitMerge className="w-4 h-4 ml-1" /> تنفيذ الدمج
          </Button>
        </Section>
      )}

      {tab === 'reports' && <CustomerReportsTab />}
    </div>
  )
}
