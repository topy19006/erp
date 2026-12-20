-- ١) بصمة الجهاز المتوقعة: لو اتحددت، الكود بيتقفل على البصمة دي من أول لحظة
--    ومرفوض على أي جهاز تاني — من غير ما نحتاج أول تفعيل عشان نعرف الجهاز.
ALTER TABLE licenses ADD COLUMN expected_fingerprint TEXT;

-- ٢) خطة المدة التجارية: يومي / شهري (٣٠) / ربع سنوي (٩٠) / سنوي (٣٦٥) / دائم.
ALTER TABLE licenses ADD COLUMN plan TEXT;

-- ٣) السعر بالجنيه المصري (اختياري — فاضي = مش مدفوع/متسجّلش).
ALTER TABLE licenses ADD COLUMN price_egp REAL;
