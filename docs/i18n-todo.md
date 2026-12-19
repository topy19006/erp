# خطة استخراج النصوص إلى مفاتيح ترجمة (i18n)

إجمالي ملفات الواجهة التي تحتوي نصوصاً عربية مكتوبة مباشرة: **45** ملفاً.

## الشاشات المستخرجة في هذا الفرع (١٠ شاشات)

| الشاشة | الملف | ملاحظة |
|--------|-------|--------|
| أوامر القص والنقش | `features/lc/LcOrdersTab.tsx` | كل النصوص + حالات الأمر |
| التسعير وعروض الأسعار | `features/lc/LcPricingQuotationsTab.tsx` | + رسائل النجاح |
| حاسبة القص والنقش | `features/lc/LcPage.tsx` | |
| أرضية المصنع والمعايرة | `features/lc/LcShopFloorTab.tsx` | |
| ماكينات/خامات/بواقي القص | `features/lc/LcMasterTabs.tsx` | |
| دليل الأصناف | `features/inventory/Inv2PartATab.tsx` | |
| الماسح والجرد وكارت الصنف | `features/inventory/Inv2PartBTab.tsx` | |
| الموظفون ومسيّر الرواتب | `features/hr/HrPage.tsx` | |
| التحليلات والورديات | `features/hr/HrAnalyticsTab.tsx` | |
| السلف والإجازات والمكافآت | `features/hr/HrLeavesLoansTab.tsx` | |
| الإعدادات | `features/settings/SettingsPage.tsx` | |

## ما تم إنجازه في هذا الفرع

- إضافة `src/renderer/src/locales/en.ts` (الإنجليزية) وتسجيلها في `i18n.ts` مع `fallbackLng: 'ar'`.
- تغطية الإنجليزية الآن: `common`, `errors`, `navGroups`, `shell`, `settings`. أي مفتاح غير مترجم بعد يظهر بالعربية بدل أن يظهر كمفتاح خام.
- إضافة كتالوج رسائل الأخطاء `errors.*` (عربي + إنجليزي) وربطه بشاشة الإعدادات.
- إضافة مفتاحين مشتركين: `common.selectPlaceholder` و `silkscreen.selectInkRequired`.

## TODO — الملفات المتبقية (بالترتيب حسب حجم النصوص)

