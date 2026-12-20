# ALLAM ERP — مولّد التراخيص (أداة داخلية)

أداة سطح مكتب ويندوز (Electron) بتولّد ملفات ترخيص `.lic` للبرنامج، من غير إنترنت ومن غير سيرفر.

## الفكرة

- نسختين من الأداة:
  - **نسخة محمد (المسلَّمة):** المفتاح الخاص **مدمج** في الـexe كملف مولّد `core/embedded-key.js`
    (مشوّش: XOR + base64 + تقطيع) — بتتفتح وتولّد على طول من غير أي ملف مفتاح.
  - **نسخة الريبو:** من غير مفتاح — بتطلب من المستخدم يختار `private.pem` وتنسخه في
    `%APPDATA%\allam-license-maker\private.pem` (0600).
- `core/embedded-key.js` **مش متتبَّع في git** (في `.gitignore`)، وبيتولد وقت البناء:
  `node tools/license-maker/scripts/embed-key.js <private.pem>`
- تحذير: أي حد معاه النسخة اللي فيها المفتاح يقدر يستخرجه ويولّد تراخيص. الأداة دي لمحمد بس.
- المدة: أزرار جاهزة (يومي ١ / ٣٠ / ربع سنوي ٩٠ / سنوي ٣٦٥ / دائم = 2099-12-31) + «مخصص» لعدد أيام حر.
- التوقيع بيستخدم نفس دالة البرنامج `canonicalLicensePayload` (منقولة بالحرف في `core/license-core.js`)،
  والتوقيع Ed25519 بنفس طريقة `scripts/sign-license.ts`، والملف بيتكتب `JSON.stringify(signed, null, 2)`.

## البناء

```bash
npm ci
node tools/license-maker/scripts/embed-key.js /path/to/private.pem   # اختياري: للنسخة اللي فيها المفتاح
npx electron-builder --config tools/license-maker/electron-builder.yml --win --x64 --publish never
```

الناتج: `release-license-maker/AllamLicenseMaker-1.0.0-portable.exe` (exe واحد، من غير تثبيت).

## الاختبارات

```bash
npx tsx tools/license-maker/tests/make-test-key.ts /tmp/licmaker-keys
npx tsx tools/license-maker/tests/self-check.ts /tmp/licmaker-keys   # يقارن الأداة بكود البرنامج
npx tsx tools/license-maker/tests/verify-license.ts path/to/file.lic # يتحقق بكود البرنامج نفسه
```

`self-check` بيغطي: الترخيص الصحيح، `hardware_mismatch`، تطابق الـcanonical payload بالحرف،
شكل الملف، الترخيص الدائم، رفض البصمة الغلط، والتوقيع المزوّر.

سير العمل `.github/workflows/license-maker.yml` بيبني الـexe على `windows-latest`،
بيشغّله في وضع `--cli` (نفس الكور اللي الواجهة بتستخدمه)، بيقارن ناتجه بالحرف بناتج
`scripts/sign-license.ts`، بيتحقق منه بكود البرنامج، وبيصوّر الواجهة.

## وضع سطر الأوامر (للاختبار الآلي)

```
AllamLicenseMaker.exe --cli --key <private.pem> --customer "اسم الشركة" --fp ALLAM-.... \
  --mode days --days 365 --grace 7 --out out.lic [--result-json result.json] [--now ISO]
```
