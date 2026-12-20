/**
 * تكلفة أمر التشغيل الموثوقة.
 *
 * المشكلة اللي الملف ده بيحلها: تقارير الربحية والنظرة المالية كانت بتقرأ
 * `production_orders.actual_cost_int` و`estimated_cost_int` مباشرة. الأوامر اللي
 * بتتعمل من مسارات مختلفة (أو من غير محرك تكلفة) بتسيب العمودين صفر، فالتقرير
 * بيطلع إيراد بتكلفة ٠٠٠.٠ — وده خطر حقيقي على التسعير.
 *
 * الحل: سلّم مصادر بالترتيب من الأدق للأقل:
 *   1. التكلفة الفعلية المسجلة على الأمر.
 *   2. بنود تكلفة الأمر الفعلية (order_cost_lines.actual_int).
 *   3. صرف الخامات الفعلية على الأمر (production_material_issue_lines.actual_cost_int).
 *   4. أجور التذاكر الزمنية الفعلية (production_time_tickets.labor_cost_int).
 *   5. التكلفة المقدّرة على الأمر.
 *   6. بنود تكلفة الأمر المقدّرة (order_cost_lines.estimated_int).
 *   7. صفر — والتقرير لازم يعرض إن التكلفة غير مسجلة بدل ما يعتبرها صفر حقيقي.
 *
 * الدالة بترجع تعبير SQL جاهز يستخدمه أي تقرير مع alias اسمه `po`.
 */

export type OrderCostSource =
  | 'actual'
  | 'actual_lines'
  | 'actual_materials'
  | 'actual_labor'
  | 'estimated'
  | 'estimated_lines'
  | 'none'

const ACTUAL_LINES_SQL = `(SELECT COALESCE(SUM(l.actual_int), 0) FROM order_cost_lines l WHERE l.production_order_id = po.id)`

const ACTUAL_MATERIALS_SQL = `(SELECT COALESCE(SUM(il.actual_cost_int), 0)
    FROM production_material_issue_lines il
    JOIN production_material_issues mi ON mi.id = il.issue_id
   WHERE mi.production_order_id = po.id
     AND mi.status = 'posted'
     AND il.owner_type = 'own')`

const ACTUAL_LABOR_SQL = `(SELECT COALESCE(SUM(t.labor_cost_int), 0)
    FROM production_time_tickets t
   WHERE t.production_order_id = po.id)`

const ESTIMATED_LINES_SQL = `(SELECT COALESCE(SUM(l.estimated_int), 0) FROM order_cost_lines l WHERE l.production_order_id = po.id)`

/** تعبير تكلفة الأمر بالترتيب: فعلي ثم مستندات فعلية ثم تقديري. */
export const ORDER_COST_SQL = `CASE
    WHEN po.actual_cost_int > 0 THEN po.actual_cost_int
    WHEN ${ACTUAL_LINES_SQL} > 0 THEN ${ACTUAL_LINES_SQL}
    WHEN ${ACTUAL_MATERIALS_SQL} > 0 THEN ${ACTUAL_MATERIALS_SQL}
    WHEN ${ACTUAL_LABOR_SQL} > 0 THEN ${ACTUAL_LABOR_SQL}
    WHEN po.estimated_cost_int > 0 THEN po.estimated_cost_int
    WHEN ${ESTIMATED_LINES_SQL} > 0 THEN ${ESTIMATED_LINES_SQL}
    ELSE 0
  END`

/** مصدر التكلفة المستخدم في كل أمر — عشان التقرير يوضّح تقديري/فعلي/غير مسجّل. */
export const ORDER_COST_SOURCE_SQL = `CASE
    WHEN po.actual_cost_int > 0 THEN 'actual'
    WHEN ${ACTUAL_LINES_SQL} > 0 THEN 'actual_lines'
    WHEN ${ACTUAL_MATERIALS_SQL} > 0 THEN 'actual_materials'
    WHEN ${ACTUAL_LABOR_SQL} > 0 THEN 'actual_labor'
    WHEN po.estimated_cost_int > 0 THEN 'estimated'
    WHEN ${ESTIMATED_LINES_SQL} > 0 THEN 'estimated_lines'
    ELSE 'none'
  END`

/** هل التكلفة دي فعلية (مسجلة من مستندات) ولا تقديرية ولا مفقودة؟ */
export function isActualCostSource(source: OrderCostSource): boolean {
  return source === 'actual' || source === 'actual_lines' || source === 'actual_materials' || source === 'actual_labor'
}
