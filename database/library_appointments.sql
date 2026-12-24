CREATE TABLE IF NOT EXISTS `material_favorites` (
  `user_id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`,`material_id`),
  KEY `material_id` (`material_id`),
  CONSTRAINT `material_favorites_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `material_favorites_ibfk_2` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `material_folders` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `name` varchar(80) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `folder_title` (`user_id`,`name`),
  UNIQUE KEY `folder_owner` (`user_id`,`id`),
  CONSTRAINT `material_folders_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `material_folder_items` (
  `user_id` char(36) NOT NULL,
  `folder_id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`,`folder_id`,`material_id`),
  KEY `material_owner` (`user_id`,`material_id`),
  KEY `material_id` (`material_id`),
  CONSTRAINT `material_folder_items_ibfk_1` FOREIGN KEY (`user_id`, `folder_id`) REFERENCES `material_folders` (`user_id`, `id`) ON DELETE CASCADE,
  CONSTRAINT `material_folder_items_ibfk_2` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `bars_appointment_state` (
  `user_id` char(36) NOT NULL,
  `profile_hash` char(64) NOT NULL,
  `verified_at` datetime(6) DEFAULT NULL,
  `pending` text,
  `next_check` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`user_id`),
  KEY `appointment_check` (`next_check`),
  CONSTRAINT `bars_appointment_state_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `bars_appointments` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `source_key` char(64) NOT NULL,
  `ciphertext` text NOT NULL,
  `start_at` datetime(6) NOT NULL,
  `remind_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `appointment_owner` (`user_id`,`source_key`),
  KEY `appointment_start` (`user_id`,`start_at`),
  KEY `appointment_due` (`remind_at`),
  CONSTRAINT `bars_appointments_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `bars_appointment_state` (`user_id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
