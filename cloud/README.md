# سيرفر تراخيص ALLAM (Cloud Licensing)

سيرفر تراخيص لبرنامج ALLAM Textile ERP على **Cloudflare Workers + D1** — الخطة المجانية
بتكفي بمراحل: كل عميل بيبعت طلب واحد كل ٧ أيام.

## إزاي بيشتغل

1. المالك بيعمل عميل من اللوحة → السيرفر بيطلّع **كود تفعيل** (`ALLAM-XXXX-XXXX-XXXX`).
2. العميل بيدخل الكود في شاشة التفعيل → البرنامج بيبعت البصمة للسيرفر → السيرفر بيربط
   البصمة بالترخيص ويرجّع **ترخيص موقّع Ed25519** بنفس صيغة الملف الأوفلاين.
3. البرنامج بيتحقق من التوقيع **محليًا** قبل ما يخزنه — يعني حتى لو الرد اتلعب فيه في
   الطريق، الملف مش هيتقبل.
4. كل ٧ أيام البرنامج بيبعت **نبضة**: السيرفر بيرد بالحالة وتاريخ الانتهاء المحدّث
   (التمديد والإيقاف بيوصلوا من غير ما العميل يعمل حاجة).
5. لو النت قطع أو السيرفر وقع: البرنامج شغال عادي **من غير حد زمني** — «السيرفر مش
   موجود» مش «السيرفر رفض». القفل بيحصل **بس** لما السيرفر يرد صريح إن الترخيص موقوف
   أو ملغي (وبعدها مهلة سماح ٣ أيام). بعد ٩٠ يوم من غير اتصال البرنامج بينبّه إن
   الجهاز مش موصول، وبيكمّل شغل.
6. الترخيص **الدائم** بيتحقق محليًا للأبد ومش بيبعت أي نبضة.

**قاعدة أساسية:** أي طلب للسيرفر best-effort. لو السيرفر وقع أو النت قطع، البرنامج
بيفتح ويكمّل شغل عادي — مصنع مش هيقف عشان سيرفر تراخيص.

## التشغيل المحلي (من غير أي حساب Cloudflare)

```bash
cd cloud
npm install                       # wrangler
node scripts/init-secrets.mjs --out-dir ../license-keys   # مرة واحدة
npx wrangler d1 execute allam-license --local --file=migrations/0001_init.sql
npx wrangler dev --local          # http://localhost:8787
```

اللوحة: `http://localhost:8787/admin` — كلمة السر في `license-keys/admin-password.txt`.
الأسرار بتتقرأ من `cloud/.dev.vars` (مستثنى من الريبو).

### اختبار سريع للـAPI

```bash
API=$(grep '^API_KEY' cloud/.dev.vars | cut -d'"' -f2)
# كود التفعيل بيتعمل من اللوحة، وبعدها:
curl -s -X POST http://localhost:8787/v1/activate \
  -H "content-type: application/json" -H "x-api-key: $API" \
  -d '{"code":"ALLAM-XXXX-XXXX-XXXX","fingerprint":"ALLAM-1111-2222-3333-4444"}'
```

## النشر (بعد ما يبقى فيه حساب)

```bash
cd cloud
npx wrangler login
npx wrangler d1 create allam-license        # حط الـdatabase_id في wrangler.toml
npx wrangler d1 execute allam-license --remote --file=migrations/0001_init.sql
npx wrangler secret put API_KEY
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET
npx wrangler secret put LICENSE_PRIVATE_KEY
npx wrangler deploy
```

بعد النشر حط عنوان الوركر في `src/shared/licenseConfig.ts` (`LICENSE_API_BASE`)
وفي `src/main/services/license.ts` المفتاح العام (`EMBEDDED_PUBLIC_KEY_PEM`) — لازم
المفتاح العام في البرنامج يطابق المفتاح الخاص اللي على السيرفر، وإلا كل التراخيص
هتترفض كتوقيع غير صالح.

## الأسرار

| السر | إيه هو |
| --- | --- |
| `LICENSE_PRIVATE_KEY` | مفتاح Ed25519 الخاص (PKCS#8). **سر حقيقي** — بره الريبو دائمًا. |
| `ADMIN_PASSWORD_HASH` | `salt:sha256(salt:password)` لكلمة سر لوحة الإدارة. |
| `SESSION_SECRET` | مفتاح توقيع كوكي جلسة اللوحة. |
| `API_KEY` | مفتاح العميل اللي البرنامج بيبعته. مش سر حقيقي (موجود في الـexe)، لكنه بيقلل العبث. |

الحماية الحقيقية إن السيرفر مش بيوقّع ترخيص غير بكود تفعيل صحيح مربوط ببصمة جهاز،
وإن المفتاح الخاص مش في التطبيق ولا في الريبو.

## الأمان

- كل endpoint بمفتاح API، ومعدّل الطلبات محدود لكل IP (`activate` ٢٠/دقيقة،
  `heartbeat` ٦٠/دقيقة، دخول اللوحة ٥/دقيقة).
- كل طلب بيتسجل في `api_log` (بدون أي بيانات شخصية غير البصمة).
- جلسة اللوحة كوكي HttpOnly + SameSite=Strict + توقيع HMAC، والتعديلات محتاجة
  ترويسة `x-csrf`.
- السجلات الأقدم من ٩٠ يوم بتتنضف تلقائيًا.

## حدود الخطة المجانية

راجع `docs/cloud-licensing.md` في الريبو للأرقام الرسمية وأثرها على عدد العملاء.
