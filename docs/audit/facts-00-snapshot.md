# PART 0 — Snapshot (`docs/audit/facts-00-snapshot.md`)

## 1. Git
| البند | القيمة |
|---|---|
| الفرع الحالي | `main` |
| ملخص `git status` | `D: 1` \| `M: 53` \| `??: 97` |
| آخر 15 التزاماً (الموجود فعلياً في `HEAD`) | التزام واحد فقط (`git rev-list --count HEAD = 1`): `4efaaf7 feat: ALLAM Textile ERP v1.0.0 - complete offline desktop ERP` |

## 2. شجرة المجلدات (`src/` عمق 3، `tests/` و`docs/` عمق 2)
- **`src/`**:
  - `src/main`: `db`, `ipc`, `modules` (`accounting`, `auth`, `customers`, `dashboard`, `dtf`, `expenses`, `hr`, `inventory`, `lc`, `production`, `reports`, `settings`, `sewing`, `silkscreen`, `system`), `services`
  - `src/preload`
  - `src/renderer`: `public`, `src` (`components`, `features`, `lib`, `locales`, `stores`)
  - `src/shared`
- **`tests/`**:
  - `tests/golden/` (22 ملفاً: `acc-part-a/b`, `cus-part-a/b`, `dtf-part-a/b/c`, `expenses-reports`, `hr-v2`, `inv2-part-a/b`, `lc-part-a/b/c`, `pricing-breakeven`, `sewing-pipeline-silk-settlement`, `sewing-sew1/2`, `silkscreen-part-a/b/c`, `system-v2`)
  - جذر `tests/`: `costing-profitability.test.ts`, `inv-ownership.test.ts`, `phase1.test.ts` .. `phase7.test.ts`, `professional-accounting.test.ts`
- **`docs/`**:
  - `docs/design-tokens.md`, `docs/ui-guidelines.md`
  - `docs/audit/`: `acc-gap.md`, `inv-ownership-plan.md`, `inv2-gap.md`
  - `docs/samples/`: `dtf-tech-sheet-sample.html`, `silkscreen-tech-sheet-sample.html`

## 3. `package.json` (`package.json:7-69`)
### Scripts (`package.json:7-20`)
`dev` (`electron-vite dev`), `build` (`electron-vite build`), `preview` (`electron-vite preview`), `typecheck` (`tsc --noEmit`), `lint` (`eslint src tests scripts`), `format` (`prettier --check "src/**/*.{ts,tsx}" "tests/**/*.ts"`), `test` (`vitest run`), `smoke` (`tsx scripts/smoke-e2e.ts`), `sign-license` (`tsx scripts/sign-license.ts`), `db:generate` (`drizzle-kit generate`), `rebuild:electron` (`electron-rebuild -f -w better-sqlite3`), `pack:win` (`npm run rebuild:electron && npm run build && electron-builder --win --x64 --config.npmRebuild=false`)

### Dependencies (`package.json:21-47`)
`@fontsource/cairo` `^5.1.0`, `@hookform/resolvers` `^3.9.1`, `@radix-ui/react-dialog` `^1.1.2`, `@radix-ui/react-select` `^2.1.2`, `@radix-ui/react-tabs` `^1.1.1`, `@tanstack/react-query` `^5.60.5`, `@tanstack/react-table` `^8.20.5`, `@tanstack/react-virtual` `^3.14.28`, `better-sqlite3` `^12.11.1`, `date-fns` `^4.1.0`, `decimal.js` `^10.4.3`, `drizzle-orm` `^0.36.4`, `echarts` `^5.5.1`, `electron-log` `^5.2.4`, `exceljs` `^4.4.0`, `i18next` `^23.16.8`, `jsbarcode` `^3.12.3`, `lucide-react` `^1.83.0`, `react` `^18.3.1`, `react-dom` `^18.3.1`, `react-hook-form` `^7.53.2`, `react-i18next` `^15.1.3`, `react-router-dom` `^6.28.0`, `zod` `^3.23.8`, `zustand` `^5.0.1`

