-- ميزات كل ترخيص: قائمة JSON زي ["reports_export","cloud_backup"].
-- NULL = كل الميزات مفتوحة (السلوك القديم).
ALTER TABLE licenses ADD COLUMN features TEXT;
