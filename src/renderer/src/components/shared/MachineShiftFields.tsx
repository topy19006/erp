import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Department } from '@shared/constants'
import type { EntryDefaults } from '@main/modules/production/shiftDefaults'
import { Input } from '@renderer/components/ui/FormControls'

/**
 * حقول الماكينة والوردية في شاشات تسجيل الإنتاج.
 *
 * الافتراضي ذكي: آخر ماكينة سجّلها نفس العامل في نفس القسم، ووردية الوقت
 * الحالي — من production:entry-defaults. الحقلين مش إجباريين: لو فاضيين
 * بيتسجلوا «غير مسجل» (والوردية بتتحسب من وقت التسجيل على السيرفر).
 */

export function useEntryDefaults(department: Department, employeeId?: number | null) {
  return useQuery({
    queryKey: ['entry-defaults', department, employeeId ?? 0],
    queryFn: () =>
      window.api.getProductionEntryDefaults({
        department,
        employeeId: employeeId ?? null
      }),
    staleTime: 60_000
  })
}

export function MachineInput({
  department,
  employeeId,
  value,
  onChange,
  listKey
}: {
  department: Department
  employeeId?: number | null
  value: string
  onChange: (value: string) => void
  listKey: string
}): JSX.Element {
  const { t } = useTranslation()
  const defaults = useEntryDefaults(department, employeeId)
  const listId = `machines-${department}-${listKey}`
  const machines: string[] = (defaults.data as EntryDefaults | undefined)?.machines ?? []
  return (
    <>
      <Input
        label={t('production.machineLabel')}
        list={listId}
        value={value}
        placeholder={t('production.machinePlaceholder')}
        helperText={t('production.machineHint')}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {machines.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </>
  )
}

export function ShiftInput({
  department,
  employeeId,
  value,
  onChange,
  listKey
}: {
  department: Department
  employeeId?: number | null
  value: string
  onChange: (value: string) => void
  listKey: string
}): JSX.Element {
  const { t } = useTranslation()
  const defaults = useEntryDefaults(department, employeeId)
  const listId = `shifts-${department}-${listKey}`
  const shifts = (defaults.data as EntryDefaults | undefined)?.shifts ?? []
  return (
    <>
      <Input
        label={t('production.shiftLabel')}
        list={listId}
        value={value}
        placeholder={defaults.data?.shiftName ?? ''}
        helperText={t('production.shiftHint')}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {shifts.map((s) => (
          <option key={s.name} value={s.name} />
        ))}
      </datalist>
    </>
  )
}