### DevDependencies (`package.json:48-69`)
`@electron-toolkit/utils` `^3.0.0`, `@types/better-sqlite3` `^7.6.11`, `@types/node` `^22.9.0`, `@types/react` `^18.3.12`, `@types/react-dom` `^18.3.1`, `@typescript-eslint/eslint-plugin` `^8.14.0`, `@typescript-eslint/parser` `^8.14.0`, `@vitejs/plugin-react` `^4.3.3`, `autoprefixer` `^10.4.20`, `drizzle-kit` `^0.28.1`, `electron` `^33.2.0`, `electron-builder` `^25.1.8`, `electron-vite` `^2.3.0`, `eslint` `^9.14.0`, `postcss` `^8.4.49`, `prettier` `^3.3.3`, `tailwindcss` `^3.4.15`, `tsx` `^4.19.2`, `typescript` `^5.6.3`, `vitest` `^2.1.5`

## 4. عدد الملفات والأسطر لكل وحدة
| `src/main/modules` | Files | Lines | `src/renderer/src/features` | Files | Lines |
|---|---:|---:|---|---:|---:|
| `accounting` | 6 | 2329 | `accounting` | 3 | 1489 |
| `auth` | 1 | 394 | `auth` | 1 | 207 |
| `customers` | 4 | 1634 | `customers` | 3 | 710 |
| `dashboard` | 1 | 116 | `dashboard` | 1 | 413 |
| `dtf` | 10 | 3638 | `dtf` | 7 | 1384 |
| `expenses` | 2 | 575 | `expenses` | 1 | 420 |
| `hr` | 2 | 1650 | `hr` | 3 | 2002 |
| `inventory` | 4 | 2861 | `inventory` | 3 | 1582 |
| `lc` | 9 | 3836 | `lc` | 7 | 1386 |
| `production` | 1 | 470 | `production` | 1 | 526 |
| `reports` | 2 | 956 | `reports` | 2 | 539 |
| `settings` | 1 | 90 | `settings` | 3 | 668 |
| `sewing` | 3 | 2209 | `sewing` | 3 | 1978 |
| `silkscreen` | 7 | 3074 | `silkscreen` | 7 | 1902 |
| `system` | 1 | 256 | `updater` / `users` / `license` / `dev` / `placeholder` | 5 | 918 |

- **`tests/` الإجمالي**: **32** ملفاً، **7,319** سطراً.

## 5. قاعدة البيانات والترحيلات و`app_settings` و`GEMINI.md`
| البند | القيمة | الدليل |
|---|---|---|
| عدد الجداول في `schema.ts` | **130** تعريف `sqliteTable(` | `src/main/db/schema.ts` |
| عدد الجداول في `client.ts` | **132** عبارة `CREATE TABLE IF NOT EXISTS` | `src/main/db/client.ts` |
| عدد الترحيلات (`STARTUP_MIGRATIONS`) | **1** ترحيل، الأحدث: `001_phase1_foundation` | `src/main/db/migrations.ts:9-14` |
| مفاتيح `app_settings` المبذورة | **20** في `seed.ts` (`is_example = 1`) + **122** `seedSetting.run` في `client.ts` (`is_example = 0` في SQL رغم تعليق `is_example=1` في `client.ts:738`) | `src/main/db/seed.ts:36-62`, `src/main/db/client.ts:471-473,738` |
| وجود `GEMINI.md` | **غير موجود** (`False`) | جذر المستودع |
| ملفات `docs/` | `design-tokens.md`, `ui-guidelines.md`, `acc-gap.md`, `inv-ownership-plan.md`, `inv2-gap.md`, `dtf-tech-sheet-sample.html`, `silkscreen-tech-sheet-sample.html` | `docs/` |
