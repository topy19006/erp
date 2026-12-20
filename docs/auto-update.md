# التحديث التلقائي

البرنامج بيفحص إصدار جديد من **GitHub Releases** على المستودع نفسه، بيسأل المستخدم،
بينزّل المثبّت في الخلفية، وبعدين بيسأل قبل إعادة التشغيل. مفيش أي سيرفر مدفوع في المسار.

## المسار

1. `electron-updater` بيقرأ `latest.yml` من آخر Release (`topy19006/erp`).
2. لو فيه إصدار أحدث: `autoUpdater.autoDownload = false` — مفيش تنزيل من غير موافقة.
3. التنزيل بيتم في الخلفية (`download-progress` بيتعرض في شاشة التحديثات).
4. بعد التنزيل بيتحقق من:
   - إن الملف مثبّت `.exe` كامل (NSIS) — أي تحديث جزئي مرفوض.
   - إن `sha512` بتاع الملف مطابق للمانفست (`latest.yml`).
   أي اختلاف = التحديث مرفوض والحالة `error`.
5. المستخدم بيوافق على إعادة التشغيل → `quitAndInstall`.

## التحصين

- التحديث مثبّت NSIS كامل، يعني بيستبدل الـ`.exe` والـ`app.asar` **مع بعض**. الهاشات
  اللي جوه الـexe (asar integrity) بتيجي من نفس البناء، فقفل
  `EnableEmbeddedAsarIntegrityValidation` بيفضل شغال بعد التحديث.
  تحديث بيستبدل `app.asar` لوحده كان هيكسر القفل — عشان كده مرفوض صراحةً في الكود.
- `OnlyLoadAppFromAsar` مش بيتأثر: مفيش كود بيتحمّل من برّه الـasar.
- التحقق من التوقيع: البناء الحالي مش موقّع (شهادة كود مش متاحة). لما تتضاف شهادة،
  ضبط `win.publisherName` في `electron-builder.yml` كافي عشان `electron-updater`
  يفرض التحقق من توقيع المثبّت (Authenticode) قبل التركيب. لحد ساعتها التحقق
  الأساسي هو `sha512` من المانفست.

## النسخة المحمولة (portable)

نسخة `-portable.exe` مبتقدرش تستبدل نفسها. الحالة بتبقى `unsupported` والواجهة
بتقول للمستخدم ينزّل المثبّت الجديد. التحديث التلقائي للمثبّت (NSIS) بس.

## إصدار نسخة جديدة

```bash
# 1) رفع رقم الإصدار
npm version 1.0.1 --no-git-tag-version
git commit -am "release 1.0.1"
git push

# 2) وسم يطابق الرقم — workflow الإصدار بيتأكد إن الوسم = v<package.json version>
git tag v1.0.1
git push origin v1.0.1
```

`.github/workflows/release-windows.yml` بيبني المثبّت + الـportable، بيتأكد من التحصين
(`scripts/verify-hardening.cjs`)، وبينشر `latest.yml` والملفات على الـRelease.

## الإعدادات المخزّنة

| المفتاح | الافتراضي |
| --- | --- |
| `update_auto_check` | `1` (فحص تلقائي عند التشغيل + كل ٦ ساعات) |
| `update_skipped_version` | فاضي |
| `update_last_check_at` | فاضي |
