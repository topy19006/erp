import type { SettingDef, SettingOption } from './settingsCatalog'

/** إعدادات الأقسام: كل قسم له معاملاته الخاصة في التكلفة والتشغيل. */

const ROUNDING: SettingOption[] = [
  { value: 'job_total_first', label: 'تقريب إجمالي الأمر' },
  { value: 'per_unit_first', label: 'تقريب سعر الوحدة' }
]

const YES_NO: SettingOption[] = [
  { value: 'true', label: 'مفعّل' },
  { value: 'false', label: 'متوقف' }
]

export const DEPARTMENT_DEFS: SettingDef[] = [
  // ------------------------------------------------------------ السلك سكرين
  { key: 'silk_labor_rate_per_hour_egp', group: 'silk', label: 'أجر ساعة الطباعة', help: 'أجر العامل في الساعة اللي التكلفة بتتحسب عليه.', kind: 'number' },
  { key: 'silk_shift_hours', group: 'silk', label: 'ساعات الوردية', help: 'عدد ساعات وردية قسم السلك.', kind: 'number' },
  { key: 'silk_defect_rate_pct', group: 'silk', label: 'نسبة العيب المتوقعة', help: 'بتتضاف على الكمية المطلوبة كاحتياطي للطباعة التانية.', kind: 'number' },
  { key: 'silk_ink_loss_pct', group: 'silk', label: 'فقد الحبر', help: 'نسبة الحبر اللي بتضيع في التحضير والتنظيف.', kind: 'number' },
  { key: 'silk_fixed_ink_per_screen_g', group: 'silk', label: 'حبر ثابت لكل شبلونة', help: 'جرامات حبر بتتخصم لكل شبلونة بغض النظر عن الكمية.', kind: 'number' },
  { key: 'silk_ink_price_per_kg', group: 'silk', label: 'سعر كيلو الحبر', help: 'سعر الكيلو اللي تكلفة الحبر بتتحسب عليه.', kind: 'number' },
  { key: 'silk_screen_setup_egp', group: 'silk', label: 'تكلفة تجهيز الشبلونة', help: 'تكلفة الشبلونة الواحدة (حرير + تحميض + تجهيز).', kind: 'number' },
  { key: 'silk_screen_planned_reuses', group: 'silk', label: 'عدد مرات استخدام الشبلونة', help: 'الشبلونة بتتوزع تكلفتها على العدد ده من الأوامر.', kind: 'number' },
  {
    key: 'silk_screen_amortization_mode',
    group: 'silk',
    label: 'طريقة تحميل تكلفة الشبلونة',
    help: 'على الأمر كله ولا على كل قطعة.',
    kind: 'enum',
    options: [
      { value: 'per_job', label: 'على الأمر' },
      { value: 'per_piece', label: 'على القطعة' }
    ]
  },
  { key: 'silk_reclaim_cost_per_screen_egp', group: 'silk', label: 'تكلفة غسيل الشبلونة', help: 'تكلفة استرجاع الشبلونة لاستخدامها تاني.', kind: 'number' },
  { key: 'silk_finishing_minutes_per_piece', group: 'silk', label: 'دقايق التشطيب للقطعة', help: 'وقت الكوي والتغليف لكل قطعة.', kind: 'number' },
  { key: 'silk_default_curing_temp_c', group: 'silk', label: 'حرارة التجفيف', help: 'حرارة الفرن الافتراضية اللي بتتطبع في كارت التشغيل.', kind: 'number' },
  { key: 'silk_default_curing_time_sec', group: 'silk', label: 'زمن التجفيف', help: 'مدة مرور القطعة في الفرن بالثواني.', kind: 'number' },
  { key: 'silk_default_squeegee_notes', group: 'silk', label: 'ملاحظات السكويجي', help: 'نص ثابت بيظهر في كارت الأمر (ضغط، زاوية...).', kind: 'text' },
  { key: 'silk_screen_waste_pct', group: 'silk', label: 'هالك الشبلونات', help: 'نسبة شبلونات بتتلف في التحضير.', kind: 'number' },
  { key: 'silk_special_ink_surcharge_pct', group: 'silk', label: 'زيادة الأحبار الخاصة', help: 'نسبة بتتضاف لو الأمر فيه حبر خاص (باف، ميتاليك...).', kind: 'number' },
  { key: 'silk_rush_surcharge_pct', group: 'silk', label: 'زيادة الاستعجال', help: 'نسبة بتتضاف على سعر الأمر المستعجل.', kind: 'number' },
  { key: 'silk_over_issue_threshold_pct', group: 'silk', label: 'حد الصرف الزيادة', help: 'نسبة صرف خامات زيادة عن المخطط قبل ما تتحول لتحقيق.', kind: 'number' },
  { key: 'silk_customer_blank_tolerance_pct', group: 'silk', label: 'سماحية تيشيرتات العميل', help: 'نسبة التيشيرتات الناقصة المقبولة من توريد العميل.', kind: 'number' },
  { key: 'silk_variance_green_pct', group: 'silk', label: 'حد الفرق الأخضر', help: 'فرق تكلفة أقل من النسبة دي بيتعلم أخضر.', kind: 'number' },
  { key: 'silk_variance_orange_pct', group: 'silk', label: 'حد الفرق البرتقالي', help: 'فرق تكلفة لحد النسبة دي بيتعلم برتقالي، وأكبر منها أحمر.', kind: 'number' },
  { key: 'silk_print_default_copies', group: 'silk', label: 'عدد نسخ الطباعة', help: 'نسخ كارت الأمر اللي بتتطبع افتراضيًا.', kind: 'number' },
  { key: 'silk_print_show_customer_name', group: 'silk', label: 'اسم العميل في الكارت', help: 'إظهار اسم العميل في كارت الأمر المطبوع.', kind: 'bool', options: YES_NO },
  { key: 'silk_require_print_sheet_fields', group: 'silk', label: 'إلزام حقول ورقة الطباعة', help: 'لازم كل حقول ورقة الطباعة تتكتب قبل بدء الأمر.', kind: 'bool', options: YES_NO },
  { key: 'silk_cost_curve_breakpoints', group: 'silk', label: 'نقاط منحنى التكلفة', help: 'الكميات اللي منحنى التكلفة بيتحسب عندها، مفصولة بفاصلة.', kind: 'list' },
  { key: 'silk_rounding_policy', group: 'silk', label: 'تقريب سعر السلك', help: 'التقريب على إجمالي الأمر ولا على سعر القطعة.', kind: 'enum', options: [{ value: 'job_total_first', label: 'تقريب إجمالي الأمر' }, { value: 'per_piece_first', label: 'تقريب سعر القطعة' }] },

  // ------------------------------------------------------------------ DTF
  { key: 'dtf_labor_rate_per_hour_egp', group: 'dtf', label: 'أجر ساعة التشغيل', help: 'أجر العامل في الساعة لتكلفة الـDTF.', kind: 'number' },
  { key: 'dtf_film_price_per_m', group: 'dtf', label: 'سعر متر الفيلم', help: 'سعر متر الفيلم اللي التكلفة بتتحسب عليه.', kind: 'number' },
  { key: 'dtf_powder_price_per_kg', group: 'dtf', label: 'سعر كيلو البودر', help: 'سعر كيلو البودر اللاصق.', kind: 'number' },
  {
    key: 'dtf_powder_basis',
    group: 'dtf',
    label: 'أساس حساب البودر',
    help: 'البودر بيتحسب على مساحة التصميم المطبوع ولا على مساحة الفيلم.',
    kind: 'enum',
    options: [
      { value: 'printed_area', label: 'مساحة التصميم' },
      { value: 'film_area', label: 'مساحة الفيلم' }
    ]
  },
  { key: 'dtf_roll_width_cm', group: 'dtf', label: 'عرض رول الفيلم', help: 'عرض الرول بالسنتيمتر؛ بيحدد أقصى عرض للتصميم.', kind: 'number' },
  { key: 'dtf_max_sheet_length_m', group: 'dtf', label: 'أقصى طول لشيت الطباعة', help: 'أطول شيت ممكن يتطبع في رفعة واحدة.', kind: 'number' },
  { key: 'dtf_side_margin_cm', group: 'dtf', label: 'هامش الجنب', help: 'مساحة فاضية على جنب الشيت بتتحسب ضمن الفيلم.', kind: 'number' },
  { key: 'dtf_top_bottom_margin_cm', group: 'dtf', label: 'هامش فوق وتحت', help: 'مساحة فاضية أعلى وأسفل الشيت.', kind: 'number' },
  { key: 'dtf_design_gap_cm', group: 'dtf', label: 'المسافة بين التصميمات', help: 'المسافة الفاصلة بين التصميمات على نفس الشيت.', kind: 'number' },
  { key: 'dtf_default_press_temp_c', group: 'dtf', label: 'حرارة المكبس', help: 'حرارة المكبس الافتراضية بالدرجة.', kind: 'number' },
  { key: 'dtf_default_press_seconds', group: 'dtf', label: 'زمن الكبس', help: 'مدة الكبس بالثواني.', kind: 'number' },
  { key: 'dtf_default_press_pressure', group: 'dtf', label: 'ضغط المكبس', help: 'وصف الضغط الافتراضي اللي بيظهر في كارت التشغيل.', kind: 'text' },
  { key: 'dtf_handling_min_per_sheet', group: 'dtf', label: 'وقت تجهيز الشيت', help: 'دقايق تحضير الشيت قبل الطباعة.', kind: 'number' },
  { key: 'dtf_handling_min_per_piece', group: 'dtf', label: 'وقت المناولة للقطعة', help: 'دقايق مناولة كل قطعة بعد الطباعة.', kind: 'number' },
  { key: 'dtf_defect_rate_pct', group: 'dtf', label: 'نسبة العيب المتوقعة', help: 'احتياطي طباعة إضافي لتغطية العيوب.', kind: 'number' },
  { key: 'dtf_waste_pct', group: 'dtf', label: 'نسبة هالك الفيلم', help: 'فيلم بيضيع في القص والتجهيز.', kind: 'number' },
  { key: 'dtf_maint_interval_meters', group: 'dtf', label: 'صيانة كل كام متر', help: 'بعد العدد ده من الأمتار يظهر تنبيه صيانة.', kind: 'number' },
  { key: 'dtf_setup_artwork_fee_egp', group: 'dtf', label: 'رسم تجهيز التصميم', help: 'مبلغ ثابت على كل أمر جديد لتحضير الملف.', kind: 'number' },
  { key: 'dtf_min_order_charge_egp', group: 'dtf', label: 'أقل قيمة للأمر', help: 'أقل مبلغ بيتحسب على أمر DTF مهما كانت الكمية.', kind: 'number' },
  { key: 'dtf_min_margin_pct', group: 'dtf', label: 'أقل هامش ربح', help: 'أقل هامش مسموح لعروض الـDTF.', kind: 'number' },
  { key: 'dtf_target_margin_pct', group: 'dtf', label: 'هامش الربح المستهدف', help: 'الهامش اللي السعر المقترح بيتحسب عليه.', kind: 'number' },
  { key: 'dtf_rush_surcharge_pct', group: 'dtf', label: 'زيادة الاستعجال', help: 'نسبة على الأوامر المستعجلة.', kind: 'number' },
  { key: 'dtf_special_film_surcharge_pct', group: 'dtf', label: 'زيادة الفيلم الخاص', help: 'نسبة على الأوامر اللي بتستخدم فيلم خاص.', kind: 'number' },
  { key: 'dtf_over_issue_threshold_pct', group: 'dtf', label: 'حد الصرف الزيادة', help: 'نسبة الصرف الزيادة قبل ما تتحول لتحقيق.', kind: 'number' },
  { key: 'dtf_customer_blank_tolerance_pct', group: 'dtf', label: 'سماحية تيشيرتات العميل', help: 'نسبة النقص المقبولة في توريد العميل.', kind: 'number' },
  { key: 'dtf_variance_green_pct', group: 'dtf', label: 'حد الفرق الأخضر', help: 'فرق تكلفة أقل من النسبة دي بيتعلم أخضر.', kind: 'number' },
  { key: 'dtf_variance_orange_pct', group: 'dtf', label: 'حد الفرق البرتقالي', help: 'فرق التكلفة لحد النسبة دي برتقالي، وأكبر منها أحمر.', kind: 'number' },
  { key: 'dtf_allow_multi_order_sheet', group: 'dtf', label: 'أوامر متعددة على شيت واحد', help: 'السماح بتجميع أوامر أكتر من عميل على نفس الشيت.', kind: 'bool', options: YES_NO },
  { key: 'dtf_require_print_sheet_fields', group: 'dtf', label: 'إلزام حقول ورقة الطباعة', help: 'لازم حقول ورقة الطباعة تتكتب قبل بدء الأمر.', kind: 'bool', options: YES_NO },
  { key: 'dtf_cost_curve_breakpoints_m', group: 'dtf', label: 'نقاط منحنى التكلفة', help: 'الأمتار اللي منحنى التكلفة بيتحسب عندها، مفصولة بفاصلة.', kind: 'list' },
  { key: 'dtf_rounding_policy', group: 'dtf', label: 'تقريب سعر الـDTF', help: 'التقريب على إجمالي الأمر ولا على سعر الوحدة.', kind: 'enum', options: ROUNDING },

  // -------------------------------------------------------- القص والنقش
  { key: 'lc_labor_rate_per_hour_egp', group: 'laser', label: 'أجر ساعة التشغيل', help: 'أجر العامل في الساعة لتكلفة القص.', kind: 'number' },
  { key: 'lc_setup_minutes', group: 'laser', label: 'وقت التجهيز', help: 'دقايق تجهيز الماكينة لكل أمر.', kind: 'number' },
  { key: 'lc_setup_file_fee_egp', group: 'laser', label: 'رسم تجهيز الملف', help: 'مبلغ ثابت لتحضير ملف القص.', kind: 'number' },
  { key: 'lc_defect_rate_pct', group: 'laser', label: 'نسبة العيب المتوقعة', help: 'احتياطي إضافي لتغطية القطع التالفة.', kind: 'number' },
  { key: 'lc_plotter_travel_factor', group: 'laser', label: 'معامل حركة الكتر', help: 'زمن إضافي لحركة الرأس في الكتر بلوتر (نسبة من زمن القص).', kind: 'number' },
  { key: 'lc_tube_alert_hours', group: 'laser', label: 'عمر تيوب الليزر', help: 'عدد ساعات التشغيل قبل تنبيه تغيير التيوب.', kind: 'number' },
  { key: 'lc_lens_alert_hours', group: 'laser', label: 'تنظيف العدسة كل', help: 'عدد ساعات التشغيل قبل تنبيه تنظيف العدسة.', kind: 'number' },
  { key: 'lc_blade_alert_meters', group: 'laser', label: 'عمر السكينة', help: 'عدد الأمتار قبل تنبيه تغيير سكينة الكتر.', kind: 'number' },
  { key: 'lc_min_remnant_cm2', group: 'laser', label: 'أقل مساحة للبواقي', help: 'أي بواقي أقل من المساحة دي بتتشال من الرصيد.', kind: 'number' },
  { key: 'lc_remnant_credit_pct', group: 'laser', label: 'قيمة البواقي', help: 'نسبة من سعر الخامة بترجع كقيمة للبواقي المحفوظة.', kind: 'number' },
  { key: 'lc_try_offcuts_first', group: 'laser', label: 'استخدام البواقي الأول', help: 'النظام يقترح البواقي المتاحة قبل الخام الجديد.', kind: 'bool', options: YES_NO },
  { key: 'lc_min_order_charge_egp', group: 'laser', label: 'أقل قيمة للأمر', help: 'أقل مبلغ بيتحسب على أمر قص.', kind: 'number' },
  { key: 'lc_min_margin_pct', group: 'laser', label: 'أقل هامش ربح', help: 'أقل هامش مسموح لعروض القص.', kind: 'number' },
  { key: 'lc_target_margin_pct', group: 'laser', label: 'هامش الربح المستهدف', help: 'الهامش اللي السعر المقترح بيتحسب عليه.', kind: 'number' },
  { key: 'lc_rush_surcharge_pct', group: 'laser', label: 'زيادة الاستعجال', help: 'نسبة على الأوامر المستعجلة.', kind: 'number' },
  { key: 'lc_special_material_surcharge_pct', group: 'laser', label: 'زيادة الخامة الخاصة', help: 'نسبة على الأوامر اللي بتستخدم خامة خاصة.', kind: 'number' },
  { key: 'lc_thick_material_surcharge_pct', group: 'laser', label: 'زيادة الخامة السميكة', help: 'نسبة على الخامات اللي محتاجة تمريرات زيادة.', kind: 'number' },
  { key: 'lc_over_issue_threshold_pct', group: 'laser', label: 'حد الصرف الزيادة', help: 'نسبة الصرف الزيادة قبل ما تتحول لتحقيق.', kind: 'number' },
  { key: 'lc_customer_blank_tolerance_pct', group: 'laser', label: 'سماحية توريد العميل', help: 'نسبة النقص المقبولة في توريد العميل.', kind: 'number' },
  { key: 'lc_variance_green_pct', group: 'laser', label: 'حد الفرق الأخضر', help: 'فرق تكلفة أقل من النسبة دي بيتعلم أخضر.', kind: 'number' },
  { key: 'lc_variance_orange_pct', group: 'laser', label: 'حد الفرق البرتقالي', help: 'فرق التكلفة لحد النسبة دي برتقالي، وأكبر منها أحمر.', kind: 'number' },
  { key: 'lc_allow_multi_order_sheet', group: 'laser', label: 'أوامر متعددة على لوح واحد', help: 'السماح بتجميع أوامر على نفس لوح الخامة.', kind: 'bool', options: YES_NO },
  { key: 'lc_require_print_sheet_fields', group: 'laser', label: 'إلزام حقول ورقة التشغيل', help: 'لازم حقول ورقة التشغيل تتكتب قبل بدء الأمر.', kind: 'bool', options: YES_NO },
  { key: 'lc_cost_curve_breakpoints', group: 'laser', label: 'نقاط منحنى التكلفة', help: 'أعداد القطع اللي منحنى التكلفة بيتحسب عندها، مفصولة بفاصلة.', kind: 'list' },
  { key: 'lc_rounding_policy', group: 'laser', label: 'تقريب سعر القص', help: 'التقريب على إجمالي الأمر ولا على سعر الوحدة.', kind: 'enum', options: ROUNDING },

  // ------------------------------------------------------------- الخياطة
  { key: 'sewing_shift_hours', group: 'sewing', label: 'ساعات الوردية', help: 'عدد ساعات وردية الخياطة.', kind: 'number' },
  { key: 'sewing_efficiency_pct', group: 'sewing', label: 'كفاءة التشغيل المتوقعة', help: 'الكفاءة اللي زمن القطعة المعياري بيتقسم عليها.', kind: 'number' },
  { key: 'sewing_sam_rate_basic', group: 'sewing', label: 'سعر دقيقة (عامل أساسي)', help: 'سعر الدقيقة لدرجة العامل الأساسي.', kind: 'number' },
  { key: 'sewing_sam_rate_skilled', group: 'sewing', label: 'سعر دقيقة (ماهر)', help: 'سعر الدقيقة للعامل الماهر.', kind: 'number' },
  { key: 'sewing_sam_rate_master', group: 'sewing', label: 'سعر دقيقة (معلم)', help: 'سعر الدقيقة للمعلم.', kind: 'number' },
  { key: 'sewing_overhead_value', group: 'sewing', label: 'قيمة التحميل', help: 'قيمة التكاليف غير المباشرة (بتتفسر حسب طريقة التحميل).', kind: 'number' },
  { key: 'sewing_waste_pct', group: 'sewing', label: 'نسبة الهالك', help: 'هالك القماش في القص والخياطة.', kind: 'number' },
  { key: 'sewing_defect_threshold_pct', group: 'sewing', label: 'حد العيب المسموح', help: 'نسبة القطع المعيبة اللي بعدها يتعمل تحقيق.', kind: 'number' },
  { key: 'sewing_over_cut_tolerance_pct', group: 'sewing', label: 'سماحية القص الزيادة', help: 'نسبة القص الزيادة عن المطلوب المقبولة.', kind: 'number' },
  { key: 'sewing_over_bom_threshold_pct', group: 'sewing', label: 'حد الصرف فوق المقايسة', help: 'نسبة الصرف الزيادة عن مقايسة الخامات قبل التحقيق.', kind: 'number' },
  {
    key: 'sewing_labor_method',
    group: 'sewing',
    label: 'طريقة حساب الأجر',
    help: 'زمن معياري (SAM) ولا سعر قطعة ثابت.',
    kind: 'enum',
    options: [
      { value: 'sam', label: 'زمن معياري (SAM)' },
      { value: 'piece_rate', label: 'سعر قطعة' }
    ]
  },
  {
    key: 'sewing_overhead_method',
    group: 'sewing',
    label: 'طريقة تحميل التكاليف غير المباشرة',
    help: 'مبلغ ثابت على القطعة ولا نسبة من الأجر.',
    kind: 'enum',
    options: [
      { value: 'per_piece', label: 'مبلغ على القطعة' },
      { value: 'pct_of_labor', label: 'نسبة من الأجر' }
    ]
  },
  {
    key: 'sewing_waste_method',
    group: 'sewing',
    label: 'طريقة حساب الهالك',
    help: 'إضافة نسبة على المطلوب ولا خصم من الناتج الصافي.',
    kind: 'enum',
    options: [
      { value: 'additive', label: 'إضافة على المطلوب' },
      { value: 'gross_yield', label: 'خصم من الناتج' }
    ]
  }
]
