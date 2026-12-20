/**
 * كتالوج إعدادات التشغيل: اللي بيحوّل مفاتيح قاعدة البيانات (زي
 * `silk_rush_surcharge_pct`) لعنوان عربي واضح وسطر مساعدة ونوع حقل مناسب.
 *
 * القواعد:
 * - أي إعداد مش موجود هنا بيظهر في قسم «إعدادات متقدمة» بعنوان مشتق من المفتاح،
 *   فمفيش إعداد بيختفي من الشاشة مهما اتضاف في السيرفر.
 * - النصوص عربية مباشرة (زي وحدات القياس اللي جاية من قاعدة البيانات بالعربي)،
 *   فالمصدر واحد والمراجعة أسهل.
 */

import { DEPARTMENT_DEFS } from './settingsCatalogDepartments'

export type SettingKind = 'number' | 'text' | 'longtext' | 'bool' | 'enum' | 'list'

export interface SettingOption {
  value: string
  label: string
}

export interface SettingDef {
  key: string
  group: string
  /** العنوان العربي اللي المستخدم بيقراه. */
  label: string
  /** سطر مساعدة: الإعداد بيفرق في إيه. */
  help?: string
  kind?: SettingKind
  options?: SettingOption[]
  /** وحدة القياس اللي تظهر جنب الحقل (بدل وحدة قاعدة البيانات). */
  unit?: string
  /** إعداد متقدم: مطوي تحت «متقدم» جوه القسم. */
  advanced?: boolean
}

export interface SettingGroup {
  id: string
  title: string
  hint: string
}

export const SETTING_GROUPS: SettingGroup[] = [
  {
    id: 'tax',
    title: 'الضرائب والفوترة',
    hint: 'نسبة الضريبة وشروط الدفع اللي بتظهر في الفواتير وعروض السعر.'
  },
  {
    id: 'accounting',
    title: 'المحاسبة والقيود',
    hint: 'طريقة حساب تكلفة البضاعة وحدود الموافقة والقيم اللي بتوقف القيد.'
  },
  {
    id: 'pricing',
    title: 'الأسعار والتسعير',
    hint: 'هامش الربح الأدنى وأسعار الساعة والكهرباء اللي التكلفة بتتحسب عليها.'
  },
  {
    id: 'production',
    title: 'التشغيل والإنتاج',
    hint: 'إعدادات مشتركة بين الأقسام: قسم التشغيل الافتراضي وجدول سقوط الطباعة.'
  },
  {
    id: 'inventory',
    title: 'المخزن والأصناف',
    hint: 'الرصيد السالب وحدود إعادة الطلب والجرد.'
  },
  {
    id: 'customers',
    title: 'العملاء والموردون',
    hint: 'حد الائتمان ومهل السداد وتصنيفات العملاء.'
  },
  {
    id: 'hr',
    title: 'الموارد البشرية',
    hint: 'أساس خصم الغياب ومعامل الوقت الإضافي.'
  },
  {
    id: 'expenses',
    title: 'المصروفات',
    hint: 'حد التنبيه الشهري لمصروفات التشغيل.'
  },
  {
    id: 'security',
    title: 'الأمان والنسخ الاحتياطي',
    hint: 'كلمة السر والقفل بالخمول والنسخ والاحتفاظ بالسجلات.'
  },
  {
    id: 'silk',
    title: 'السلك سكرين',
    hint: 'أحبار وشبلونات وأجور قسم السلك.'
  },
  {
    id: 'dtf',
    title: 'DTF',
    hint: 'فيلم وبودر ومكبس وقواعد تسعير الـDTF.'
  },
  {
    id: 'laser',
    title: 'القص والنقش (ليزر وكتر)',
    hint: 'خامات القص وعمر التيوب والعدسة والسكينة.'
  },
  {
    id: 'sewing',
    title: 'الخياطة والتفصيل',
    hint: 'أجور الخياطة والكفاءة والهالك.'
  },
  {
    id: 'other',
    title: 'إعدادات متقدمة',
    hint: 'إعدادات مساعدة مش بتتغير كتير؛ اتركها زي ما هي لو مش متأكد.'
  }
]

