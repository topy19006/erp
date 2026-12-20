import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react'
import * as RadixSelectPrimitive from '@radix-ui/react-select'
import { Calendar, Check, ChevronDown } from 'lucide-react'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import { formatMoney } from '@renderer/lib/format'
import { Icon } from './Icon'

function FieldWrapper({
  id,
  label,
  required,
  error,
  helperText,
  children
}: {
  id: string
  label?: string
  required?: boolean
  error?: string
  helperText?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-[12.5px] font-semibold text-text-muted">
          {label}
          {required && <span className="text-danger mr-0.5">*</span>}
        </label>
      )}
      {children}
      {error && <span className="text-[11.5px] text-danger">{error}</span>}
      {!error && helperText && (
        <span className="text-[11.5px] leading-relaxed text-text-subtle">{helperText}</span>
      )}
    </div>
  )
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  helperText?: string
  hint?: string
}

const FIELD_CLASS =
  'h-[var(--control-h)] px-space-sm rounded-[var(--radius-control)] bg-surface border text-sm text-text placeholder:text-text-subtle outline-none transition-all duration-fast focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 disabled:bg-surface-subtle tabular-nums'

function fieldBorder(error?: string): string {
  return error ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-border-strong'
}

interface IsoDateFieldProps {
  /** date = YYYY-MM-DD، datetime = YYYY-MM-DD HH:mm */
  mode?: 'date' | 'datetime'
  inputId: string
  value?: string | number | readonly string[]
  defaultValue?: string | number | readonly string[]
  onChange?: InputHTMLAttributes<HTMLInputElement>['onChange']
  onBlur?: InputHTMLAttributes<HTMLInputElement>['onBlur']
  min?: string | number
  max?: string | number
  disabled?: boolean
  required?: boolean
  className?: string
  error?: string
  name?: string
}

/**
 * حقل تاريخ بصيغة ISO واحدة (YYYY-MM-DD) في كل البرنامج — نفس صيغة الجداول
 * والورق المطبوع. الحقل الأصلي `type="date"` بيرسم التاريخ بحسب لغة النظام
 * (شهر/يوم/سنة)، وده كان بيخلي الشاشة تعرض تاريخين بشكلين مختلفين.
 */
