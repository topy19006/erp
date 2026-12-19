import { z, ZodError, type ZodErrorMap, type ZodTypeAny } from 'zod'

const TYPE_NAMES: Record<string, string> = {
  string: 'نص',
  number: 'رقم',
  integer: 'رقم صحيح',
  boolean: 'قيمة صح/خطأ',
  array: 'قائمة',
  object: 'بيانات',
  null: 'فراغ',
  undefined: 'قيمة',
  date: 'تاريخ',
  bigint: 'رقم كبير'
}

function typeName(expected: unknown): string {
  if (typeof expected === 'string') return TYPE_NAMES[expected] ?? 'قيمة'
  return 'قيمة'
}

function list(values: readonly (string | number)[]): string {
  return values.map((v) => String(v)).join('، ')
}

/**
 * رسائل التحقق بالعربية. تُستخدم لكل مخططات Zod في العملية الرئيسية،
 * فالمستخدم لا يرى نص Zod الإنجليزي أبداً.
 */
export const arabicZodErrorMap: ZodErrorMap = (issue) => {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      if (issue.received === 'undefined' || issue.received === 'null') {
        return { message: 'هذا الحقل مطلوب' }
      }
      return { message: `القيمة غير صحيحة: المتوقع ${typeName(issue.expected)}` }
    case z.ZodIssueCode.invalid_literal:
      return { message: `القيمة يجب أن تكون «${String(issue.expected)}»` }
    case z.ZodIssueCode.unrecognized_keys:
      return { message: `حقول غير معروفة: ${list(issue.keys)}` }
    case z.ZodIssueCode.invalid_union:
      return { message: 'القيمة لا تطابق أي صيغة مسموح بها' }
    case z.ZodIssueCode.invalid_enum_value:
      return { message: `قيمة غير مسموح بها، المسموح: ${list(issue.options)}` }
    case z.ZodIssueCode.invalid_arguments:
      return { message: 'عدد أو نوع الوسائط غير صحيح' }
    case z.ZodIssueCode.invalid_return_type:
      return { message: 'نوع القيمة المرجعة غير صحيح' }
    case z.ZodIssueCode.invalid_date:
      return { message: 'التاريخ غير صحيح' }
    case z.ZodIssueCode.invalid_string:
      if (issue.validation === 'email') return { message: 'صيغة البريد الإلكتروني غير صحيحة' }
      if (issue.validation === 'url') return { message: 'الرابط غير صحيح' }
      if (issue.validation === 'uuid') return { message: 'المعرّف غير صحيح' }
      if (issue.validation === 'regex') return { message: 'صيغة القيمة غير صحيحة' }
      return { message: 'النص غير صحيح' }
    case z.ZodIssueCode.too_small:
      if (issue.type === 'string') {
        return { message: `النص قصير جداً: الحد الأدنى ${issue.minimum} حرف` }
      }
      if (issue.type === 'array') {
        return { message: `عدد العناصر أقل من الحد الأدنى (${issue.minimum})` }
      }
      if (issue.type === 'number') {
        return { message: `الرقم صغير جداً: الحد الأدنى ${issue.minimum}` }
      }
      if (issue.type === 'date') return { message: 'التاريخ أقدم من الحد المسموح' }
      return { message: 'القيمة أقل من الحد المسموح' }
    case z.ZodIssueCode.too_big:
      if (issue.type === 'string') {
        return { message: `النص طويل جداً: الحد الأقصى ${issue.maximum} حرف` }
      }
      if (issue.type === 'array') {
        return { message: `عدد العناصر أكبر من الحد الأقصى (${issue.maximum})` }
      }
      if (issue.type === 'number') {
        return { message: `الرقم كبير جداً: الحد الأقصى ${issue.maximum}` }
      }
      if (issue.type === 'date') return { message: 'التاريخ أحدث من الحد المسموح' }
      return { message: 'القيمة أكبر من الحد المسموح' }
    case z.ZodIssueCode.not_finite:
      return { message: 'الرقم غير صالح (لانهائي)' }
    case z.ZodIssueCode.custom:
      return { message: issue.message || 'القيمة غير صحيحة' }
    default:
      return { message: 'القيمة غير صحيحة' }
  }
}

/** يجعل كل مخططات Zod في هذه العملية تنتج رسائل عربية. */
z.setErrorMap(arabicZodErrorMap)

function issuePath(path: readonly (string | number)[]): string {
  return path.map((part) => String(part)).join('.')
}

/** يحوّل خطأ Zod إلى رسالة عربية واحدة مفهومة للمستخدم. */
export function formatZodError(error: ZodError, channel?: string): string {
  const first = error.issues[0]
  const prefix = channel ? `بيانات غير صحيحة في «${channel}»` : 'بيانات غير صحيحة'
  if (!first) return prefix
  const field = issuePath(first.path)
  return field ? `${prefix} — الحقل «${field}»: ${first.message}` : `${prefix}: ${first.message}`
}

/**
 * يتحقق من مدخلات الأمر بمخطط Zod ويعيد القيمة المفحوصة، أو يرمي خطأً عربياً واضحاً.
 */
export function validateIpcInput<S extends ZodTypeAny>(
  schema: S,
  rawInput: unknown,
  options: { defaultToEmptyObject?: boolean } = {}
): z.infer<S> {
  const payload = rawInput === undefined && options.defaultToEmptyObject ? {} : rawInput
  const result = schema.safeParse(payload)
  if (!result.success) {
    throw new Error(formatZodError(result.error))
  }
  return result.data as z.infer<S>
}