| # | الملف | عدد النصوص | الحالة |
|---|-------|-----------|--------|
| 1 | `src/renderer/src/features/dev/UiGalleryPage.tsx` | 107 | لم يُستخرج |
| 2 | `src/renderer/src/features/expenses/ExpensesPage.tsx` | 67 | لم يُستخرج |
| 3 | `src/renderer/src/features/customers/CustomersPage.tsx` | 64 | لم يُستخرج |
| 4 | `src/renderer/src/features/customers/Customer360View.tsx` | 62 | لم يُستخرج |
| 5 | `src/renderer/src/features/inventory/Inv2PartATab.tsx` | 57 | لم يُستخرج |
| 6 | `src/renderer/src/features/hr/HrLeavesLoansTab.tsx` | 51 | لم يُستخرج |
| 7 | `src/renderer/src/features/lc/LcOrdersTab.tsx` | 44 | لم يُستخرج |
| 8 | `src/renderer/src/features/inventory/Inv2PartBTab.tsx` | 44 | لم يُستخرج |
| 9 | `src/renderer/src/features/lc/LcPricingQuotationsTab.tsx` | 40 | لم يُستخرج |
| 10 | `src/renderer/src/features/lc/LcShopFloorTab.tsx` | 38 | لم يُستخرج |
| 11 | `src/renderer/src/features/reports/UnifiedExecutiveTab.tsx` | 32 | لم يُستخرج |
| 12 | `src/renderer/src/features/users/UsersPage.tsx` | 29 | لم يُستخرج |
| 13 | `src/renderer/src/features/accounting/AccPartBTab.tsx` | 28 | لم يُستخرج |
| 14 | `src/renderer/src/features/settings/SettingsPage.tsx` | 27 | لم يُستخرج |
| 15 | `src/renderer/src/features/hr/HrPage.tsx` | 27 | لم يُستخرج |
| 16 | `src/renderer/src/features/accounting/AccPartATab.tsx` | 26 | لم يُستخرج |
| 17 | `src/renderer/src/features/lc/LcMasterTabs.tsx` | 24 | لم يُستخرج |
| 18 | `src/renderer/src/features/dtf/DtfShopFloorTab.tsx` | 22 | لم يُستخرج |
| 19 | `src/renderer/src/features/sewing/SewingPipelineBatchSection.tsx` | 21 | لم يُستخرج |
| 20 | `src/renderer/src/features/dtf/DtfPricingQuotationsTab.tsx` | 21 | لم يُستخرج |
| 21 | `src/renderer/src/features/hr/HrAnalyticsTab.tsx` | 20 | لم يُستخرج |
| 22 | `src/renderer/src/components/shared/ProfitBreakEvenCard.tsx` | 20 | لم يُستخرج |
| 23 | `src/renderer/src/features/dtf/DtfMasterTabs.tsx` | 19 | لم يُستخرج |
| 24 | `src/renderer/src/features/lc/LcPage.tsx` | 18 | لم يُستخرج |
| 25 | `src/renderer/src/features/silkscreen/SilkSettlementModal.tsx` | 17 | لم يُستخرج |
| 26 | `src/renderer/src/features/settings/SystemHealthBackupTab.tsx` | 16 | لم يُستخرج |
| 27 | `src/renderer/src/features/settings/SystemAuditTab.tsx` | 16 | لم يُستخرج |
| 28 | `src/renderer/src/features/silkscreen/SilkScreenShopFloorTab.tsx` | 11 | لم يُستخرج |
| 29 | `src/renderer/src/features/lc/LcReportsTab.tsx` | 11 | لم يُستخرج |
| 30 | `src/renderer/src/features/dtf/DtfReportsTab.tsx` | 10 | لم يُستخرج |
| 31 | `src/renderer/src/features/dtf/DtfOrdersTab.tsx` | 10 | لم يُستخرج |
| 32 | `src/renderer/src/features/customers/CustomerReportsTab.tsx` | 9 | لم يُستخرج |
| 33 | `src/renderer/src/features/silkscreen/SilkScreenOrdersTab.tsx` | 8 | لم يُستخرج |
| 34 | `src/renderer/src/features/silkscreen/SilkScreenMasterTabs.tsx` | 7 | لم يُستخرج |
| 35 | `src/renderer/src/features/silkscreen/SilkScreenPage.tsx` | 6 | لم يُستخرج |
| 36 | `src/renderer/src/features/dtf/DtfPage.tsx` | 5 | لم يُستخرج |
| 37 | `src/renderer/src/features/inventory/InventoryPage.tsx` | 3 | لم يُستخرج |
| 38 | `src/renderer/src/features/silkscreen/CostCurveChart.tsx` | 2 | لم يُستخرج |
| 39 | `src/renderer/src/features/sewing/SewingShopFloorPanel.tsx` | 2 | لم يُستخرج |
| 40 | `src/renderer/src/features/sewing/SewingPage.tsx` | 2 | لم يُستخرج |
| 41 | `src/renderer/src/features/accounting/AccountingPage.tsx` | 2 | لم يُستخرج |
| 42 | `src/renderer/src/features/lc/LcCostCurveChart.tsx` | 1 | لم يُستخرج |
| 43 | `src/renderer/src/features/dtf/DtfCostCurveChart.tsx` | 1 | لم يُستخرج |
| 44 | `src/renderer/src/features/auth/LoginPage.tsx` | 1 | لم يُستخرج |
| 45 | `src/renderer/src/components/ui/FormControls.tsx` | 1 | لم يُستخرج |

## الترتيب المقترح للعمل القادم

1. الشاشات اليومية: `InventoryPage`, `HrPage`, `AccountingPage`, `SewingPage`, `SettingsPage`.
2. شاشات التسعير: `SilkScreenPage`, `DtfPage`, `LcPage`.
3. بقية الشاشات والمكوّنات المشتركة (`AppShell`, `CommandPalette`).

## طريقة العمل لكل ملف

1. أضف القسم في `ar.ts` بنفس نمط الأقسام الموجودة (`inventory.*`, `hr.*` ...).
2. أضف الترجمة الإنجليزية في `en.ts` بنفس المفاتيح.
3. استبدل النص المباشر بـ `t('section.key')` وتأكد أن `npm run typecheck` و`npm test` يعدّون.
