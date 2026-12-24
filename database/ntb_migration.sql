-- Run on an existing StudPulse database before applying the V137 reader card migration.
CREATE TABLE IF NOT EXISTS `ntb_books` (
  `user_id` char(36) NOT NULL,
  `notice_id` varchar(12) NOT NULL,
  `selection` text NOT NULL,
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`,`notice_id`),
  CONSTRAINT `ntb_book_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `ntb_connections` (
  `session_id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `ciphertext` text NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `next_check` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`session_id`),
  KEY `ntb_user` (`user_id`),
  KEY `ntb_next` (`next_check`),
  CONSTRAINT `ntb_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ntb_session` FOREIGN KEY (`session_id`) REFERENCES `user_sessions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