const IsoDateField = forwardRef<HTMLInputElement, IsoDateFieldProps>(function IsoDateField(
  { mode = 'date', inputId, value, defaultValue, onChange, onBlur, min, max, disabled, required, className = '', error, name },
  ref
) {
  const nativeRef = useRef<HTMLInputElement>(null)
  const current = value ?? defaultValue ?? ''
  const [text, setText] = useState<string>(
    mode === 'datetime' ? String(current).replace('T', ' ') : String(current)
  )

  useEffect(() => {
    setText(display(String(value ?? defaultValue ?? '')))
  }, [value])

  const emit = (iso: string): void => {
    onChange?.({
      target: { value: iso, name: name ?? '' },
      currentTarget: { value: iso, name: name ?? '' }
    } as unknown as React.ChangeEvent<HTMLInputElement>)
  }

  const normalize = (raw: string): string | null => {
    const trimmed = raw.trim()
    if (mode === 'datetime') {
      const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/.exec(trimmed)
      if (m) return `${m[1]}T${m[2]}:${m[3]}`
      const digits = trimmed.replace(/[^0-9]/g, '')
      if (digits.length !== 12) return null
      const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}T${digits.slice(8, 10)}:${digits.slice(10, 12)}`
      if (Number(iso.slice(5, 7)) > 12 || Number(iso.slice(8, 10)) > 31) return null
      if (Number(iso.slice(11, 13)) > 23 || Number(iso.slice(14, 16)) > 59) return null
      return iso
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
    const digits = trimmed.replace(/[^0-9]/g, '')
    if (digits.length !== 8) return null
    const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
    const month = Number(iso.slice(5, 7))
    const day = Number(iso.slice(8, 10))
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    return iso
  }

  /** اللي بيتعرض في الحقل: للتاريخ والوقت بنحوّل T لمسافة. */
  const display = (iso: string): string => (mode === 'datetime' ? iso.replace('T', ' ') : iso)

  const commit = (raw: string): void => {
    if (raw.trim() === '') {
      setText('')
      emit('')
      return
    }
    const iso = normalize(raw)
    if (iso) {
      setText(display(iso))
      emit(iso)
    } else {
      setText(display(String(value ?? defaultValue ?? '')))
    }
  }

  const openPicker = (): void => {
    const el = nativeRef.current
    if (!el) return
    const picker = el as HTMLInputElement & { showPicker?: () => void }
    try {
      picker.showPicker?.()
    } catch {
      el.focus()
    }
  }

  return (
    <div className="relative inline-flex items-center gap-1.5">
      <input
        id={inputId}
        ref={ref}
        type="text"
        dir="ltr"
        inputMode="numeric"
        autoComplete="off"
        name={name}
        required={required}
        disabled={disabled}
        value={text}
        placeholder={mode === 'datetime' ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD'}
        aria-invalid={error ? true : undefined}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^0-9-:T ]/g, '')
          setText(raw)
          const normalized = normalize(raw)
          if (normalized && raw.replace(/[^0-9]/g, '').length === (mode === 'datetime' ? 12 : 8)) {
            emit(normalized)
          }
        }}
        onBlur={(e) => {
          commit(e.target.value)
          onBlur?.(e)
        }}
        className={`${FIELD_CLASS} ${fieldBorder(error)} text-left w-[9.5rem] ${className}`}
      />
      <button
        type="button"
        tabIndex={-1}
        onClick={openPicker}
        disabled={disabled}
        aria-label="اختيار تاريخ"
        className="shrink-0 text-text-muted hover:text-primary disabled:opacity-60"
      >
        <Calendar size={14} />
      </button>
      <input
        ref={nativeRef}
        type={mode === 'datetime' ? 'datetime-local' : 'date'}
        tabIndex={-1}
        aria-hidden="true"
        value={String(current)}
        min={min}
        max={max}
        onChange={(e) => emit(e.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
    </div>
  )
})

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, helperText, hint, required, id, className = '', type, ...props },
  ref
) {
  const autoId = useId()
  const inputId = id ?? autoId

  return (
    <FieldWrapper
      id={inputId}
      label={label}
      required={required}
      error={error}
      helperText={helperText ?? hint}
    >
      {type === 'date' || type === 'datetime-local' ? (
        <IsoDateField
          ref={ref}
          mode={type === 'datetime-local' ? 'datetime' : 'date'}
          inputId={inputId}
          value={props.value}
          defaultValue={props.defaultValue}
          onChange={props.onChange}
          onBlur={props.onBlur}
          min={props.min}
          max={props.max}
          name={props.name}
          disabled={props.disabled}
          required={required}
          error={error}
          className={className}
        />
      ) : (
        <input
          id={inputId}
          ref={ref}
          required={required}
          aria-invalid={error ? true : undefined}
          {...props}
          type={type}
          className={`${FIELD_CLASS} ${fieldBorder(error)} ${className}`}
        />
      )}
    </FieldWrapper>
  )
})

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  error?: string
  helperText?: string
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, helperText, required, id, className = '', rows = 3, ...props },
  ref
) {
  const autoId = useId()
  const areaId = id ?? autoId

  return (
    <FieldWrapper id={areaId} label={label} required={required} error={error} helperText={helperText}>
      <textarea
        id={areaId}
        ref={ref}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        {...props}
        className={`p-space-sm rounded-xl bg-surface border text-sm text-text placeholder:text-text-subtle outline-none transition-all duration-fast focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 disabled:bg-surface-subtle ${
          error ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-border-strong'
        } ${className}`}
      />
    </FieldWrapper>
  )
})

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  error?: string
  helperText?: string
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, helperText, required, id, className = '', children, ...props },
  ref
) {
  const autoId = useId()
  const selectId = id ?? autoId

  return (
    <FieldWrapper id={selectId} label={label} required={required} error={error} helperText={helperText}>
      <div className="relative">
        <select
          id={selectId}
          ref={ref}
          required={required}
          aria-invalid={error ? true : undefined}
          {...props}
          className={`w-full appearance-none h-[var(--control-h)] ps-space-sm pe-8 rounded-[var(--radius-control)] bg-surface border text-sm text-text outline-none transition-colors duration-fast focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 disabled:bg-surface-subtle ${
            error ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-border-strong'
          } ${className}`}
        >
          {children}
        </select>
        <Icon
          icon={ChevronDown}
          size={15}
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-2.5 text-text-subtle"
        />
      </div>
    </FieldWrapper>
  )
})

export interface RadixSelectOption {
  value: string
  label: string
}

export function RadixSelect({
  label,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  required,
  error,
  helperText
}: {
  label?: string
  value: string
  onValueChange: (value: string) => void
  options: RadixSelectOption[]
  placeholder?: string
  disabled?: boolean
  required?: boolean
  error?: string
  helperText?: string
}) {
  const id = useId()
  return (
    <FieldWrapper id={id} label={label} required={required} error={error} helperText={helperText}>
      <RadixSelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled} dir="rtl">
        <RadixSelectPrimitive.Trigger
          id={id}
          className={`h-[var(--control-h)] px-space-sm rounded-[var(--radius-control)] bg-surface border text-sm text-text inline-flex items-center justify-between gap-2 outline-none transition-colors duration-fast focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 ${
            error ? 'border-danger' : 'border-border-strong'
          }`}
        >
          <RadixSelectPrimitive.Value placeholder={placeholder} />
          <RadixSelectPrimitive.Icon>
            <Icon icon={ChevronDown} size={15} className="text-text-subtle" />
          </RadixSelectPrimitive.Icon>
        </RadixSelectPrimitive.Trigger>
        <RadixSelectPrimitive.Portal>
          <RadixSelectPrimitive.Content
            position="popper"
            sideOffset={4}
            className="z-modal min-w-[var(--radix-select-trigger-width)] max-h-64 overflow-y-auto bg-surface-raised rounded-lg border border-border shadow-lg p-1"
          >
            <RadixSelectPrimitive.Viewport>
              {options.map((opt) => (
                <RadixSelectPrimitive.Item
                  key={opt.value}
                  value={opt.value}
                  className="relative flex items-center justify-between px-space-sm py-1.5 rounded-md text-sm text-text cursor-pointer select-none outline-none data-[highlighted]:bg-primary-fixed data-[highlighted]:text-on-primary-container"
                >
                  <RadixSelectPrimitive.ItemText>{opt.label}</RadixSelectPrimitive.ItemText>
                  <RadixSelectPrimitive.ItemIndicator>
                    <Icon icon={Check} size={14} className="text-primary" />
                  </RadixSelectPrimitive.ItemIndicator>
                </RadixSelectPrimitive.Item>
              ))}
            </RadixSelectPrimitive.Viewport>
          </RadixSelectPrimitive.Content>
        </RadixSelectPrimitive.Portal>
      </RadixSelectPrimitive.Root>
    </FieldWrapper>
  )
}

export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
  id
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  id?: string
}) {
  const autoId = useId()
  const boxId = id ?? autoId
  return (
    <label
      htmlFor={boxId}
      className={`inline-flex items-center gap-space-sm select-none ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      <input
        id={boxId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 rounded border-border-strong text-primary accent-primary focus:ring-2 focus:ring-primary/25"
      />
      <span className="text-sm text-text">{label}</span>
    </label>
  )
}

export function Switch({
  label,
  checked,
  onChange,
  disabled,
  id
}: {
  label?: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  id?: string
}) {
  const autoId = useId()
  const switchId = id ?? autoId
  return (
    <div className="inline-flex items-center gap-space-sm">
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-fast disabled:opacity-50 ${
          checked ? 'bg-primary' : 'bg-border-strong'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-on-primary shadow-xs transition-transform duration-fast ${
            checked ? '-translate-x-4' : '-translate-x-0.5'
          }`}
        />
      </button>
      {label && (
        <label htmlFor={switchId} className="text-sm text-text cursor-pointer select-none">
          {label}
        </label>
      )}
    </div>
  )
}

export function MoneyInput({
  label,
  valueInt,
  onChangeInt,
  currency = 'ج.م',
  required,
  error,
  helperText,
  disabled,
  id
}: {
  label?: string
  valueInt: number
  onChangeInt: (nextInt: number) => void
  currency?: string
  required?: boolean
  error?: string
  helperText?: string
  disabled?: boolean
  id?: string
}) {
  const autoId = useId()
  const inputId = id ?? autoId
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState(() => fromMoneyInt(valueInt).toFixed(2))

  useEffect(() => {
    if (!focused) {
      setDraft(formatMoney(valueInt))
    }
  }, [valueInt, focused])

  return (
    <FieldWrapper id={inputId} label={label} required={required} error={error} helperText={helperText}>
      <div className="relative">
        <input
          id={inputId}
          type="text"
          inputMode="decimal"
          dir="ltr"
          disabled={disabled}
          value={focused ? draft : formatMoney(valueInt)}
          onFocus={() => {
            setFocused(true)
            setDraft(valueInt === 0 ? '' : fromMoneyInt(valueInt).toFixed(2))
          }}
          onChange={(e) => {
            const raw = e.target.value.replace(/[^0-9.]/g, '')
            setDraft(raw)
            const num = Number(raw)
            if (!Number.isNaN(num) && Number.isFinite(num)) {
              onChangeInt(toMoneyInt(num))
            } else if (raw === '') {
              onChangeInt(0)
            }
          }}
          onBlur={() => setFocused(false)}
          className={`w-full h-[var(--control-h)] ps-12 pe-space-sm rounded-[var(--radius-control)] bg-surface border text-sm text-text text-left outline-none transition-all duration-fast focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 disabled:bg-surface-subtle tabular-nums ${
            error ? 'border-danger' : 'border-border-strong'
          }`}
        />
        <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-2.5 text-[11.5px] font-semibold text-text-subtle">
          {currency}
        </span>
      </div>
    </FieldWrapper>
  )
}

export function NumberInput({
  label,
  unitSuffix,
  required,
  error,
  helperText,
  id,
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label?: string
  unitSuffix?: string
  error?: string
  helperText?: string
}) {
  const autoId = useId()
  const inputId = id ?? autoId
  return (
    <FieldWrapper id={inputId} label={label} required={required} error={error} helperText={helperText}>
      <div className="relative">
        <input
          id={inputId}
          type="number"
          required={required}
          aria-invalid={error ? true : undefined}
          {...props}
          className={`w-full h-[var(--control-h)] px-space-sm ${
            unitSuffix ? 'pl-14' : ''
          } rounded-[var(--radius-control)] bg-surface border text-sm text-text outline-none transition-all duration-fast focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-60 disabled:bg-surface-subtle tabular-nums ${
            error ? 'border-danger' : 'border-border-strong'
          } ${className}`}
        />
        {unitSuffix && (
          <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 left-2.5 text-[11.5px] font-semibold text-text-subtle">
            {unitSuffix}
          </span>
        )}
      </div>
    </FieldWrapper>
  )
}
