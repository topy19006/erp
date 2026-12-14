# ALLAM Textile ERP — UI Guidelines & Design System

This document defines the UI standards, design tokens, component usage rules, accessibility requirements, print behavior, and performance conventions for the Electron + React + Tailwind renderer (`src/renderer/src`).

---

## 1. Design Tokens

All colors, surfaces, borders, shadows, and spacing must come from CSS custom properties (`src/renderer/src/index.css`) mapped in `tailwind.config.js`. Both **Light** and **Dark** themes are supported automatically via `data-theme="light" | "dark"`.

### Surfaces & Borders
| Purpose | Tailwind Class | CSS Variable |
|---|---|---|
| App canvas | `bg-background` | `--bg` |
| Card / Panel / Table surface | `bg-surface` | `--surface` |
| Subtle nested box / header | `bg-surface-subtle` | `--surface-subtle` |
| Raised popover / modal | `bg-surface-raised` | `--surface-raised` |
| Muted hover / skeleton | `bg-surface-muted` | `--surface-muted` |
| Default border | `border-border` | `--border` |
| Input / active border | `border-border-strong` | `--border-strong` |

### Text Hierarchy
| Purpose | Tailwind Class |
|---|---|
| Primary text & headings | `text-text` |
| Secondary / labels | `text-text-muted` |
| Captions / hints / metadata | `text-text-subtle` |

### Semantic Status Colors
- **Primary**: `bg-primary`, `hover:bg-primary-hover`, `text-on-primary`, `bg-primary-fixed`, `text-on-primary-fixed`
- **Success**: `text-success`, `bg-success-container`, `text-on-success-container`
- **Warning**: `text-warning`, `bg-warning-container`, `text-on-warning-container`
- **Danger**: `text-danger`, `bg-danger-container`, `text-on-danger-container`
- **Info**: `text-info`, `bg-info-container`, `text-on-info-container`

### Spacing & Typography Scale
- **Spacing**: Use Tailwind's scale (`gap-1`, `gap-2`, `gap-4`, `gap-6`) or canonical spacing tokens (`gap-space-xs` = 4px, `gap-space-sm` = 8px, `gap-space-md` = 12px, `gap-space-lg` = 16px, `gap-space-xl` = 24px).
- **Card padding**: `p-[var(--card-p)]` (adapts automatically to Comfortable vs Compact density).
- **Typography**: `text-xs` (12px), `text-sm` (13px), `text-base` (14px), `text-md` (16px), `text-lg` (20px), `text-xl` (24px), `text-2xl` (30px).
- **Tabular numbers**: Always add `tabular-nums` to numeric columns, KPIs, prices, and percentages.

---

## 2. Do / Don't Rules

| Rule | Do | Don't |
|---|---|---|
| **Colors** | Use semantic tokens (`bg-surface`, `text-text`, `text-danger`) | Hardcode hex colors (`#ffffff`, `#dc2626`) or legacy MD3 classes (`bg-surface-container-lowest`, `text-error`, `text-on-surface`) |
| **Strings** | Put all UI text in `src/renderer/src/locales/ar.ts` via `useTranslation()` | Write raw Arabic or English strings directly in JSX |
| **Buttons** | Use `<Button variant="..." size="...">` | Create raw `<button className="px-4 py-2 bg-blue-600 ...">` in feature pages |
| **Tables** | Use `<DataTable />` (`src/renderer/src/components/ui/DataTable.tsx`) | Hand-write `<table>`, `<thead>`, `<tbody>` markup |
| **KPI Cards** | Use `<KpiCard />` with `title`, `subtitle`, `value`, optional `trend` | Duplicate custom KPI `<div>` cards |
| **Page Headers** | Use `<PageHeader title="..." subtitle="..." actions={...} />` | Build custom header `<div>` blocks per page |
| **Tabs** | Use `<Tabs />` & `<TabContent />` (Radix UI) | Use raw button pairs for tab switching |
| **Forms** | Use `<Input>`, `<Select>`, `<Textarea>`, `<MoneyInput>`, `<NumberInput>` with `zod` + `react-hook-form` | Use unstyled `<input>` or bypass field labels/error states |
| **Charts** | Use `echarts` themed via CSS token reader (`src/renderer/src/lib/chartTheme.ts`) | Hardcode light-only colors in chart options |
| **Business Logic** | Keep UI components purely presentational over IPC DTOs | Modify `src/main` services or `shared/money.ts` during UI work |

---

## 3. Core Component Usage

- **`PageHeader`** (`components/ui/PageHeader.tsx`): Top of every page. Accepts `title`, optional `subtitle`, `breadcrumbs`, and `actions`.
- **`KpiCard`** (`components/ui/Feedback.tsx`): Displays a metric with optional `unit`, `icon`, `accentClass`, and `trend` (`up` | `down` | `neutral`).
- **`DataTable`** (`components/ui/DataTable.tsx`): Powered by `@tanstack/react-table` and `@tanstack/react-virtual`.
  - Built-in search (`type="search"`), column visibility toggle, sorting (`aria-sort`), row selection, loading skeleton, empty state, and error retry state.
  - **Auto-virtualization**: Automatically switches to virtualized scrolling when `rows.length > virtualThreshold` (default `500`), rendering only visible rows inside a `max-h-[540px]` scroll container with `MemoTableRow`.
  - Toolbar and pagination carry `.no-print`.
