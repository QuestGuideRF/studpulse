-- StudPulse v131 · MySQL 8.0.25+
-- Существующие expires_at и история уведомлений сохраняются.
SET @studpulse_v131_sql = IF(
    EXISTS (
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'deleted_at'
    ),
    'DO 0',
    'ALTER TABLE notifications ADD COLUMN deleted_at DATETIME(6) DEFAULT NULL'
);
PREPARE studpulse_v131 FROM @studpulse_v131_sql;
EXECUTE studpulse_v131;
DEALLOCATE PREPARE studpulse_v131;

CREATE TABLE IF NOT EXISTS `bars_journal_pending` (
  `effect_key` char(64) NOT NULL,
  PRIMARY KEY (`effect_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
