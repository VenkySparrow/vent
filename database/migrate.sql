-- IHA FinOps — Migration script (MySQL 5.7+ compatible)
-- Run inside mysql client:
--   source C:/path/to/migrate.sql

-- ── Add access_type column (skip if already exists) ──────────
SET @col = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME   = 'aws_accounts'
    AND COLUMN_NAME  = 'access_type'
);
SET @sql = IF(@col = 0,
  "ALTER TABLE aws_accounts ADD COLUMN access_type ENUM('key','role') NOT NULL DEFAULT 'key' AFTER label",
  "SELECT 'access_type already exists' AS status"
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── Add role_arn column ───────────────────────────────────────
SET @col = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME   = 'aws_accounts'
    AND COLUMN_NAME  = 'role_arn'
);
SET @sql = IF(@col = 0,
  "ALTER TABLE aws_accounts ADD COLUMN role_arn VARCHAR(255) NULL AFTER secret_key",
  "SELECT 'role_arn already exists' AS status"
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── Add external_id column ────────────────────────────────────
SET @col = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME   = 'aws_accounts'
    AND COLUMN_NAME  = 'external_id'
);
SET @sql = IF(@col = 0,
  "ALTER TABLE aws_accounts ADD COLUMN external_id VARCHAR(255) NULL AFTER role_arn",
  "SELECT 'external_id already exists' AS status"
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- ── Make access_key / secret_key nullable ─────────────────────
ALTER TABLE aws_accounts
  MODIFY COLUMN access_key VARCHAR(128) NULL,
  MODIFY COLUMN secret_key VARCHAR(255) NULL;

-- ── Verify final structure ────────────────────────────────────
SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME   = 'aws_accounts'
ORDER BY ORDINAL_POSITION;