- **`Modal` & `Drawer` & `ConfirmDialog`** (`components/ui/Modal.tsx`): Built on `@radix-ui/react-dialog` with focus trapping, `Esc` to close, and proper `aria` roles.
- **`Tabs` & `TabContent`** (`components/ui/Tabs.tsx`): Built on `@radix-ui/react-tabs` with `dir="rtl"` and keyboard arrow navigation.
- **`EmptyState` & `ErrorState` & `PageSkeleton`** (`components/ui/Feedback.tsx`): Use for all async query states (`isLoading`, `isError`, empty array).

---

## 4. Accessibility, Layout, Print & Performance

1. **Accessibility**:
   - Skip-to-content link (`#main-content`) in `AppShell`.
   - Every icon-only button must have an `aria-label`.
   - Every form control must have a `<label htmlFor>` (handled automatically by `FieldWrapper`).
   - Command palette uses `role="listbox"` / `role="option"` + `aria-selected`.
   - Verify contrast in both Light and Dark themes (e.g., `--text-subtle` meets WCAG AA).
2. **Responsive Desktop Viewports (`1366x768` and `1920x1080`)**:
   - Main content container uses `min-w-0 max-w-full overflow-x-hidden` so the page never scrolls horizontally.
   - Wide tables scroll inside DataTable's own `overflow-x-auto` container.
3. **Print (`@media print` in `index.css`)**:
   - `@page { size: A4; margin: 12mm; }`
   - Shell chrome (`header`, `aside`, `footer`, `nav`, `.no-print`, `[data-print-hide='true']`) is hidden automatically.
   - `.print-reset-pad` clears sidebar offset padding on `<main>`.
   - `thead { display: table-header-group; }` repeats table headers across pages, and `tr` / `.print-avoid-break` avoid mid-row page breaks.
4. **Performance**:
   - `DataTable` virtualizes >500 rows via `@tanstack/react-virtual` and memoizes rows with `React.memo`.

---

## 5. قائمة التحقق اليدوية لواجهة المستخدم (Manual UI QA Checklist)

استخدم هذه القائمة قبل اعتماد أي إصدار أو شاشة جديدة:

### أ. التخطيط والاستجابة (1366×768 و 1920×1080)
- [ ] فتح جميع الصفحات على دقة `1366×768` والتأكد من عدم وجود شريط تمرير أفقي (`Horizontal Scroll`) للصفحة بالكامل.
- [ ] التأكد من أن الجداول العريضة تتمرر أفقياً داخل حاويتها فقط دون كسر عرض الصفحة.
- [ ] التحقق من طيّ القائمة الجانبية (Sidebar) إلى وضع الأيقونات فقط، وإعادة فتح التطبيق للتأكد من حفظ الحالة.
- [ ] تجربة وضع الكثافة المريح (Comfortable) والمضغوط (Compact) من الشريط العلوي والتأكد من استجابة الجداول والبطاقات.

### ب. المظهر والألوان والتباين (Light / Dark)
- [ ] التبديل بين الوضع الفاتح (Light) والداكن (Dark) في كل صفحة والتأكد من وضوح النصوص والحدود.
- [ ] التحقق من رسوم ECharts في لوحة التحكم (المبيعات وتوزيع الأقسام) في الوضعين الفاتح والداكن.
- [ ] التأكد من عدم وجود أي ألوان ثابتة (`#hex`) أو تباين ضعيف على الأزرار والشارات وحالات الخطأ.

### ج. الوصولية ولوحة المفاتيح (Accessibility & Keyboard)
- [ ] الضغط على `Tab` من بداية الصفحة والتأكد من ظهور رابط "تخطي إلى المحتوى" (`Skip to content`) ثم انتقال التركيز بترتيب منطقي (`RTL`).
- [ ] التنقل داخل لوحة الأوامر (`Ctrl+K`) بالأسهم و`Enter` و`Esc`.
- [ ] فتح النوافذ المنبثقة (`Modal` / `Drawer`) والتأكد من حصر التركيز بداخلها وإغلاقها بزر `Esc`.
- [ ] حفظ النماذج باختصار `Ctrl+S` والتحقق من رسائل التحقق (Zod) أسفل الحقول.
- [ ] التحقق من تحذير `Caps Lock` وزر إظهار/إخفاء كلمة المرور في شاشة تسجيل الدخول.

### د. الطباعة والتقارير (Print Stylesheet)
- [ ] الضغط على طباعة (`Ctrl+P` أو زر الطباعة) في صفحات التقارير والفواتير وكروت التشغيل.
- [ ] التأكد من إخفاء الشريط الجانبي والعلوي وشريط الحالة وأزرار الأدوات (`.no-print`).
- [ ] التأكد من مقاس الورق `A4` مع هوامش متوازنة، وتكرار رأس الجدول (`thead`) عند تعدد الصفحات وعدم انقسام الصفوف.

### هـ. الأداء واتساق الكود
- [ ] اختبار جدول يحتوي على أكثر من `500` صف والتأكد من تفعيل العرض الافتراضي السريع (`Virtualized`) وسلاسة التمرير.
- [ ] التأكد من استخدام مكون `<Button>` و`<PageHeader>` و`<DataTable>` و`<KpiCard>` في جميع الشاشات.
- [ ] التأكد من عدم وجود نصوص عربية مكتوبة مباشرة داخل ملفات `.tsx` خارج ملفات الترجمة (`locales/ar.ts`).
