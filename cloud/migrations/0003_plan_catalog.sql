-- كتالوج الخطط: المصدر الوحيد لأسعار ومدد الخطط.
-- البرنامج بيقراه من GET /plans، واللوحة بتقراه عشان تملّي خانة السعر.
CREATE TABLE IF NOT EXISTS plan_catalog (
  key TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  days INTEGER,
  price_egp REAL NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

INSERT OR REPLACE INTO plan_catalog (key, name_ar, days, price_egp, sort_order) VALUES
  ('daily',     'يومي',              1,    60,    1),
  ('monthly',   'شهري (٣٠ يوم)',     30,   600,   2),
  ('quarterly', 'ربع سنوي (٩٠ يوم)', 90,   1500,  3),
  ('annual',    'سنوي (٣٦٥ يوم)',    365,  4800,  4),
  ('perpetual', 'دائم',              NULL, 12000, 5);
