-- Apply ntb_migration.sql first. MySQL 8.0 and an existing StudPulse schema are required.
-- Run with the selected StudPulse database. MySQL DDL commits implicitly.

CREATE TABLE IF NOT EXISTS `ntb_reader_cards` (
  `user_id` char(36) NOT NULL,
  `binding_version` char(36) NOT NULL,
  `ciphertext` text NOT NULL,
  `verified_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `ntb_card_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

SET @ntb_ddl = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'ntb_generation'),
  'SELECT 1', 'ALTER TABLE `users` ADD COLUMN `ntb_generation` bigint unsigned NOT NULL DEFAULT 0'
);
PREPARE ntb_upgrade FROM @ntb_ddl;
EXECUTE ntb_upgrade;
DEALLOCATE PREPARE ntb_upgrade;

SET @ntb_ddl = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_sessions' AND COLUMN_NAME = 'ntb_auto_blocked'),
  'SELECT 1', 'ALTER TABLE `user_sessions` ADD COLUMN `ntb_auto_blocked` tinyint(1) NOT NULL DEFAULT 0'
);
PREPARE ntb_upgrade FROM @ntb_ddl;
EXECUTE ntb_upgrade;
DEALLOCATE PREPARE ntb_upgrade;

SET @ntb_ddl = IF(
  EXISTS(SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ntb_connections' AND COLUMN_NAME = 'card_version'),
  'SELECT 1', 'ALTER TABLE `ntb_connections` ADD COLUMN `card_version` char(36) DEFAULT NULL'
);
PREPARE ntb_upgrade FROM @ntb_ddl;
EXECUTE ntb_upgrade;
DEALLOCATE PREPARE ntb_upgrade;
SET @ntb_ddl = NULL;