const BOOL_YES_NO: SettingOption[] = [
  { value: 'true', label: 'مفعّل' },
  { value: 'false', label: 'متوقف' }
]

const BASE_DEFS: SettingDef[] = [
  // ---------------------------------------------------------------- الضرائب
  {
    key: 'vat_rate_pct',
    group: 'tax',
    label: 'نسبة ضريبة القيمة المضافة',
    help: 'بتتطبق على الفواتير وعروض السعر الجديدة؛ الفواتير القديمة ما تتأثرش.',
    kind: 'number'
  },
  {
    key: 'default_vat_pct',
    group: 'tax',
    label: 'نسبة الضريبة الافتراضية للبنود',
    help: 'بتتحط تلقائيًا في بند الفاتورة الجديد لو مش اخترت غيرها.',
    kind: 'number'
  },
  {
    key: 'sewing_vat_pct',
    group: 'tax',
    label: 'ضريبة الخياطة',
    help: 'نسبة الضريبة على أعمال الخياطة والتفصيل لما تكون خدمة منفصلة.',
    kind: 'number'
  },
  {
    key: 'cus_default_vat_treatment',
    group: 'tax',
    label: 'معاملة الضريبة الافتراضية للعميل',
    help: 'بتتحدد تلقائيًا للعميل الجديد وتقدر تغيّرها لكل عميل لوحده.',
    kind: 'enum',
    options: [
      { value: 'taxable', label: 'خاضع للضريبة' },
      { value: 'exempt', label: 'معفى' },
      { value: 'zero_rated', label: 'نسبة صفر' }
    ]
  },
  {
    key: 'payment_terms_default',
    group: 'tax',
    label: 'نسب الدفع الافتراضية',
    help: 'نسب الدفعات المرحلية اللي بتتكتب في عرض السعر، مثال: 30/40/30.',
    kind: 'text'
  },
  {
    key: 'quality_clause_text',
    group: 'tax',
    label: 'شرط فحص الجودة في العرض',
    help: 'نص ثابت بيتطبع في عروض السعر والفواتير؛ سايبه فاضي معناه مفيش شرط.',
    kind: 'longtext'
  },
  {
    key: 'invoice_line_total_mode',
    group: 'tax',
    label: 'إجمالي سطر الفاتورة في الطباعة',
    help: 'الوضع الحالي بيوزّع خصم الفاتورة والإضافات على البنود، فيظهر إجمالي كل سطر بعد التوزيع. لو اخترت «قبل الخصم» البنود بتطبع بسعرها الأصلي والخصم يظهر في إجمالي الفاتورة بس.',
    kind: 'enum',
    options: [
      { value: 'allocated', label: 'بعد توزيع الخصم والإضافات (الوضع الحالي)' },
      { value: 'gross', label: 'قبل الخصم والإضافات' }
    ]
  },

  // ------------------------------------------------------------- المحاسبة
  {
    key: 'cogs_mode',
    group: 'accounting',
    label: 'طريقة تكلفة البضاعة المباعة',
    help: 'تقديري بيستخدم التكلفة المعيارية، وفعلي بيستخدم المصروف المسجل، ومختلط بيختار الأنسب لكل أمر.',
    kind: 'enum',
    options: [
      { value: 'estimated', label: 'تقديري' },
      { value: 'actual', label: 'فعلي' },
      { value: 'hybrid', label: 'مختلط (موصى به)' }
    ]
  },
  {
    key: 'acc_enable_budgets',
    group: 'accounting',
    label: 'تشغيل الموازنات التقديرية',
    help: 'لما يتفعّل، النظام بيقارن المصروف الفعلي بالموازنة ويطلع فروق.',
    kind: 'bool',
    options: BOOL_YES_NO
  },
  {
    key: 'acc_large_entry_threshold_egp',
    group: 'accounting',
    label: 'حد القيد الكبير',
    help: 'أي قيد أكبر من المبلغ ده بيتعلم للمراجعة ويظهر في تنبيهات لوحة التحكم.',
    kind: 'number'
  },
  {
    key: 'acc_cheque_bounce_fee_egp',
    group: 'accounting',
    label: 'مصروف الشيك المرتجع',
    help: 'قيمة المصروف اللي بيتسجل تلقائيًا لما شيك يترجع.',
    kind: 'number'
  },
  {
    key: 'acc_overhead_variance_target',
    group: 'accounting',
    label: 'توجيه فرق التحميل',
    help: 'فين بيتقفل فرق المصاريف التشغيلية المحمّلة آخر الفترة.',
    kind: 'enum',
    options: [
      { value: 'cogs', label: 'تكلفة البضاعة المباعة' },
      { value: 'expense', label: 'مصروف الفترة' }
    ]
  },
  {
    key: 'approval_limit_egp',
    group: 'accounting',
    label: 'حد الموافقة على الخصم',
    help: 'خصم أكبر من المبلغ ده محتاج موافقة مدير.',
    kind: 'number'
  },
  {
    key: 'credit_check_mode',
    group: 'accounting',
    label: 'وضع فحص حد الائتمان',
    help: 'تنبيه بيسيب البيع يكمل مع تحذير، وتجاوز بيطلب موافقة، ومنع بيوقف الفاتورة.',
    kind: 'enum',
    options: [
      { value: 'warn', label: 'تنبيه فقط' },
      { value: 'override', label: 'موافقة مطلوبة' },
      { value: 'block', label: 'منع البيع' }
    ]
  },
  {
    key: 'custody_reconciliation_tolerance_pct',
    group: 'accounting',
    label: 'سماحية فرق العهد',
    help: 'أي فرق بين عهدة المستخدم والرصيد الدفتري أكبر من النسبة دي بيتعلم للمراجعة.',
    kind: 'number'
  },

  // ------------------------------------------------------------- الأسعار
  {
    key: 'min_profit_margin_pct',
    group: 'pricing',
    label: 'أقل هامش ربح مسموح',
    help: 'أي عرض سعر أقل من الهامش ده بيظهر بتحذير قبل الحفظ.',
    kind: 'number'
  },
  {
    key: 'default_waste_pct',
    group: 'pricing',
    label: 'نسبة الهالك الافتراضية',
    help: 'بتتضاف على كمية الخامات في التكلفة لو القسم مش محدد نسبة خاصة بيه.',
    kind: 'number'
  },
  {
    key: 'hourly_rate_egp',
    group: 'pricing',
    label: 'سعر ساعة العمل العام',
    help: 'أجر الساعة اللي بيستخدم في التكلفة لو مفيش سعر خاص بالقسم.',
    kind: 'number'
  },
  {
    key: 'electricity_cost_per_hr',
    group: 'pricing',
    label: 'تكلفة الكهرباء في الساعة',
    help: 'بتتضاف لتكلفة تشغيل الماكينات بالساعة.',
    kind: 'number'
  },

  // ------------------------------------------------------------- التشغيل
  {
    key: 'operator_department',
    group: 'production',
    label: 'قسم التشغيل الافتراضي',
    help: 'القسم اللي بيتسجل عليه صرف العامل لو مفيش قسم متحدد في الشاشة.',
    kind: 'enum',
    options: [
      { value: 'sewing', label: 'الخياطة' },
      { value: 'silk_screen', label: 'السلك سكرين' },
      { value: 'dtf', label: 'DTF' },
      { value: 'laser', label: 'القص والنقش' }
    ]
  },
  {
    key: 'size_drop_table',
    group: 'production',
    label: 'جدول سقوط الطباعة',
    help: 'سقوط كل مقاس بالسنتيمتر، مثال: S:6.5,M:7.5,L:8.5.',
    kind: 'text'
  },
  {
    key: 'oven_criteria_json',
    group: 'production',
    label: 'معايير الفرن',
    help: 'معايير التجفيف اللي بتتطبع في كارت التشغيل (JSON). سايبه فاضي معناه مفيش معايير.',
    kind: 'longtext',
    advanced: true
  },

  // ------------------------------------------------------------- المخزن
  {
    key: 'allow_negative_stock',
    group: 'inventory',
    label: 'السماح بالرصيد السالب',
    help: 'لو اتفعّل، الصرف بيكمل حتى لو الكمية في المخزن أقل من المطلوب.',
    kind: 'bool',
    options: BOOL_YES_NO
  },
  {
    key: 'allow_direct_issue_from_main',
    group: 'inventory',
    label: 'صرف مباشر من المخزن الرئيسي',
    help: 'بيسمح بصرف خامة من المخزن الرئيسي من غير تحويل لمخزن فرعي الأول.',
    kind: 'bool',
    options: BOOL_YES_NO
  },
  {
    key: 'low_stock_alert_days',
    group: 'inventory',
    label: 'تنبيه المخزون المنخفض',
    help: 'لو الرصيد بيكفي أقل من عدد الأيام ده، الصنف يدخل في تنبيهات الشراء.',
    kind: 'number'
  },
  {
    key: 'inv_reorder_formula',
    group: 'inventory',
    label: 'معادلة إعادة الطلب',
    help: 'الطريقة اللي بيتحسب بيها المقترح في تقرير إعادة الطلب.',
    kind: 'enum',
    options: [
      { value: 'max_minus_available', label: 'الحد الأقصى ناقص المتاح' },
      { value: 'min_plus_usage', label: 'الحد الأدنى زائد الاستهلاك' }
    ]
  },
  {
    key: 'inv_dye_lot_mode',
    group: 'inventory',
    label: 'اختلاف تشغيلة الصبغة',
    help: 'تنبيه بيسيب الصرف يكمل، ومنع بيوقفه لما تشغيلة الصبغة تختلف.',
    kind: 'enum',
    options: [
      { value: 'warn', label: 'تنبيه فقط' },
      { value: 'block', label: 'منع' }
    ]
  },
  {
    key: 'inv_cycle_count_days',
    group: 'inventory',
    label: 'دورة الجرد',
    help: 'كل قد إيه المفروض يتعمل جرد للأصناف.',
    kind: 'number'
  },
  {
    key: 'inv_slow_moving_days',
    group: 'inventory',
    label: 'حد الصنف بطيء الحركة',
    help: 'صنف ماتحركش خلال المدة دي بيتحسب بطيء الحركة في التقارير.',
    kind: 'number'
  },
  {
    key: 'inv_dead_stock_days',
    group: 'inventory',
    label: 'حد الصنف الراكد',
    help: 'صنف ماتحركش خلال المدة دي بيتحسب راكد.',
    kind: 'number'
  },
  {
    key: 'inv_quarantine_location_code',
    group: 'inventory',
    label: 'كود مخزن الحجر',
    help: 'كود الموقع اللي بتتحجز فيه الخامات المرفوضة.',
    kind: 'text',
    advanced: true
  },
  {
    key: 'inv_thermal_label_width_mm',
    group: 'inventory',
    label: 'عرض ليبل الباركود',
    help: 'عرض الليبل الحراري بالمليمتر لما تطبع باركود صنف.',
    kind: 'number',
    advanced: true
  },
  {
    key: 'inv_thermal_label_height_mm',
    group: 'inventory',
    label: 'طول ليبل الباركود',
    help: 'طول الليبل الحراري بالمليمتر.',
    kind: 'number',
    advanced: true
  },

  // ------------------------------------------------------------- العملاء
  {
    key: 'cus_dormant_days',
    group: 'customers',
    label: 'حد العميل غير النشط',
    help: 'عميل ماعملش حركة خلال المدة دي بيتحسب غير نشط في تقرير العملاء.',
    kind: 'number'
  },
  {
    key: 'cus_custody_alert_days',
    group: 'customers',
    label: 'تنبيه عهدة العميل',
    help: 'لو عهدة عند العميل عدت المدة دي، تظهر في التنبيهات.',
    kind: 'number'
  },
  {
    key: 'cus_payment_terms_days_list',
    group: 'customers',
    label: 'مهل السداد المتاحة',
    help: 'قيم مهلة السداد اللي تظهر في قايمة الاختيار، مفصولة بفاصلة.',
    kind: 'list'
  },
  {
    key: 'cus_tags_list',
    group: 'customers',
    label: 'تصنيفات العملاء',
    help: 'التصنيفات الجاهزة في شاشة العميل، مفصولة بفاصلة.',
    kind: 'list'
  },

  // ------------------------------------------------------------- الموارد البشرية
  {
    key: 'payroll_absence_basis',
    group: 'hr',
    label: 'أساس خصم الغياب',
    help: 'إزاي بيتحسب أجر اليوم في خصم الغياب: أيام الشهر ولا أيام العمل الفعلية.',
    kind: 'enum',
    options: [
      { value: '26', label: 'يوم (الجمعة عطلة)' },
      { value: '30', label: 'يوم' },
      { value: 'month', label: 'أيام الشهر نفسه' },
      { value: 'work', label: 'أيام العمل الفعلية' }
    ]
  },
  {
    key: 'overtime_multiplier',
    group: 'hr',
    label: 'معامل الوقت الإضافي',
    help: 'ساعة الإضافي بتتضرب في الرقم ده فوق أجر الساعة العادي.',
    kind: 'number'
  },
  {
    key: 'hr_overtime_multiplier_weekday',
    group: 'hr',
    label: 'معامل الإضافي في اليوم العادي',
    help: 'لو اتسجل، بيغلب المعامل القديم في أيام العمل العادية.',
    kind: 'number'
  },
  {
    key: 'hr_overtime_multiplier_weekend',
    group: 'hr',
    label: 'معامل الإضافي في العطلة الأسبوعية',
    help: 'معامل ساعات الإضافي في أيام العطلة الأسبوعية المحددة تحت.',
    kind: 'number'
  },
  {
    key: 'hr_overtime_multiplier_holiday',
    group: 'hr',
    label: 'معامل الإضافي في العطلة الرسمية',
    help: 'معامل ساعات الإضافي في العطلات الرسمية المسجلة في شاشة الموارد البشرية.',
    kind: 'number'
  },
  {
    key: 'hr_weekend_days',
    group: 'hr',
    label: 'أيام العطلة الأسبوعية',
    help: 'أرقام الأيام مفصولة بفاصلة: الأحد 0 والسبت 6. فاضي يعني مفيش عطلة أسبوعية.',
    kind: 'text'
  },
  {
    key: 'hr_annual_leave_days',
    group: 'hr',
    label: 'أيام الإجازة السنوية في السنة',
    help: 'المرجع: قانون العمل 12 لسنة 2003 مادة 47. الرصيد الشهري = الأيام ÷ 12.',
    kind: 'number'
  },
  {
    key: 'hr_leave_carryover_max_days',
    group: 'hr',
    label: 'أقصى رصيد إجازات بيترحّل',
    help: 'الزائد عن الرقم ده بيتصفّى آخر السنة. فاضي يعني الرصيد بيترحّل كله.',
    kind: 'number'
  },
  {
    key: 'hr_gratuity_wage_basis',
    group: 'hr',
    label: 'أجر حساب مكافأة نهاية الخدمة',
    help: 'الأجر الأساسي لوحده أو الأساسي مع البدل.',
    kind: 'enum',
    options: [
      { value: 'base', label: 'الأجر الأساسي' },
      { value: 'base_allowance', label: 'الأجر الأساسي مع البدل' }
    ]
  },
  {
    key: 'hr_gratuity_month_days',
    group: 'hr',
    label: 'أيام الشهر في أجر اليوم',
    help: 'بتستخدم في تحويل الأجر الشهري لأجر يوم لحساب المكافأة.',
    kind: 'number'
  },
  {
    key: 'hr_probation_days',
    group: 'hr',
    label: 'مدة التجربة الافتراضية',
    help: 'بتتحط تلقائيًا على ملف الموظف الجديد، وتقدر تعدلها لكل موظف.',
    kind: 'number'
  },
  {
    key: 'hr_probation_alert_days',
    group: 'hr',
    label: 'تنبيه قبل انتهاء التجربة',
    help: 'عدد الأيام اللي قبل نهاية مدة التجربة اللي يظهر فيها التنبيه. صفر يوقف التنبيه.',
    kind: 'number'
  },
  {
    key: 'hr_doc_expiry_alert_days',
    group: 'hr',
    label: 'تنبيه قبل انتهاء الإقامة أو التأمين',
    help: 'عدد الأيام اللي قبل انتهاء المستند اللي يظهر فيها التنبيه. صفر يوقف التنبيه.',
    kind: 'number'
  },
  {
    key: 'hr_absence_alert_days',
    group: 'hr',
    label: 'حد الغياب المتكرر',
    help: 'عدد أيام الغياب في الشهر اللي بعده يظهر تنبيه. صفر يوقف التنبيه.',
    kind: 'number'
  },
  {
    key: 'hr_payroll_alert_day',
    group: 'hr',
    label: 'يوم تنبيه مسير الرواتب',
    help: 'بعد اليوم ده من الشهر، لو مسير الشهر اللي فات مش مرحّل يظهر تنبيه. صفر يوقف التنبيه.',
    kind: 'number'
  },

  // ------------------------------------------------------------- المصروفات
  {
    key: 'exp_monthly_alert_egp',
    group: 'expenses',
    label: 'حد تنبيه المصروفات الشهري',
    help: 'لو مصروفات الشهر عدت المبلغ ده، يظهر تنبيه في لوحة التحكم.',
    kind: 'number'
  },

  // ------------------------------------------------------------- الأمان
  {
    key: 'auth_min_password_length',
    group: 'security',
    label: 'أقل طول لكلمة السر',
    help: 'أي كلمة سر جديدة أقصر من كده هترفض.',
    kind: 'number'
  },
  {
    key: 'auth_max_failed_attempts',
    group: 'security',
    label: 'عدد المحاولات قبل القفل',
    help: 'بعد عدد المحاولات ده الحساب بيتقفل مؤقتًا.',
    kind: 'number'
  },
  {
    key: 'auth_lockout_minutes',
    group: 'security',
    label: 'مدة قفل الحساب',
    help: 'قد إيه الحساب يفضل مقفول بعد المحاولات الفاشلة.',
    kind: 'number'
  },
  {
    key: 'session_idle_lock_minutes',
    group: 'security',
    label: 'قفل الشاشة بالخمول',
    help: 'لو مفيش استخدام للمدة دي، الشاشة تتقفل وتطلب كلمة السر. صفر معناه بدون قفل.',
    kind: 'number'
  },
  {
    key: 'backup_retention_count',
    group: 'security',
    label: 'عدد النسخ المحفوظة',
    help: 'النسخ الأقدم من العدد ده بتتشال تلقائيًا.',
    kind: 'number'
  },
  {
    key: 'backup_alert_days',
    group: 'security',
    label: 'تنبيه تأخر النسخ',
    help: 'لو عدت المدة دي من غير نسخة احتياطية، يظهر تنبيه.',
    kind: 'number'
  },
  {
    key: 'backup_secondary_folder',
    group: 'security',
    label: 'مسار نسخة ثانية',
    help: 'نسخة إضافية على فلاشة أو هارد خارجي (اختياري).',
    kind: 'text'
  },
  {
    key: 'backup_encryption_enabled',
    group: 'security',
    label: 'تشفير النسخ الاحتياطي',
    help: 'لما يتفعّل، ملف النسخة بيتكتب مشفّر.',
    kind: 'bool',
    options: [
      { value: '1', label: 'مفعّل' },
      { value: '0', label: 'متوقف' }
    ]
  },
  {
    key: 'integrity_check_interval_days',
    group: 'security',
    label: 'فحص سلامة القاعدة',
    help: 'كل قد إيه يتعمل فحص سلامة تلقائي لقاعدة البيانات.',
    kind: 'number'
  },
  {
    key: 'archive_after_months',
    group: 'security',
    label: 'أرشفة الحركات القديمة',
    help: 'الحركات الأقدم من المدة دي بتنقل للأرشيف وتفضل متاحة للعرض.',
    kind: 'number'
  },
  {
    key: 'draft_retention_days',
    group: 'security',
    label: 'الاحتفاظ بالمسودات',
    help: 'المسودات الأقدم من المدة دي بتتشال من سلة المحذوفات نهائيًا.',
    kind: 'number'
  },
  {
    key: 'license_grace_days',
    group: 'security',
    label: 'سماحية الترخيص',
    help: 'عدد الأيام اللي البرنامج بيفضل شغال فيها بعد انتهاء الترخيص.',
    kind: 'number',
    advanced: true
  },
  {
    key: 'ui_theme',
    group: 'other',
    label: 'شكل الواجهة',
    help: 'فاتح أو داكن؛ بيطبق على كل الشاشات.',
    kind: 'enum',
    options: [
      { value: 'light', label: 'فاتح' },
      { value: 'dark', label: 'داكن' }
    ]
  },
  {
    key: 'inventory_cost_method',
    group: 'inventory',
    label: 'طريقة تقييم المخزون',
    help: 'المتوسط المرجح بيخلط كل التوريدات في سعر واحد. FIFO بيصرف أقدم دفعة بسعرها، وده أدق لمصنع أسعار الخامات بتتغير عنده. التغيير بيأثر على التقييم والصرف من لحظته، والقيود المرحّلة قبل كده ما تتعدلش.',
    kind: 'enum',
    options: [
      { value: 'weighted_avg', label: 'المتوسط المرجح (الافتراضي)' },
      { value: 'fifo', label: 'الوارد أولاً صادر أولاً (FIFO)' }
    ]
  },
  {
    key: 'company_activity',
    group: 'tax',
    label: 'نشاط المنشأة',
    help: 'النشاط كما هو مكتوب في البطاقة الضريبية، مثال: تصنيع وتجهيز الملابس الجاهزة. بيطبع في إقرار ض.ق.م.',
    kind: 'text'
  }
]

/** المفاتيح اللي بتتظبط من تابات تانية (هوية المنشأة / النسخ / المستندات). */
export const SETTINGS_OWNED_ELSEWHERE = new Set([
  'company_name',
  'company_address',
  'company_phone',
  'company_tax_id',
  'company_commercial_reg',
  'print_footer_note',
  'company_logo_data_url',
  'backup_folder',
  'document_hidden_sections'
])

/** كل الإعدادات: العامة + إعدادات الأقسام. */
export const SETTING_DEFS: SettingDef[] = [...BASE_DEFS, ...DEPARTMENT_DEFS]

const DEFS_BY_KEY = new Map(SETTING_DEFS.map((d) => [d.key, d]))

export function settingDef(key: string): SettingDef | undefined {
  return DEFS_BY_KEY.get(key)
}

/** مجموعات الأقسام اللي فعلًا فيها إعدادات، بترتيب الكتالوج. */
export function groupsWithDefs(keys: Set<string>): SettingGroup[] {
  const used = new Set<string>()
  for (const key of keys) used.add(settingDef(key)?.group ?? 'other')
  return SETTING_GROUPS.filter((g) => used.has(g.id))
}
