# تحصين النسخة التجريبية والترخيص

الطبقات اللي بتمنع التلاعب بالنسخة اللي بتوصل للعميل، وإزاي كل واحدة بتتفحص.

## ١. بصمة الجهاز المركّبة (تسامح قطعة واحدة)

**الملف:** `src/main/services/machineFingerprint.ts` (والـ`license.ts` بيستخدمه).

البصمة بقت من تلات قطع:

| القطعة | من فين بتتقرأ (ويندوز) | بديل |
| --- | --- | --- |
| اللوحة | `Win32_BaseBoard.SerialNumber` عبر PowerShell CIM | `wmic baseboard get serialnumber` |
| الهارد | `Win32_DiskDrive` رقم ٠ (قرص النظام) | `wmic diskdrive where index=0 …` |
| الماك | أول كارت شبكة حقيقي (الكروت الافتراضية مستبعدة) | — |

كل قطعة بتتطبّع (شيل المسافات والرموز، تكبير الحروف، رفض القيم الوهمية زي
`To be filled by O.E.M.`) وبتتاخد لها بصمة HMAC-SHA256 بمفتاح ثابت في البرنامج،
٥ خانات لكل قطعة + خانة إصدار = ١٦ خانة Hex.

**الشكل الناتج زي القديم بالحرف:** `ALLAM-XXXX-XXXX-XXXX-XXXX` — عشان سيرفر
التراخيص (`normalizeFingerprint`) و«البصمة المتوقعة» في إنشاء العميل
(`parseExpectedFingerprint`) يفضلوا شغالين من غير أي تعديل على السيرفر.

**التسامح:** قطعتين مطابقين من التلاتة = نفس الجهاز. قطعة واحدة اتغيرت (هارد
جديد، كارت شبكة، سيريال لوحة بعد تحديث BIOS) → الترخيص شغال. اتنين أو أكتر →
جهاز جديد ومحتاج تفعيل.

التسامح بيتطبق في مكانين:

- `machine-id.json` في مجلد بيانات المستخدم: أول بصمة بتتكتب كـ«هوية» الجهاز،
  وبيفضل هو اللي بيتبعت للسيرفر ويستقبل النبضات ما دام قطعتين لسه موجودين.
  كده تغيير قطعة واحدة ما بيعملش «جهاز جديد» عند السيرفر.
- `verifyLicenseContent`: بيقارن بصمة ملف الترخيص بالبصمة الحالية بنفس القاعدة،
  فحتى لو ملف الهوية اتمسح الترخيص بيتقبل.

**الأجهزة اللي اشتغلت بنسخة قديمة:** أول تشغيل بعد التحديث بيدوّر على ترخيص أو
بيانات تجربة مكتوبة بالبصمة القديمة (`computeLegacyFingerprint`)، ولو لقاها
بيتبنّى البصمة القديمة كهوية — عشان التجربة والترخيص اللي على الجهاز ميتقفلوش.
لو مفيش، بيبدأ بالبصمة المركّبة.

**التكلفة:** قراءة السيريالات بتعمل spawn لـPowerShell مرة واحدة لكل تشغيل
(`warmMachineFingerprint` بتشغلها في الخلفية عند الإقلاع). لو أول طلب ترخيص
وصل قبل ما تخلص، القراءة بتحصل متزامنة.

## ٢. أقفال Electron (fuses) + سلامة app.asar

**الملفات:** `scripts/fuse-config.cjs` · `scripts/after-pack-fuses.cjs` (hook
`afterPack` في `electron-builder.yml`) · `scripts/verify-hardening.cjs`.

| القفل | الحالة | ليه |
| --- | --- | --- |
| `RunAsNode` | مقفول | مفيش `ELECTRON_RUN_AS_NODE` — مش هيقدر يشغّل البرنامج كـNode |
| `EnableNodeOptionsEnvironmentVariable` | مقفول | `NODE_OPTIONS` مش بيتقرأ |
| `EnableNodeCliInspectArguments` | مقفول | `--inspect` مش بيفتح مصحح أخطاء |
| `EnableEmbeddedAsarIntegrityValidation` | مفتوح | app.asar بيتفحص بالهاش وقت التشغيل |
| `OnlyLoadAppFromAsar` | مفتوح | مفيش تحميل كود من `app` أو `default_app.asar` |

electron-builder بيحقن هاش الـasar في الـexe (مورد `ELECTRONASAR`) قبل الـ`afterPack`،
فقلب الأقفال بيحصل بعده — الترتيب ده مهم. لو أي قفل طلع غلط، البناء بيفشل.

**الفحص:** `node scripts/verify-hardening.cjs release/win-unpacked` بيتأكد من
الأقفال + وجود مورد `ELECTRONASAR` + وجود hashes جوه `app.asar` + إن موديول
الترخيص اللي جوه الـasar هو النسخة المشوّشة. الخطوة دي شغالة في
`.github/workflows/build-windows.yml` قبل الـsmoke، والـsmoke نفسه بيتأكد إن
النافذة بتفتح وإن `machine-id.json` اتكتب.

## ٣. تشويش موديول الترخيص

**الملفات:** `scripts/obfuscation-options.cjs` · `scripts/obfuscate-license.cjs`،
و`manualChunks` في `electron.vite.config.ts`.

`license.ts` + `machineFingerprint.ts` بيتطلّعوا في chunk منفصل
(`out/main/chunks/license-core.js`)، و`npm run build` بيشوّشه بعد `electron-vite
build`. باقي المين بروسيس بيفضل مقروء عشان رسائل الأخطاء.

الإعدادات محافظة: control flow flattening + string array (شغالين)، ومن غير
dead code injection / self-defending / renameProperties / renameGlobals — دي
اللي بتكسر باندل CJS. البذرة ثابتة فالناتج متكرر.

بعد التشويش السكربت بيجرّب الـchunk في Node: بيطلّع بصمة جهاز سليمة، وبيبدأ
تجربة ١٤ يوم، وبيتحقق إن ترخيص بتوقيع غلط بيترفض. لو أي حاجة كسرت، البناء بيفشل
والموديول الأصلي مش بيتستبدل.

## اللي مش متغطي

- **مفيش توقيع كود** (شهادة ويندوز) — مش مطلوب هنا. من غيره، حد يقدر يستبدل
  الـexe كله بنسخته، والأقفال مش هتحمي من ده (بتحمي من تعديل الملفات جوه نسختك).
- **التشويش صعّب القراءة، مش مستحيل** — اللي عايز يفكّ الـchunk هيوصل لمنطق
  الترخيص في الآخر. الحماية الحقيقية هي إن الترخيص موقّع بمفتاح مش موجود في
  البرنامج، وإن السيرفر بيرفض أي كود/بصمة غلط.
