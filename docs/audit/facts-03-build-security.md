# PART 3 — Build, Tests, Security (`docs/audit/facts-03-build-security.md`)

## 1. نتائج الأوامر (`typecheck`, `lint`, `vitest`, `build`) بدون تعديل التثبيت
| الأمر | النتيجة | التفاصيل |
|---|---|---|
| `npm.cmd run typecheck` | نجح (0 أخطاء) | `tsc --noEmit` اكتمل بنجاح |
| `npm.cmd run lint` | نجح (0 أخطاء) | `eslint src tests scripts` اكتمل بنجاح |
| `npm.cmd run build` | نجح | `out/main/index.js` (`3,302.59 kB`), `out/preload/index.js` (`28.91 kB`), `out/renderer/index.html` (`0.53 kB`) |
| `npm.cmd test` (`vitest run`) | **فشل 30 ملفاً / نجح 2** (`105 failed \| 61 passed (166)`) | فشل كافة اختبارات SQLite بسبب تعارض ABI: `better_sqlite3.node` مبني لـ Electron (`130`) بينما Node يتطلب (`137`) |

أول أسطر الخطأ الفعلي في `npm.cmd test`:
```text
Error: The module '\\?\C:\Users\Muhammad Allam\Desktop\allam-textile-erp\node_modules\better-sqlite3\build\Release\better_sqlite3.node'
was compiled against a different Node.js version using
NODE_MODULE_VERSION 130. This version of Node.js requires
NODE_MODULE_VERSION 137. Please try re-compiling or re-installing
the module (for instance, using `npm rebuild` or `npm install`).
 ❯ bindings node_modules/bindings/bindings.js:112:48
 ❯ new Database node_modules/better-sqlite3/lib/database.js:48:64
 ❯ Module.openDatabase src/main/db/client.ts:13:18
```

## 2. حالة `better-sqlite3` و`electron-builder.yml`
- **الـ ABI المثبت حالياً**: Electron ABI **130** (`ELECTRON_OK 130`)، ويفشل في Node (`NODE_MODULE_VERSION 137`).
- **إعدادات `electron-builder.yml:16-18`**: `asarUnpack` يشمل `"**/*.node"` و`"node_modules/better-sqlite3/**"`.
- **إعدادات `package.json:18-19`**: `rebuild:electron` يشغّل `electron-rebuild -f -w better-sqlite3` و`pack:win` يمرر `--config.npmRebuild=false`.

## 3. سياسة الأمان `CSP` و`BrowserWindow` (`src/main/index.ts`)
- **`BrowserWindow` (`src/main/index.ts:46-52`)**: `preload` معين، `contextIsolation: true`، `nodeIntegration: false`، `sandbox: true`، `webSecurity: true`.
- **`CSP` (`src/main/index.ts:98-100`)**:
  - Dev: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' http://localhost:* ws://localhost:*; object-src 'none';`
  - Prod: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none';`

## 4. فحص معالجات IPC (`src/main/ipc/handlers.ts`)
- **معالجات بدون `requireRole`**: `app:get-session` (`496`), `auth:login` (`505`), `license:status` (`3133`), `license:activate` (`3138`), `license:select-file` (`3152`) — كلها مسارات ما قبل الدخول/الترخيص.
- **معالجات بدون تحقق `Zod` (لا تستقبل مدخلات أو بدون `.parse`)**: `settings:mark-reviewed` (`610`), `settings:pick-backup-folder` (`615`), `backup:list` (`627`), `backup:create` (`632`), `system:health` (`695`), `system:export-backup-to` (`700`), `parties:master-list` (`770`), `inv2:list-items` (`1034`), `inv2:dashboard-widgets` (`1245`), `acc:list-account-tree` (`1250`), `acc:list-mapping` (`1255`), `acc:list-periods` (`1260`), `acc:list-cash-boxes` (`1303`), `expenses:list-recurring` (`1501`), `inventory:list-locations` (`1641`), `sewing:pipeline-flow` (`3202`), `hr:list-shifts` (`2926`).
- **معالجات بدون قائمة أدوار مقيدة (`requireRole(ctx.getSession())` فقط)**: `parties:export-excel` (`904`), `customers:search-directory` (`917`), `customers:reminders` (`963`), `inv2:export-reorder-excel` (`1098`), `expenses:list-recurring` (`1501`), `expenses:save-recurring` (`1506` — يحميها فحص داخلي أو يجب تقييدها), `hr:list-shifts` (`2926`), `hr:save-shift` (`2931` — يفحص الدور داخلياً), `sewing:pipeline-flow` (`3202`), `sewing:record-batch-five-stages` (`3207`).

## 5. تغطية `canViewCostAndProfit` والحقول الحساسة
- تُستخدم `canViewCostAndProfit` في **21 ملفاً** داخل `src/main/modules/` (منها `hr/service.ts` 9 مرات، `sewing/service.ts` 7، `inventory/service.ts` 6، `inv2Reports.ts` 4، `customers/customer360.ts` و`master.ts` 3 لكل منهما، و`dtf`/`lc`/`silkscreen`/`reports/unified.ts`).
- **استثناءات مرصودة لا تستخدم `canViewCostAndProfit`**: `expenses/service.ts` (`listExpensesV2`), `silkscreen/postings.ts` (`getSilkOrderSettlementSummary` يعرض `totalDueInt`/`totalPaidInt`), `sewing/shopfloor.ts` (`recordBatchFiveStages` يعيد `totalWageInt`).

## 6. تعداد `TODO / FIXME / placeholder / قريباً` في `src/main` و`src/renderer`
- النتيجة عبر `Select-String`: **0** تطابقات في `src/main/**/*.ts` و`src/renderer/**/*.ts*`.

## 7. النسخ الاحتياطي والاستعادة (`src/main/services/backup.ts`, `migrations.ts`)
- **التنفيذ**: `src/main/services/backup.ts:6-161`.
- **`PRAGMA integrity_check`**: مُستخدم في `verifySqliteIntegrity` (`backup.ts:21-22`)، ويُستدعى قبل الاستعادة (`backup.ts:133`).
- **نسخ احتياطي قبل الترحيل (`pre_migration`)**: نعم في `src/main/db/migrations.ts:38`.
- **نسخ احتياطي قبل الاستعادة (`pre_restore`)**: نعم في `backup.ts:136`.

## 8. الترخيص، قفل الحساب، وقفل النسخة الواحدة
- **الترخيص (`src/main/services/license.ts:68-224`)**: تحقق توقيع `verifyLicenseContent` وبصمة الجهاز وفترة السماح.
- **قفل المحاولات الفاشلة (`src/main/modules/auth/service.ts:8,82-95`)**: `DEFAULT_MAX_FAILED_ATTEMPTS = 5` (أو من `app_settings` `auth_max_failed_attempts`) وقفل مؤقت `auth_lockout_minutes` مع تسجيل `LOGIN_LOCKED`.
- **قفل النسخة الواحدة (`src/main/index.ts:25-29`)**: `app.requestSingleInstanceLock()` مع `app.quit(); app.exit(0)`.
