# سكرين شوت لكل صفحة + PDF

بيلتقط صورة لكل صفحة في البرنامج من التطبيق المبني فعليًا (مش ماكيت)، وبيطلّع
`allam-erp-pages.pdf` — كل صورة في صفحة لوحدها والاسم فوقها.

```bash
npm run build
ALLAM_USER=admin ALLAM_PASS='كلمة المرور' node scripts/screenshots/capture-pages.mjs
```

- الصور والـPDF بيتحفظوا في `screens/` (مش متتبَّع في git).
- الصور بدقة 1600×1000 @2x.
- `--dev-license` يرقّع `out/main/index.js` مؤقتًا لتخطي الترخيص على جهاز التطوير (اختياري).
- `--no-launch` يتصل بتطبيق شغال بالفعل على `--remote-debugging-port=9222`.
- لو ضفت صفحة جديدة في `App.tsx`، ضيف مسارها واسمها في `PAGES` جوه السكربت.
