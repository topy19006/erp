import { useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import {
  ArrowRight,
  Bell,
  Columns3,
  Download,
  Factory,
  Monitor,
  Moon,
  Plus,
  Sun,
  Trash2
} from 'lucide-react'
import { Button } from '@renderer/components/ui/Button'
import { DataTable } from '@renderer/components/ui/DataTable'
import {
  Badge,
  EmptyState,
  ErrorState,
  KpiCard,
  PageSkeleton
} from '@renderer/components/ui/Feedback'
import {
  Checkbox,
  Input,
  MoneyInput,
  NumberInput,
  RadixSelect,
  Select,
  Switch,
  Textarea
} from '@renderer/components/ui/FormControls'
import { Icon } from '@renderer/components/ui/Icon'
import { Card, Section, Stepper } from '@renderer/components/ui/Layout'
import { ConfirmDialog, Drawer, Modal, useUnsavedChangesGuard } from '@renderer/components/ui/Modal'
import { DropdownMenu, Popover, Tooltip } from '@renderer/components/ui/Overlay'
import { PageHeader } from '@renderer/components/ui/PageHeader'
import { Tabs } from '@renderer/components/ui/Tabs'
import { useToastStore } from '@renderer/components/ui/Toast'
import { formatDate, formatDateTime, formatMoney, formatPercent, formatQty } from '@renderer/lib/format'
import { useUiPrefsStore } from '@renderer/stores/uiPrefsStore'

interface DemoRow {
  id: number
  code: string
  name: string
  qtyInt: number
  totalInt: number
  status: 'success' | 'warning' | 'danger' | 'info'
}

const DEMO_ROWS: DemoRow[] = [
  { id: 1, code: 'ORD-1001', name: 'مصنع النيل للملابس', qtyInt: 1250000, totalInt: 485000000, status: 'success' },
  { id: 2, code: 'ORD-1002', name: 'شركة الدلتا تكس', qtyInt: 640000, totalInt: 192500000, status: 'warning' },
  { id: 3, code: 'ORD-1003', name: 'أزياء القاهرة الحديثة', qtyInt: 320000, totalInt: 84000000, status: 'info' },
  { id: 4, code: 'ORD-1004', name: 'تيشيرت بولو بيكيه', qtyInt: 95000, totalInt: 12750000, status: 'danger' }
]

export function UiGalleryPage() {
  const { theme, density, setTheme, setDensity } = useUiPrefsStore()
  const pushToast = useToastStore((s) => s.push)

  const [tab, setTab] = useState('controls')
  const [step, setStep] = useState(1)
  const [moneyInt, setMoneyInt] = useState(12505000)
  const [checked, setChecked] = useState(true)
  const [switched, setSwitched] = useState(false)
  const [radixVal, setRadixVal] = useState('sewing')

  const [modalOpen, setModalOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [dirtyField, setDirtyField] = useState('')
  const guard = useUnsavedChangesGuard(dirtyField.length > 0, setModalOpen)

  const [tableLoading, setTableLoading] = useState(false)
  const [tableError, setTableError] = useState<string | null>(null)

  const columns: ColumnDef<DemoRow, unknown>[] = [
    { accessorKey: 'code', header: 'الكود' },
    { accessorKey: 'name', header: 'العميل / الموديل' },
    {
      accessorKey: 'qtyInt',
      header: 'الكمية',
      meta: { align: 'numeric' },
      cell: (c) => formatQty(c.getValue() as number)
    },
    {
      accessorKey: 'totalInt',
      header: 'الإجمالي (ج.م)',
      meta: { align: 'numeric' },
      cell: (c) => formatMoney(c.getValue() as number)
    },
    {
      accessorKey: 'status',
      header: 'الحالة',
      cell: (c) => {
        const st = c.getValue() as DemoRow['status']
        return <Badge tone={st}>{st}</Badge>
      }
    }
  ]

  return (
    <div className="flex flex-col gap-space-lg">
      <PageHeader
        title="UI Gallery — مكتبة المكونات (Dev Only)"
        subtitle="معاينة كل المكونات والحالات في الوضع الفاتح والداكن والكثافة المريحة والمضغوطة"
        breadcrumbs={[{ label: 'الرئيسية', to: '/' }, { label: 'UI Gallery' }]}
        actions={
          <div className="flex flex-wrap items-center gap-space-xs">
            <Button variant={theme === 'light' ? 'primary' : 'outline'} size="sm" onClick={() => setTheme('light')}>
              <Icon icon={Sun} size={14} /> فاتح
            </Button>
            <Button variant={theme === 'dark' ? 'primary' : 'outline'} size="sm" onClick={() => setTheme('dark')}>
              <Icon icon={Moon} size={14} /> داكن
            </Button>
            <Button variant={theme === 'system' ? 'primary' : 'outline'} size="sm" onClick={() => setTheme('system')}>
              <Icon icon={Monitor} size={14} /> تلقائي
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDensity(density === 'comfortable' ? 'compact' : 'comfortable')}
            >
              <Icon icon={Columns3} size={14} /> {density === 'comfortable' ? 'مريح' : 'مضغوط'}
            </Button>
          </div>
        }
      />

      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'controls', label: 'الأزرار والمدخلات' },
          { value: 'feedback', label: 'البطاقات والتنبيهات' },
          { value: 'table', label: 'DataTable v2' },
          { value: 'overlays', label: 'المودال والـ Overlays' }
        ]}
      />

      {tab === 'controls' && (
        <div className="flex flex-col gap-space-lg">
          <Section title="Buttons & Icons">
            <div className="flex flex-wrap items-center gap-space-sm">
              <Button variant="primary">أساسي (Primary)</Button>
              <Button variant="secondary">ثانوي (Secondary)</Button>
              <Button variant="outline">محدد (Outline)</Button>
              <Button variant="ghost">شفاف (Ghost)</Button>
              <Button variant="danger">حذف (Danger)</Button>
              <Button variant="primary" loading>جاري الحفظ...</Button>
              <Button variant="primary" size="sm">صغير sm</Button>
              <Button variant="primary" size="lg">كبير lg</Button>
              <Button variant="outline" iconOnly aria-label="Add">
                <Icon icon={Plus} size={16} />
              </Button>
              <Button variant="outline" size="sm">
                <Icon icon={ArrowRight} size={14} mirrorInRtl />
                <span>اتجاه RTL</span>
              </Button>
            </div>
          </Section>

          <Section title="Form Controls (useId, Helper, Error, MoneyInput, NumberInput)">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-space-md">
              <Input label="اسم العميل" required helperText="مطلوب لإصدار الفواتير" placeholder="أدخل الاسم..." />
              <Input label="كود الصنف" error="هذا الحقل مطلوب" defaultValue="" />
              <Input label="تاريخ التسليم" type="date" defaultValue="2026-11-28" />
              <Select label="القسم (Native)">
                <option value="sewing">الخياطة</option>
                <option value="dtf">DTF</option>
              </Select>
              <RadixSelect
                label="القسم (Radix Select)"
                value={radixVal}
                onValueChange={setRadixVal}
                options={[
                  { value: 'sewing', label: 'الخياطة' },
                  { value: 'silk', label: 'السلك سكرين' },
                  { value: 'dtf', label: 'طباعة DTF' }
                ]}
              />
              <MoneyInput
                label="سعر البيع (integer x10000)"
                valueInt={moneyInt}
                onChangeInt={setMoneyInt}
                helperText={`القيمة المخزنة: ${moneyInt.toLocaleString('en-US')}`}
              />
              <NumberInput label="الكمية المطلوبة" unitSuffix="قطعة" defaultValue={500} />
              <div className="md:col-span-2">
                <Textarea label="ملاحظات التشغيل" placeholder="أضف تفاصيل إضافية..." />
              </div>
            </div>
            <div className="mt-space-md flex flex-wrap items-center gap-space-lg">
              <Checkbox label="تفعيل الضريبة (14%)" checked={checked} onChange={setChecked} />
              <Switch label="تطبيق الكثافة المضغوطة" checked={switched} onChange={setSwitched} />
            </div>
          </Section>

          <Section title="Stepper & Formatting Helpers">
            <Stepper
              currentStep={step}
              onStepClick={setStep}
              steps={[
                { id: '1', label: 'بيانات الأمر', description: 'العميل والكمية' },
                { id: '2', label: 'التكلفة والتسعير', description: 'هامش الربح' },
                { id: '3', label: 'الاعتماد والتشغيل', description: 'طباعة بطاقة العمل' }
              ]}
            />
            <div className="mt-space-md flex flex-wrap gap-space-md text-xs text-text-muted tabular-nums">
              <span>Money: <strong className="text-text">{formatMoney(12505000)}</strong></span>
              <span>Qty: <strong className="text-text">{formatQty(45000)}</strong></span>
              <span>Percent: <strong className="text-text">{formatPercent(245000)}</strong></span>
              <span>Date: <strong className="text-text">{formatDate('2026-11-28T14:30:00')}</strong></span>
              <span>DateTime: <strong className="text-text">{formatDateTime('2026-11-28T14:30:00')}</strong></span>
            </div>
          </Section>
        </div>
      )}

      {tab === 'feedback' && (
        <div className="flex flex-col gap-space-lg">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-space-md">
            <KpiCard
              subtitle="أوامر نشطة"
              title="قيد التشغيل"
              value={42}
              unit="أمر"
              icon={<Icon icon={Factory} size={18} />}
              trend={{ value: '+12%', direction: 'up', label: 'عن الشهر الماضي' }}
            />
            <KpiCard
              subtitle="إيرادات الشهر"
              title="صافي المبيعات"
              value={formatMoney(485000000)}
              unit="ج.م"
              accentClass="text-primary"
              trend={{ value: '-3.2%', direction: 'down' }}
            />
            <KpiCard subtitle="تنبيهات" title="نواقص المخزون" value={3} accentClass="text-danger" />
            <KpiCard subtitle="الربحية" title="متوسط الهامش" value={formatPercent(285000)} accentClass="text-success" />
          </div>

          <Card className="flex flex-wrap items-center gap-space-sm">
            <Badge tone="neutral">محايد</Badge>
            <Badge tone="info">معلومة</Badge>
            <Badge tone="success">مكتمل</Badge>
            <Badge tone="warning">تحذير</Badge>
            <Badge tone="danger">حرج</Badge>
            <Button size="sm" variant="outline" onClick={() => pushToast('success', 'تم الحفظ بنجاح')}>Toast Success</Button>
            <Button size="sm" variant="outline" onClick={() => pushToast('warning', 'هامش الربح منخفض')}>Toast Warning</Button>
            <Button size="sm" variant="outline" onClick={() => pushToast('error', 'حدث خطأ أثناء الاتصال')}>Toast Error</Button>
            <Button size="sm" variant="outline" onClick={() => pushToast('info', 'تم تحديث البيانات')}>Toast Info</Button>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-md">
            <EmptyState
              title="لا توجد فواتير مصدرة"
              description="ابدأ بإصدار أول فاتورة لأمر الإنتاج المكتمل."
              action={<Button size="sm"><Icon icon={Plus} size={14} /> إصدار فاتورة</Button>}
            />
            <ErrorState
              description="تعذر الاتصال بقاعدة البيانات المحلية."
              onRetry={() => pushToast('info', 'جاري إعادة المحاولة...')}
            />
          </div>

          <PageSkeleton rows={3} />
        </div>
      )}

      {tab === 'table' && (
        <DataTable
          data={DEMO_ROWS}
          columns={columns}
          loading={tableLoading}
          error={tableError}
          onRetry={() => setTableError(null)}
          enableRowSelection
          toolbarSlot={
            <div className="flex items-center gap-space-xs">
              <Button size="sm" variant="outline" onClick={() => setTableLoading((v) => !v)}>
                {tableLoading ? 'إيقاف Skeleton' : 'معاينة Skeleton'}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setTableError((e) => (e ? null : 'فشل تحميل جدول البيانات'))}
              >
                {tableError ? 'إخفاء الخطأ' : 'معاينة Error'}
              </Button>
            </div>
          }
          exportSlot={
            <Button size="sm" variant="secondary" onClick={() => pushToast('info', 'تم تجهيز ملف التصدير')}>
              <Icon icon={Download} size={14} />
              <span>تصدير Excel</span>
            </Button>
          }
          footerTotals={{
            code: 'الإجمالي',
            qtyInt: formatQty(2305000),
            totalInt: formatMoney(774250000)
          }}
        />
      )}

      {tab === 'overlays' && (
        <Card className="flex flex-wrap items-center gap-space-md">
          <Button onClick={() => setModalOpen(true)}>فتح Modal (مع حماية التغييرات)</Button>
          <Button variant="secondary" onClick={() => setDrawerOpen(true)}>فتح Drawer جانبي</Button>
          <Button variant="danger" onClick={() => setConfirmOpen(true)}>
            <Icon icon={Trash2} size={14} /> تأكيد حذف
          </Button>
          <Tooltip content="إشعارات النظام (Ctrl+K)">
            <Button variant="outline" iconOnly aria-label="Notifications">
              <Icon icon={Bell} size={16} />
            </Button>
          </Tooltip>
          <Popover trigger={<Button variant="outline">فتح Popover</Button>}>
            <div className="text-xs text-text">محتوى Popover متوافق مع لوحة المفاتيح وEsc.</div>
          </Popover>
          <DropdownMenu
            trigger={<Button variant="outline">قائمة Dropdown</Button>}
            items={[
              { id: '1', label: 'تعديل السجل', onSelect: () => pushToast('info', 'تعديل') },
              { id: '2', label: 'حذف السجل', danger: true, onSelect: () => setConfirmOpen(true) }
            ]}
          />
        </Card>
      )}

      <Modal
        open={modalOpen}
        onOpenChange={guard.guardedOnOpenChange}
        title="نموذج مع حماية التغييرات غير المحفوظة"
        description="اكتب أي نص ثم اضغط Esc أو زر الإغلاق لاختبار الحماية"
      >
        <div className="flex flex-col gap-space-md">
          <Input
            label="حقل تجريبي"
            value={dirtyField}
            onChange={(e) => setDirtyField(e.target.value)}
            placeholder="اكتب لتفعيل حالة التعديل..."
          />
          <div className="flex justify-end gap-space-sm">
            <Button variant="ghost" onClick={() => guard.guardedOnOpenChange(false)}>إغلاق</Button>
            <Button
              onClick={() => {
                setDirtyField('')
                setModalOpen(false)
                pushToast('success', 'تم الحفظ')
              }}
            >
              حفظ
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={guard.confirmDiscardOpen}
        onOpenChange={guard.setConfirmDiscardOpen}
        title="تجاهل التغييرات؟"
        message="لديك تعديلات غير محفوظة. هل تريد إغلاق النافذة وتجاهلها؟"
        danger
        onConfirm={() => {
          setDirtyField('')
          guard.confirmDiscard()
        }}
      />

      <Drawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="تفاصيل السجل (Drawer)"
        description="لوحة جانبية سريعة للعرض والتحرير"
      >
        <p className="text-sm text-text-muted">محتوى اللوحة الجانبية يدعم التركيز وEsc للإغلاق.</p>
      </Drawer>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="تأكيد الحذف"
        message="هل أنت متأكد من تنفيذ هذا الإجراء الحساس؟"
        danger
        onConfirm={() => pushToast('success', 'تم التأكيد')}
      />
    </div>
  )
}
