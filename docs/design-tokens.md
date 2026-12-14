# Design Tokens — ALLAM Textile ERP

> **Source of Truth**: UI-1 Design System Foundation (Linear / Stripe-inspired desktop ERP).
> Supports **Light + Dark + System** themes via CSS custom properties, **Comfortable + Compact** density modes, a strict **4px spacing grid**, and full **RTL** correctness.

## 1. Color Tokens (CSS Variables, WCAG AA)

### Light Theme (`:root` / `[data-theme="light"]`)
| Token | CSS Variable | Value | Usage |
|---|---|---|---|
| `background` | `--bg` | `#f8fafc` | App canvas background |
| `surface` | `--surface` | `#ffffff` | Cards, tables, panels |
| `surface-subtle` | `--surface-subtle` | `#f1f5f9` | Table headers, zebra/hover backgrounds, inputs |
| `surface-raised` | `--surface-raised` | `#ffffff` | Elevated popovers, modals |
| `border` | `--border` | `#e2e8f0` | Hairline 1px borders & dividers |
| `border-strong` | `--border-strong` | `#cbd5e1` | Interactive input & button borders |
| `text` | `--text` | `#0f172a` | Primary text & headings |
| `text-muted` | `--text-muted` | `#475569` | Secondary labels & subtitles |
| `text-subtle` | `--text-subtle` | `#64748b` | Captions, placeholders, metadata |
| `primary` | `--primary` | `#1d4ed8` | Primary brand accent |
| `primary-hover` | `--primary-hover` | `#1e40af` | Primary hover state |
| `primary-active` | `--primary-active` | `#1e3a8a` | Primary active/pressed state |
| `primary-container` | `--primary-container` | `#eff6ff` | Soft primary tint / active nav bg |
| `on-primary` | `--on-primary` | `#ffffff` | Text on primary fill |
| `on-primary-container` | `--on-primary-container` | `#1e3a8a` | Text on primary-container |
| `success` / `container` / `on` | `--success` / `--success-container` / `--on-success-container` | `#047857` / `#ecfdf5` / `#065f46` | Positive profit, completed, normal stock |
| `warning` / `container` / `on` | `--warning` / `--warning-container` / `--on-warning-container` | `#b45309` / `#fffbeb` / `#92400e` | In-progress, low margin, grace period |
| `danger` / `container` / `on` | `--danger` / `--danger-container` / `--on-danger-container` | `#b91c1c` / `#fef2f2` / `#991b1b` | Loss, low stock, destructive actions |
| `info` / `container` / `on` | `--info` / `--info-container` / `--on-info-container` | `#0369a1` / `#f0f9ff` / `#075985` | Informational badges & notices |

### Dark Theme (`[data-theme="dark"]`)
| Token | CSS Variable | Value |
|---|---|---|
| `background` | `--bg` | `#0b1120` |
| `surface` | `--surface` | `#111827` |
| `surface-subtle` / `surface-raised` | `--surface-subtle` / `--surface-raised` | `#1e293b` |
| `border` / `border-strong` | `--border` / `--border-strong` | `#1e293b` / `#334155` |
| `text` / `text-muted` / `text-subtle` | `--text` / `--text-muted` / `--text-subtle` | `#f8fafc` / `#cbd5e1` / `#94a3b8` |
| `primary` / `hover` / `active` | `--primary` / `--primary-hover` / `--primary-active` | `#3b82f6` / `#60a5fa` / `#2563eb` |
| `primary-container` / `on-primary-container` | `--primary-container` / `--on-primary-container` | `rgba(59,130,246,0.18)` / `#bfdbfe` |
| `success` / `warning` / `danger` / `info` | `--success` / `--warning` / `--danger` / `--info` | `#10b981` / `#f59e0b` / `#f87171` / `#38bdf8` |

## 2. Scale (4px Grid, Radius, Shadows, Type, Z-Index, Motion)
- **Spacing**: `space-xs` (`4px`), `space-sm` (`8px`), `space-md` (`12px`), `space-lg` (`16px`), `space-xl` (`24px`).
- **Border Radius**: `sm` (`4px`), `md` (`6px`), `lg` (`8px`), `xl` (`12px`), `2xl` (`16px`), `full` (`9999px`).
- **Shadows**: `xs`, `sm`, `md`, `lg` via `--shadow-*` (softer dark-mode shadows).
- **Type Scale (`Cairo`, `tabular-nums`)**:
  - `12px / 16px` (`xs`, `label-md`, `label-sm`, `title-bar`, `status-bar`)
  - `13px / 18-20px` (`sm`, `body-md`, `table-data`)
  - `14px / 20-22px` (`base`, `title-md`, `body-lg`)
  - `16px / 24px` (`md`, `headline-sm`)
  - `20px / 28px` (`lg`, `headline-md`)
  - `24px / 32px` (`xl`, `headline-lg`)
  - `30px / 38px` (`2xl`)
- **Z-Index Layers**: `base` (`0`), `sticky` (`10`), `sidebar` (`40`), `header` (`50`), `modal` (`60`), `toast` (`70`).
- **Motion**: `duration-fast` (`120ms`), `duration-normal` (`200ms`), with `@media (prefers-reduced-motion: reduce)` disabling animations/transitions.

## 3. Theme, Density & Startup (No Flash)
- Persisted in `localStorage` (`allam-erp-ui-prefs`) via `useUiPrefsStore`.
- Inline `<script>` in `src/renderer/index.html` applies `data-theme` (`light | dark`, resolving `system`) and `data-density` (`comfortable | compact`) before first paint.
- Density variables:
  - `comfortable`: `--control-h: 36px`, `--cell-py: 10px`, `--cell-px: 12px`, `--card-p: 16px`
  - `compact`: `--control-h: 32px`, `--cell-py: 6px`, `--cell-px: 10px`, `--card-p: 12px`

## 4. Icons & Formatting
- **Icons**: `src/renderer/src/components/ui/Icon.tsx` wraps `lucide-react` (`size=16`, `strokeWidth=1.75`) with `mirrorInRtl` for directional arrows/chevrons.
- **Formatting**: `src/renderer/src/lib/format.ts` exports `formatMoney`, `formatQty`, `formatPercent`, `formatDate`, `formatDateTime` (Western digits, thousands separators, 2-decimal money). Integer math (`x10000` / `x1000`) stays in `src/shared/money.ts`.
