SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";
CREATE TABLE `academic_groups` (
  `id` char(36) NOT NULL,
  `university_id` char(36) NOT NULL,
  `canonical_code` varchar(40) NOT NULL,
  `admission_year` smallint NOT NULL,
  `academic_year` varchar(9) NOT NULL,
  `archived_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `announcement_materials` (
  `announcement_id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `api_tokens` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `name` varchar(80) NOT NULL,
  `token_prefix` varchar(16) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `widget_key_ciphertext` text,
  `scopes` json NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `expires_at` datetime(6) DEFAULT NULL,
  `last_used_at` datetime(6) DEFAULT NULL,
  `revoked_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `scriptable_widgets` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `name` varchar(80) NOT NULL,
  `config` json NOT NULL,
  `revision` int NOT NULL DEFAULT '1',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `disabled_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `assessments` (
  `id` char(36) NOT NULL,
  `subject_id` char(36) NOT NULL,
  `external_id` varchar(100) NOT NULL,
  `title` varchar(180) NOT NULL,
  `topic` varchar(240) DEFAULT NULL,
  `weight` decimal(12,6) DEFAULT NULL,
  `max_score` decimal(16,6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `audit_events` (
  `id` char(36) NOT NULL,
  `actor_user_id` char(36) DEFAULT NULL,
  `target_group_id` char(36) DEFAULT NULL,
  `action` varchar(80) NOT NULL,
  `target_type` varchar(40) DEFAULT NULL,
  `target_id` char(36) DEFAULT NULL,
  `occurred_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `result` varchar(40) NOT NULL,
  `correlation_id` varchar(64) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `bars_academic_watch` (
  `user_id` char(36) NOT NULL,
  `resource` varchar(16) NOT NULL,
  `next_check_at` datetime(6) NOT NULL,
  `observed_state` json DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `bars_accounts` (
  `login_key` char(64) NOT NULL,
  `login` varchar(100) NOT NULL,
  `user_id` char(36) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `verified_at` datetime(6) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `bars_auth_flows` (
  `token_hash` char(64) NOT NULL,
  `browser_hash` char(64) NOT NULL,
  `ciphertext` mediumtext NOT NULL,
  `expires_at` datetime(6) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `bars_rating_points` (
  `user_id` char(36) NOT NULL,
  `semester` varchar(50) NOT NULL,
  `metric` varchar(20) NOT NULL,
  `observed_date` date NOT NULL,
  `value` decimal(16,6) NOT NULL,
  `observed_at` datetime(6) NOT NULL,
  `explanation_json` json DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `buildings` (
  `id` char(36) NOT NULL,
  `university_id` char(36) NOT NULL,
  `name` varchar(120) NOT NULL,
  `address` varchar(240) NOT NULL,
  `lat` decimal(10,7) DEFAULT NULL,
  `lon` decimal(10,7) DEFAULT NULL,
  `source_url` varchar(500) DEFAULT NULL,
  `location_verified` tinyint(1) NOT NULL DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `calendar_subscriptions` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `membership_id` char(36) DEFAULT NULL,
  `token_hash` char(64) NOT NULL,
  `include_homework` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `expires_at` datetime(6) NOT NULL,
  `revoked_at` datetime(6) DEFAULT NULL,
  `ruz_group` varchar(40) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `class_meetings` (
  `id` char(36) NOT NULL,
  `provider` varchar(40) NOT NULL,
  `provider_external_id` varchar(100) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `subject_id` char(36) NOT NULL,
  `room_id` char(36) DEFAULT NULL,
  `subgroup_id` char(36) DEFAULT NULL,
  `start_at` datetime(6) NOT NULL,
  `end_at` datetime(6) NOT NULL,
  `class_type` varchar(40) NOT NULL,
  `topic` varchar(240) DEFAULT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'scheduled',
  `source` varchar(40) NOT NULL,
  `last_synced_at` datetime(6) NOT NULL,
  `revision` int NOT NULL DEFAULT '1'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `content_reports` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `target_type` varchar(30) NOT NULL,
  `target_id` char(36) NOT NULL,
  `reason` varchar(500) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_entries` (
  `id` char(36) NOT NULL,
  `root_id` char(36) NOT NULL,
  `remote_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `parent_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `material_id` char(36) DEFAULT NULL,
  `local_file_id` char(36) DEFAULT NULL,
  `base_file_id` char(36) DEFAULT NULL,
  `replaces_id` char(36) DEFAULT NULL,
  `upload_file_id` char(36) DEFAULT NULL,
  `upload_session` text,
  `name` varchar(240) NOT NULL,
  `mime_type` varchar(120) DEFAULT NULL,
  `size_bytes` bigint UNSIGNED DEFAULT NULL,
  `sha256` char(64) DEFAULT NULL,
  `local_metadata` char(64) DEFAULT NULL,
  `remote_version` varchar(40) DEFAULT NULL,
  `remote_modified_at` varchar(40) DEFAULT NULL,
  `synced_at` datetime(6) DEFAULT NULL,
  `last_direction` varchar(12) DEFAULT NULL,
  `state` varchar(24) NOT NULL DEFAULT 'pending',
  `resolution` varchar(16) DEFAULT NULL,
  `error_code` varchar(60) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_events` (
  `id` bigint UNSIGNED NOT NULL,
  `run_id` char(36) NOT NULL,
  `entry_id` char(36) DEFAULT NULL,
  `direction` varchar(12) NOT NULL,
  `event` varchar(32) NOT NULL,
  `name` varchar(240) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `error_code` varchar(60) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_roots` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `account_key` char(64) NOT NULL,
  `folder_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `folder_name` varchar(255) NOT NULL,
  `page_token` text,
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `last_success_at` datetime(6) DEFAULT NULL,
  `backup_hash` char(64) DEFAULT NULL,
  `next_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `tree_ready` tinyint(1) NOT NULL DEFAULT 0,
  `subjects_seeded` tinyint(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_runs` (
  `id` char(36) NOT NULL,
  `root_id` char(36) NOT NULL,
  `direction` varchar(12) NOT NULL,
  `initiator` varchar(12) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `stage` varchar(16) NOT NULL DEFAULT 'start',
  `progress` json NOT NULL,
  `checkpoint` json NOT NULL,
  `error_code` varchar(60) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `started_at` datetime(6) DEFAULT NULL,
  `finished_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_versions` (
  `root_id` char(36) NOT NULL,
  `file_id` char(36) NOT NULL,
  `remote_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `revision_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `google_backup_jobs` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `status` varchar(40) NOT NULL,
  `started_at` datetime(6) DEFAULT NULL,
  `finished_at` datetime(6) DEFAULT NULL,
  `remote_file_id` varchar(191) DEFAULT NULL,
  `error_redacted` varchar(240) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `google_connections` (
  `user_id` char(36) NOT NULL,
  `google_subject` varchar(191) DEFAULT NULL,
  `scopes` json NOT NULL,
  `tokens_encrypted` mediumtext NOT NULL,
  `expiry` datetime(6) DEFAULT NULL,
  `revoked_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `google_drive_copies` (
  `material_file_id` char(36) NOT NULL,
  `recipient_user_id` char(36) NOT NULL,
  `account_key` char(64) NOT NULL,
  `drive_id` varchar(160) DEFAULT NULL,
  `web_view_link` varchar(512) DEFAULT NULL,
  `folder_drive_id` varchar(160) DEFAULT NULL,
  `sha256` char(64) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `attempts` int UNSIGNED NOT NULL DEFAULT '0',
  `last_error_code` varchar(60) DEFAULT NULL,
  `upload_session_encrypted` text,
  `upload_offset` bigint UNSIGNED NOT NULL DEFAULT '0',
  `synced_at` datetime(6) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `google_drive_folders` (
  `user_id` char(36) NOT NULL,
  `account_key` char(64) NOT NULL,
  `folder_key` varchar(100) NOT NULL,
  `parent_key` varchar(100) DEFAULT NULL,
  `drive_id` varchar(160) DEFAULT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `group_announcements` (
  `id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `author_user_id` char(36) NOT NULL,
  `title` varchar(180) NOT NULL,
  `body` text NOT NULL,
  `revision` int NOT NULL DEFAULT '1',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `deleted_at` datetime(6) DEFAULT NULL,
  `subject_id` char(36) DEFAULT NULL,
  `related_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `group_memberships` (
  `id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `role` varchar(24) NOT NULL DEFAULT 'student',
  `verified_source` varchar(240) NOT NULL,
  `verified_at` datetime(6) NOT NULL,
  `valid_from` datetime(6) NOT NULL,
  `valid_to` datetime(6) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `group_rating_profiles` (
  `user_id` char(36) NOT NULL,
  `group_id` char(36) DEFAULT NULL,
  `term_id` char(36) DEFAULT NULL,
  `average_score` decimal(4,2) DEFAULT NULL,
  `subjects_json` json DEFAULT NULL,
  `absence_count` int unsigned DEFAULT NULL,
  `attendance_json` json DEFAULT NULL,
  `attendance_observed_at` datetime DEFAULT NULL,
  `observed_at` datetime DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `group_rating_reports` (
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `roster` json NOT NULL,
  `report_at` datetime(6) DEFAULT NULL,
  `checked_at` datetime(6) NOT NULL,
  `last_error` varchar(40) DEFAULT NULL,
  `source_role` varchar(16) DEFAULT NULL,
  `source_user_id` char(36) DEFAULT NULL,
  PRIMARY KEY (`group_id`,`term_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `headman_attendance_drafts` (
  `id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `class_draft_id` char(36) NOT NULL,
  `creator_user_id` char(36) NOT NULL,
  `roster_snapshot` json NOT NULL,
  `marks_json` json NOT NULL,
  `status` varchar(30) NOT NULL DEFAULT 'local_draft',
  `revision` int NOT NULL DEFAULT '1'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `headman_class_drafts` (
  `id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `creator_user_id` char(36) NOT NULL,
  `source_meeting_id` char(36) DEFAULT NULL,
  `payload_json` json NOT NULL,
  `state` varchar(30) NOT NULL DEFAULT 'local_draft',
  `revision` int NOT NULL DEFAULT '1',
  `submitted_external_id` varchar(100) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `ruz_lesson_id` char(64) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `homework` (
  `id` char(36) NOT NULL,
  `group_id` char(36) DEFAULT NULL,
  `term_id` char(36) DEFAULT NULL,
  `subject_id` char(36) DEFAULT NULL,
  `linked_meeting_id` char(36) DEFAULT NULL,
  `author_user_id` char(36) NOT NULL,
  `title` varchar(180) NOT NULL,
  `description` text NOT NULL,
  `due_at` datetime(6) DEFAULT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'published',
  `revision` int NOT NULL DEFAULT '1',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `deleted_at` datetime(6) DEFAULT NULL,
  `ruz_lesson_id` char(64) DEFAULT NULL,
  `ruz_lesson_date` date DEFAULT NULL,
  `ruz_subject_title` varchar(240) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `homework_attachments` (
  `homework_id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `homework_completions` (
  `homework_id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `completed_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `homework_examples` (
  `id` char(36) NOT NULL,
  `homework_id` char(36) NOT NULL,
  `uploader_user_id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL,
  `title` varchar(180) NOT NULL,
  `description` text NOT NULL,
  `published_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `deleted_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `homework_versions` (
  `id` char(36) NOT NULL,
  `homework_id` char(36) NOT NULL,
  `editor_user_id` char(36) NOT NULL,
  `old_data` json NOT NULL,
  `new_data` json NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `bars_journal_pending` (
  `effect_key` char(64) NOT NULL,
  `lease_token` char(32) DEFAULT NULL,
  `lease_until` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`effect_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `idempotency_keys` (
  `user_id` char(36) NOT NULL,
  `key_hash` char(64) NOT NULL,
  `request_hash` char(64) NOT NULL,
  `response_json` mediumtext,
  `expires_at` datetime(6) NOT NULL,
  `state` enum('legacy','retryable','running','completed','protected') NOT NULL DEFAULT 'legacy'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `lesson_teachers` (
  `meeting_id` char(36) NOT NULL,
  `teacher_id` char(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `materials` (
  `id` char(36) NOT NULL,
  `owner_user_id` char(36) NOT NULL,
  `group_id` char(36) DEFAULT NULL,
  `term_id` char(36) DEFAULT NULL,
  `subject_id` char(36) DEFAULT NULL,
  `visibility` varchar(16) NOT NULL,
  `title` varchar(180) NOT NULL,
  `description` text NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `deleted_at` datetime(6) DEFAULT NULL,
  `category` varchar(20) NOT NULL DEFAULT 'materials',
  `course_title` varchar(240) DEFAULT NULL,
  `library_subject` varchar(16) DEFAULT NULL,
  `library_variant` char(64) DEFAULT NULL,
  `library_teacher` varchar(180) DEFAULT NULL,
  `drive_root_id` char(36) DEFAULT NULL,
  `drive_parent_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  KEY `material_drive_folder` (`drive_root_id`,`drive_parent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `material_files` (
  `id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL,
  `storage_key` char(36) NOT NULL,
  `original_name` varchar(240) NOT NULL,
  `mime_type` varchar(120) NOT NULL,
  `size_bytes` bigint UNSIGNED NOT NULL,
  `checksum_sha256` char(64) NOT NULL,
  `version` int NOT NULL,
  `file_status` enum('available','deleted') NOT NULL DEFAULT 'available',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `material_lessons` (
  `material_id` char(36) NOT NULL,
  `meeting_id` char(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `mpei_mail_connections` (
  `session_id` char(36) NOT NULL,
  `generation` char(36) NOT NULL,
  `ciphertext` text NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `poll_enabled` tinyint(1) NOT NULL DEFAULT '0',
  `uid_validity` bigint UNSIGNED NOT NULL,
  `uid_next` bigint UNSIGNED NOT NULL,
  `last_synced_at` datetime(6) DEFAULT NULL,
  `next_check_at` datetime(6) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `notifications` (
  `id` char(36) NOT NULL,
  `recipient_user_id` char(36) NOT NULL,
  `type` varchar(40) NOT NULL,
  `title` varchar(180) NOT NULL,
  `body` varchar(500) NOT NULL,
  `related_type` varchar(40) DEFAULT NULL,
  `related_id` char(36) DEFAULT NULL,
  `dedupe_key` varchar(191) NOT NULL,
  `received_at` datetime(6) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `read_at` datetime(6) DEFAULT NULL,
  `expires_at` datetime(6) DEFAULT NULL,
  `deleted_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `oauth_states` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `provider` varchar(32) NOT NULL,
  `hashed_nonce` char(64) NOT NULL,
  `verifier_encrypted` text NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `used_at` datetime(6) DEFAULT NULL,
  `session_id` char(36) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `provider_connections` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `provider` varchar(40) NOT NULL,
  `external_id` varchar(191) DEFAULT NULL,
  `connection_status` varchar(40) NOT NULL,
  `scopes` json NOT NULL,
  `last_verified_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `provider_credentials` (
  `id` char(36) NOT NULL,
  `connection_id` char(36) NOT NULL,
  `ciphertext` mediumblob NOT NULL,
  `key_version` varchar(20) NOT NULL,
  `expires_at` datetime(6) DEFAULT NULL,
  `study_cache_ciphertext` mediumblob,
  `study_cache_expires_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `push_subscriptions` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `endpoint_hash` char(64) NOT NULL,
  `endpoint_ciphertext` text NOT NULL,
  `keys_encrypted` text NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `session_id` char(36) DEFAULT NULL,
  `subscribed_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `last_success_at` datetime(6) DEFAULT NULL,
  `last_mail_success_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `rate_limits` (
  `bucket` char(64) NOT NULL,
  `window_start` bigint NOT NULL,
  `hits` int NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `rooms` (
  `id` char(36) NOT NULL,
  `building_id` char(36) NOT NULL,
  `official_room_code` varchar(40) NOT NULL,
  `floor` smallint DEFAULT NULL,
  `location_verified` tinyint(1) NOT NULL DEFAULT '0'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `student_subgroups` (
  `id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `name` varchar(80) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `subgroup_memberships` (
  `subgroup_id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `subjects` (
  `id` char(36) NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `provider` varchar(40) NOT NULL,
  `external_id` varchar(100) NOT NULL,
  `title` varchar(180) NOT NULL,
  `short_title` varchar(60) DEFAULT NULL,
  `topics` json DEFAULT NULL,
  `archived_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `sync_runs` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `provider` varchar(40) NOT NULL,
  `resource` varchar(40) NOT NULL,
  `trigger_type` varchar(24) NOT NULL,
  `started_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `ended_at` datetime(6) DEFAULT NULL,
  `status` varchar(40) NOT NULL,
  `rows_changed` int NOT NULL DEFAULT '0',
  `error_code` varchar(60) DEFAULT NULL,
  `redacted_message` varchar(240) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `teachers` (
  `id` char(36) NOT NULL,
  `university_id` char(36) NOT NULL,
  `provider` varchar(40) NOT NULL,
  `external_id` varchar(100) NOT NULL,
  `name` varchar(180) NOT NULL,
  `department` varchar(180) DEFAULT NULL,
  `contacts_allowed` json DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `terms` (
  `id` char(36) NOT NULL,
  `university_id` char(36) NOT NULL,
  `academic_year` varchar(9) NOT NULL,
  `season` varchar(16) NOT NULL,
  `begins_at` date NOT NULL,
  `ends_at` date NOT NULL,
  `archived_at` datetime(6) DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `universities` (
  `id` char(36) NOT NULL,
  `code` varchar(40) NOT NULL,
  `name` varchar(200) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `users` (
  `id` char(36) NOT NULL,
  `external_subject` varchar(191) DEFAULT NULL,
  `provider` varchar(40) DEFAULT NULL,
  `display_name` varchar(120) NOT NULL,
  `app_role` varchar(20) NOT NULL DEFAULT 'student',
  `university_verified_at` datetime(6) DEFAULT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'active',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `avatar_jpeg` mediumblob,
  `avatar_version` char(36) DEFAULT NULL,
  `ntb_generation` bigint unsigned NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `user_preferences` (
  `user_id` char(36) NOT NULL,
  `preferences` json NOT NULL,
  `revision` int NOT NULL DEFAULT '1',
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `user_sessions` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `session_token_hash` char(64) NOT NULL,
  `device_label` varchar(100) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `authenticated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `expires_at` datetime(6) NOT NULL,
  `revoked_at` datetime(6) DEFAULT NULL,
  `last_seen_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `ntb_auto_blocked` tinyint(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
ALTER TABLE `academic_groups`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `university_id` (`university_id`,`canonical_code`,`academic_year`);
ALTER TABLE `announcement_materials`
  ADD PRIMARY KEY (`announcement_id`,`material_id`),
  ADD KEY `material_id` (`material_id`);
ALTER TABLE `api_tokens`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `token_hash` (`token_hash`),
  ADD KEY `user_id` (`user_id`,`revoked_at`);
ALTER TABLE `scriptable_widgets`
  ADD PRIMARY KEY (`id`),
  ADD KEY `scriptable_widgets_user_state` (`user_id`,`disabled_at`,`updated_at`);
ALTER TABLE `assessments`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `subject_id` (`subject_id`,`external_id`);
ALTER TABLE `audit_events`
  ADD PRIMARY KEY (`id`),
  ADD KEY `actor_user_id` (`actor_user_id`,`occurred_at`),
  ADD KEY `target_group_id` (`target_group_id`,`occurred_at`),
  ADD KEY `audit_expiry` (`occurred_at`);
ALTER TABLE `bars_academic_watch`
  ADD PRIMARY KEY (`user_id`,`resource`);
ALTER TABLE `bars_accounts`
  ADD PRIMARY KEY (`login_key`),
  ADD KEY `user_id` (`user_id`);
ALTER TABLE `bars_auth_flows`
  ADD PRIMARY KEY (`token_hash`),
  ADD KEY `expires_at` (`expires_at`);
ALTER TABLE `bars_rating_points`
  ADD PRIMARY KEY (`user_id`,`semester`,`metric`,`observed_date`);
ALTER TABLE `buildings`
  ADD PRIMARY KEY (`id`),
  ADD KEY `university_id` (`university_id`);
ALTER TABLE `calendar_subscriptions`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `token_hash` (`token_hash`),
  ADD KEY `membership_id` (`membership_id`),
  ADD KEY `user_id` (`user_id`,`revoked_at`);
ALTER TABLE `class_meetings`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `provider` (`provider`,`group_id`,`term_id`,`provider_external_id`),
  ADD KEY `group_id` (`group_id`,`term_id`,`start_at`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `subject_id` (`subject_id`),
  ADD KEY `room_id` (`room_id`),
  ADD KEY `subgroup_id` (`subgroup_id`);
ALTER TABLE `content_reports`
  ADD PRIMARY KEY (`id`),
  ADD KEY `user_id` (`user_id`);
ALTER TABLE `drive_sync_entries`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `drive_sync_file` (`root_id`,`remote_id`),
  ADD UNIQUE KEY `drive_sync_local` (`root_id`,`local_file_id`),
  ADD KEY `drive_sync_material` (`material_id`),
  ADD KEY `drive_sync_cursor` (`root_id`,`id`),
  ADD KEY `drive_sync_replacement` (`root_id`,`replaces_id`,`upload_file_id`),
  ADD KEY `local_file_id` (`local_file_id`),
  ADD KEY `base_file_id` (`base_file_id`);
ALTER TABLE `drive_sync_events`
  ADD PRIMARY KEY (`id`),
  ADD KEY `drive_sync_event_run` (`run_id`,`id`),
  ADD KEY `entry_id` (`entry_id`);
ALTER TABLE `drive_sync_roots`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `drive_sync_remote` (`account_key`,`folder_id`),
  ADD KEY `drive_sync_owner` (`user_id`,`active`),
  ADD KEY `group_id` (`group_id`),
  ADD KEY `term_id` (`term_id`);
ALTER TABLE `drive_sync_runs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `drive_sync_run_history` (`root_id`,`created_at`),
  ADD KEY `drive_sync_queue` (`status`);
ALTER TABLE `drive_sync_versions`
  ADD PRIMARY KEY (`root_id`,`file_id`),
  ADD KEY `file_id` (`file_id`);
ALTER TABLE `google_backup_jobs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `user_id` (`user_id`);
ALTER TABLE `google_connections`
  ADD PRIMARY KEY (`user_id`);
ALTER TABLE `google_drive_copies`
  ADD PRIMARY KEY (`material_file_id`,`recipient_user_id`),
  ADD KEY `drive_copies_recipient` (`recipient_user_id`,`account_key`,`status`),
  ADD KEY `drive_copies_error` (`recipient_user_id`,`account_key`,`last_error_code`,`updated_at`);
ALTER TABLE `google_drive_folders`
  ADD PRIMARY KEY (`user_id`,`account_key`,`folder_key`);
ALTER TABLE `group_announcements`
  ADD PRIMARY KEY (`id`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `author_user_id` (`author_user_id`),
  ADD KEY `group_id` (`group_id`,`term_id`,`created_at`),
  ADD KEY `fk_announcement_subject` (`subject_id`);
ALTER TABLE `group_memberships`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `group_id` (`group_id`,`user_id`,`term_id`,`valid_from`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `user_id` (`user_id`,`valid_to`),
  ADD KEY `group_id_2` (`group_id`,`term_id`,`valid_to`);
ALTER TABLE `group_rating_profiles`
  ADD PRIMARY KEY (`user_id`),
  ADD KEY `group_rating_board` (`group_id`,`term_id`,`average_score`),
  ADD KEY `group_rating_term` (`term_id`);
ALTER TABLE `headman_attendance_drafts`
  ADD PRIMARY KEY (`id`),
  ADD KEY `group_id` (`group_id`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `class_draft_id` (`class_draft_id`),
  ADD KEY `creator_user_id` (`creator_user_id`);
ALTER TABLE `headman_class_drafts`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `group_id` (`group_id`,`term_id`,`source_meeting_id`),
  ADD UNIQUE KEY `headman_ruz` (`group_id`,`term_id`,`ruz_lesson_id`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `creator_user_id` (`creator_user_id`),
  ADD KEY `source_meeting_id` (`source_meeting_id`);
ALTER TABLE `homework`
  ADD PRIMARY KEY (`id`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `subject_id` (`subject_id`),
  ADD KEY `linked_meeting_id` (`linked_meeting_id`),
  ADD KEY `group_id` (`group_id`,`term_id`,`due_at`,`id`),
  ADD KEY `author_user_id` (`author_user_id`,`updated_at`),
  ADD KEY `homework_ruz` (`author_user_id`,`ruz_lesson_date`,`ruz_lesson_id`),
  ADD KEY `homework_due` (`due_at`);
ALTER TABLE `homework_attachments`
  ADD PRIMARY KEY (`homework_id`,`material_id`),
  ADD KEY `material_id` (`material_id`);
ALTER TABLE `homework_completions`
  ADD PRIMARY KEY (`homework_id`,`user_id`),
  ADD KEY `user_id` (`user_id`);
ALTER TABLE `homework_examples`
  ADD PRIMARY KEY (`id`),
  ADD KEY `homework_id` (`homework_id`),
  ADD KEY `uploader_user_id` (`uploader_user_id`),
  ADD KEY `material_id` (`material_id`);
ALTER TABLE `homework_versions`
  ADD PRIMARY KEY (`id`),
  ADD KEY `homework_id` (`homework_id`),
  ADD KEY `editor_user_id` (`editor_user_id`);
ALTER TABLE `idempotency_keys`
  ADD PRIMARY KEY (`user_id`,`key_hash`),
  ADD KEY `idempotency_expiry` (`expires_at`);
ALTER TABLE `lesson_teachers`
  ADD PRIMARY KEY (`meeting_id`,`teacher_id`),
  ADD KEY `teacher_id` (`teacher_id`);
ALTER TABLE `materials`
  ADD PRIMARY KEY (`id`),
  ADD KEY `term_id` (`term_id`),
  ADD KEY `subject_id` (`subject_id`),
  ADD KEY `group_id` (`group_id`,`term_id`,`updated_at`),
  ADD KEY `owner_user_id` (`owner_user_id`,`updated_at`);
ALTER TABLE `material_files`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `storage_key` (`storage_key`),
  ADD UNIQUE KEY `material_id` (`material_id`,`version`),
  ADD KEY `material_checksum` (`checksum_sha256`);
ALTER TABLE `material_lessons`
  ADD PRIMARY KEY (`material_id`,`meeting_id`),
  ADD KEY `meeting_id` (`meeting_id`);
ALTER TABLE `mpei_mail_connections`
  ADD PRIMARY KEY (`session_id`),
  ADD KEY `mpei_mail_due` (`poll_enabled`,`next_check_at`),
  ADD KEY `mpei_mail_expiry` (`expires_at`);
ALTER TABLE `notifications`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `recipient_user_id` (`recipient_user_id`,`dedupe_key`),
  ADD KEY `recipient_user_id_2` (`recipient_user_id`,`created_at`,`id`),
  ADD KEY `notifications_unread` (`recipient_user_id`,`read_at`,`created_at`),
  ADD KEY `notifications_expiry` (`created_at`);
ALTER TABLE `oauth_states`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `hashed_nonce` (`hashed_nonce`),
  ADD KEY `user_id` (`user_id`),
  ADD KEY `fk_oauth_browser_session` (`session_id`);
ALTER TABLE `provider_connections`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `user_id` (`user_id`,`provider`);
ALTER TABLE `provider_credentials`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `connection_id` (`connection_id`);
ALTER TABLE `push_subscriptions`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `endpoint_hash` (`endpoint_hash`),
  ADD KEY `user_id` (`user_id`);
ALTER TABLE `rate_limits`
  ADD PRIMARY KEY (`bucket`,`window_start`),
  ADD KEY `rate_expiry` (`window_start`);
ALTER TABLE `rooms`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `building_id` (`building_id`,`official_room_code`);
ALTER TABLE `student_subgroups`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `group_id` (`group_id`,`term_id`,`name`),
  ADD KEY `term_id` (`term_id`);
ALTER TABLE `subgroup_memberships`
  ADD PRIMARY KEY (`subgroup_id`,`user_id`),
  ADD KEY `user_id` (`user_id`);
ALTER TABLE `subjects`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `group_id` (`group_id`,`term_id`,`provider`,`external_id`),
  ADD KEY `term_id` (`term_id`);
ALTER TABLE `sync_runs`
  ADD PRIMARY KEY (`id`),
  ADD KEY `user_id` (`user_id`,`started_at`);
ALTER TABLE `teachers`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `university_id` (`university_id`,`provider`,`external_id`);
ALTER TABLE `terms`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `university_id` (`university_id`,`academic_year`,`season`);
ALTER TABLE `universities`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `code` (`code`);
ALTER TABLE `users`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `provider` (`provider`,`external_subject`);
ALTER TABLE `user_preferences`
  ADD PRIMARY KEY (`user_id`);
ALTER TABLE `user_sessions`
  ADD PRIMARY KEY (`id`),
  ADD UNIQUE KEY `session_token_hash` (`session_token_hash`),
  ADD KEY `user_id` (`user_id`,`revoked_at`,`expires_at`);
ALTER TABLE `drive_sync_events`
  MODIFY `id` bigint UNSIGNED NOT NULL AUTO_INCREMENT;
ALTER TABLE `academic_groups`
  ADD CONSTRAINT `academic_groups_ibfk_1` FOREIGN KEY (`university_id`) REFERENCES `universities` (`id`);
ALTER TABLE `announcement_materials`
  ADD CONSTRAINT `announcement_materials_ibfk_1` FOREIGN KEY (`announcement_id`) REFERENCES `group_announcements` (`id`),
  ADD CONSTRAINT `announcement_materials_ibfk_2` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`);
ALTER TABLE `api_tokens`
  ADD CONSTRAINT `api_tokens_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `scriptable_widgets`
  ADD CONSTRAINT `scriptable_widgets_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `assessments`
  ADD CONSTRAINT `assessments_ibfk_1` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`);
ALTER TABLE `bars_academic_watch`
  ADD CONSTRAINT `fk_bars_academic_watch_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `bars_rating_points`
  ADD CONSTRAINT `bars_rating_points_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `buildings`
  ADD CONSTRAINT `buildings_ibfk_1` FOREIGN KEY (`university_id`) REFERENCES `universities` (`id`);
ALTER TABLE `calendar_subscriptions`
  ADD CONSTRAINT `calendar_subscriptions_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `calendar_subscriptions_ibfk_2` FOREIGN KEY (`membership_id`) REFERENCES `group_memberships` (`id`);
ALTER TABLE `class_meetings`
  ADD CONSTRAINT `class_meetings_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `class_meetings_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`),
  ADD CONSTRAINT `class_meetings_ibfk_3` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`),
  ADD CONSTRAINT `class_meetings_ibfk_4` FOREIGN KEY (`room_id`) REFERENCES `rooms` (`id`),
  ADD CONSTRAINT `class_meetings_ibfk_5` FOREIGN KEY (`subgroup_id`) REFERENCES `student_subgroups` (`id`);
ALTER TABLE `content_reports`
  ADD CONSTRAINT `content_reports_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`);
ALTER TABLE `drive_sync_entries`
  ADD CONSTRAINT `drive_sync_entries_ibfk_1` FOREIGN KEY (`root_id`) REFERENCES `drive_sync_roots` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `drive_sync_entries_ibfk_2` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `drive_sync_entries_ibfk_3` FOREIGN KEY (`local_file_id`) REFERENCES `material_files` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `drive_sync_entries_ibfk_4` FOREIGN KEY (`base_file_id`) REFERENCES `material_files` (`id`) ON DELETE SET NULL;
ALTER TABLE `drive_sync_events`
  ADD CONSTRAINT `drive_sync_events_ibfk_1` FOREIGN KEY (`run_id`) REFERENCES `drive_sync_runs` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `drive_sync_events_ibfk_2` FOREIGN KEY (`entry_id`) REFERENCES `drive_sync_entries` (`id`) ON DELETE SET NULL;
ALTER TABLE `drive_sync_roots`
  ADD CONSTRAINT `drive_sync_roots_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `drive_sync_roots_ibfk_2` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `drive_sync_roots_ibfk_3` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`);
ALTER TABLE `drive_sync_runs`
  ADD CONSTRAINT `drive_sync_runs_ibfk_1` FOREIGN KEY (`root_id`) REFERENCES `drive_sync_roots` (`id`) ON DELETE CASCADE;
ALTER TABLE `drive_sync_versions`
  ADD CONSTRAINT `drive_sync_versions_ibfk_1` FOREIGN KEY (`root_id`) REFERENCES `drive_sync_roots` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `drive_sync_versions_ibfk_2` FOREIGN KEY (`file_id`) REFERENCES `material_files` (`id`) ON DELETE CASCADE;
ALTER TABLE `google_backup_jobs`
  ADD CONSTRAINT `google_backup_jobs_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `google_connections`
  ADD CONSTRAINT `google_connections_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `google_drive_copies`
  ADD CONSTRAINT `drive_copies_file_fk` FOREIGN KEY (`material_file_id`) REFERENCES `material_files` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `drive_copies_user_fk` FOREIGN KEY (`recipient_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `google_drive_folders`
  ADD CONSTRAINT `drive_folders_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `group_announcements`
  ADD CONSTRAINT `fk_announcement_subject` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`),
  ADD CONSTRAINT `group_announcements_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `group_announcements_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`),
  ADD CONSTRAINT `group_announcements_ibfk_3` FOREIGN KEY (`author_user_id`) REFERENCES `users` (`id`);
ALTER TABLE `group_memberships`
  ADD CONSTRAINT `group_memberships_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `group_memberships_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `group_memberships_ibfk_3` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`);
ALTER TABLE `group_rating_profiles`
  ADD CONSTRAINT `group_rating_group` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `group_rating_semester` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `group_rating_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `group_rating_reports`
  ADD CONSTRAINT `group_rating_reports_group` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `group_rating_reports_term` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`) ON DELETE CASCADE;
ALTER TABLE `headman_attendance_drafts`
  ADD CONSTRAINT `headman_attendance_drafts_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `headman_attendance_drafts_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`),
  ADD CONSTRAINT `headman_attendance_drafts_ibfk_3` FOREIGN KEY (`class_draft_id`) REFERENCES `headman_class_drafts` (`id`),
  ADD CONSTRAINT `headman_attendance_drafts_ibfk_4` FOREIGN KEY (`creator_user_id`) REFERENCES `users` (`id`);
ALTER TABLE `headman_class_drafts`
  ADD CONSTRAINT `headman_class_drafts_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `headman_class_drafts_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`),
  ADD CONSTRAINT `headman_class_drafts_ibfk_3` FOREIGN KEY (`creator_user_id`) REFERENCES `users` (`id`),
  ADD CONSTRAINT `headman_class_drafts_ibfk_4` FOREIGN KEY (`source_meeting_id`) REFERENCES `class_meetings` (`id`);
ALTER TABLE `homework`
  ADD CONSTRAINT `homework_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `homework_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`),
  ADD CONSTRAINT `homework_ibfk_3` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`),
  ADD CONSTRAINT `homework_ibfk_4` FOREIGN KEY (`linked_meeting_id`) REFERENCES `class_meetings` (`id`),
  ADD CONSTRAINT `homework_ibfk_5` FOREIGN KEY (`author_user_id`) REFERENCES `users` (`id`);
ALTER TABLE `homework_attachments`
  ADD CONSTRAINT `homework_attachments_ibfk_1` FOREIGN KEY (`homework_id`) REFERENCES `homework` (`id`),
  ADD CONSTRAINT `homework_attachments_ibfk_2` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`);
ALTER TABLE `homework_completions`
  ADD CONSTRAINT `homework_completions_ibfk_1` FOREIGN KEY (`homework_id`) REFERENCES `homework` (`id`),
  ADD CONSTRAINT `homework_completions_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `homework_examples`
  ADD CONSTRAINT `homework_examples_ibfk_1` FOREIGN KEY (`homework_id`) REFERENCES `homework` (`id`),
  ADD CONSTRAINT `homework_examples_ibfk_2` FOREIGN KEY (`uploader_user_id`) REFERENCES `users` (`id`),
  ADD CONSTRAINT `homework_examples_ibfk_3` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`);
ALTER TABLE `homework_versions`
  ADD CONSTRAINT `homework_versions_ibfk_1` FOREIGN KEY (`homework_id`) REFERENCES `homework` (`id`),
  ADD CONSTRAINT `homework_versions_ibfk_2` FOREIGN KEY (`editor_user_id`) REFERENCES `users` (`id`);
ALTER TABLE `idempotency_keys`
  ADD CONSTRAINT `idempotency_keys_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `lesson_teachers`
  ADD CONSTRAINT `lesson_teachers_ibfk_1` FOREIGN KEY (`meeting_id`) REFERENCES `class_meetings` (`id`),
  ADD CONSTRAINT `lesson_teachers_ibfk_2` FOREIGN KEY (`teacher_id`) REFERENCES `teachers` (`id`);
ALTER TABLE `materials`
  ADD CONSTRAINT `materials_ibfk_1` FOREIGN KEY (`owner_user_id`) REFERENCES `users` (`id`),
  ADD CONSTRAINT `materials_ibfk_2` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `materials_ibfk_3` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`),
  ADD CONSTRAINT `materials_ibfk_4` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`);
ALTER TABLE `material_files`
  ADD CONSTRAINT `material_files_ibfk_1` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`);
ALTER TABLE `material_lessons`
  ADD CONSTRAINT `material_lessons_ibfk_1` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`),
  ADD CONSTRAINT `material_lessons_ibfk_2` FOREIGN KEY (`meeting_id`) REFERENCES `class_meetings` (`id`);
ALTER TABLE `mpei_mail_connections`
  ADD CONSTRAINT `mpei_mail_session` FOREIGN KEY (`session_id`) REFERENCES `user_sessions` (`id`) ON DELETE CASCADE;
ALTER TABLE `notifications`
  ADD CONSTRAINT `notifications_ibfk_1` FOREIGN KEY (`recipient_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `oauth_states`
  ADD CONSTRAINT `fk_oauth_browser_session` FOREIGN KEY (`session_id`) REFERENCES `user_sessions` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `oauth_states_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `provider_connections`
  ADD CONSTRAINT `provider_connections_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `provider_credentials`
  ADD CONSTRAINT `provider_credentials_ibfk_1` FOREIGN KEY (`connection_id`) REFERENCES `provider_connections` (`id`) ON DELETE CASCADE;
ALTER TABLE `push_subscriptions`
  ADD CONSTRAINT `push_subscriptions_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `rooms`
  ADD CONSTRAINT `rooms_ibfk_1` FOREIGN KEY (`building_id`) REFERENCES `buildings` (`id`);
ALTER TABLE `student_subgroups`
  ADD CONSTRAINT `student_subgroups_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `student_subgroups_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`);
ALTER TABLE `subgroup_memberships`
  ADD CONSTRAINT `subgroup_memberships_ibfk_1` FOREIGN KEY (`subgroup_id`) REFERENCES `student_subgroups` (`id`),
  ADD CONSTRAINT `subgroup_memberships_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `subjects`
  ADD CONSTRAINT `subjects_ibfk_1` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`),
  ADD CONSTRAINT `subjects_ibfk_2` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`);
ALTER TABLE `sync_runs`
  ADD CONSTRAINT `sync_runs_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `teachers`
  ADD CONSTRAINT `teachers_ibfk_1` FOREIGN KEY (`university_id`) REFERENCES `universities` (`id`);
ALTER TABLE `terms`
  ADD CONSTRAINT `terms_ibfk_1` FOREIGN KEY (`university_id`) REFERENCES `universities` (`id`);
ALTER TABLE `user_preferences`
  ADD CONSTRAINT `user_preferences_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `user_sessions`
  ADD CONSTRAINT `user_sessions_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
CREATE TABLE `mpei_mail_folders` (
  `user_id` char(36) NOT NULL,
  `mailbox_key` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `folder` varchar(8) NOT NULL,
  `uid_validity` int unsigned NOT NULL DEFAULT 0,
  `next_uid` bigint unsigned NOT NULL DEFAULT 0,
  `scan_before` bigint unsigned NOT NULL DEFAULT 0,
  `unread_total` int unsigned DEFAULT NULL,
  `checked_at` datetime(6) DEFAULT NULL,
  `scanned_at` datetime(6) DEFAULT NULL,
  `next_sync_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`user_id`,`mailbox_key`,`folder`),
  KEY `mpei_folder_due` (`next_sync_at`),
  CONSTRAINT `mpei_folder_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `mpei_mail_messages` (
  `user_id` char(36) NOT NULL,
  `mailbox_key` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `folder` varchar(8) NOT NULL,
  `uid_validity` int unsigned NOT NULL,
  `uid` int unsigned NOT NULL,
  `received_at` datetime(6) DEFAULT NULL,
  `unread` tinyint(1) NOT NULL DEFAULT 0,
  `flagged` tinyint(1) NOT NULL DEFAULT 0,
  `envelope` mediumblob NOT NULL,
  `body_ciphertext` mediumblob DEFAULT NULL,
  `body_checked_at` datetime(6) DEFAULT NULL,
  `visible` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`user_id`,`mailbox_key`,`folder`,`uid_validity`,`uid`),
  KEY `mpei_message_date` (`user_id`,`mailbox_key`,`folder`,`uid_validity`,`received_at`,`uid`),
  KEY `mpei_message_visibility` (`user_id`,`mailbox_key`,`visible`,`received_at`),
  KEY `mpei_body_expiry` (`body_checked_at`),
  CONSTRAINT `mpei_message_folder` FOREIGN KEY (`user_id`,`mailbox_key`,`folder`)
    REFERENCES `mpei_mail_folders` (`user_id`,`mailbox_key`,`folder`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `mpei_mail_drafts` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `mailbox_key` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `revision` int unsigned NOT NULL DEFAULT 1,
  `sending` tinyint(1) NOT NULL DEFAULT 0,
  `ciphertext` mediumtext NOT NULL,
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `mpei_draft_owner` (`user_id`,`mailbox_key`,`updated_at`),
  CONSTRAINT `mpei_draft_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `mpei_mail_draft_parts` (
  `draft_id` char(36) NOT NULL,
  `file_id` char(36) NOT NULL,
  `part` int unsigned NOT NULL,
  `ciphertext` mediumblob NOT NULL,
  PRIMARY KEY (`draft_id`,`file_id`,`part`),
  CONSTRAINT `mpei_part_draft` FOREIGN KEY (`draft_id`) REFERENCES `mpei_mail_drafts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `push_deliveries` (
  `subscription_id` char(36) NOT NULL,
  `notification_id` char(36) NOT NULL,
  `delivered_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`subscription_id`,`notification_id`),
  CONSTRAINT `push_delivery_device` FOREIGN KEY (`subscription_id`) REFERENCES `push_subscriptions` (`id`) ON DELETE CASCADE,
  CONSTRAINT `push_delivery_notice` FOREIGN KEY (`notification_id`) REFERENCES `notifications` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_folders` (
  `root_id` char(36) NOT NULL,
  `remote_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `parent_id` varchar(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `name` text NOT NULL,
  `restricted` tinyint(1) NOT NULL DEFAULT 0,
  `scan_id` char(36) DEFAULT NULL,
  PRIMARY KEY (`root_id`,`remote_id`),
  KEY `drive_folder_children` (`root_id`,`parent_id`),
  FOREIGN KEY (`root_id`) REFERENCES `drive_sync_roots` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `drive_sync_repairs` (
  `root_id` char(36) NOT NULL,
  `file_id` char(36) NOT NULL,
  `next_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`root_id`,`file_id`),
  KEY `drive_repair_due` (`next_at`,`root_id`),
  FOREIGN KEY (`root_id`) REFERENCES `drive_sync_roots` (`id`) ON DELETE CASCADE,
  FOREIGN KEY (`file_id`) REFERENCES `material_files` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
COMMIT;
CREATE TABLE `draw_notebooks` (
  `user_id` char(36) NOT NULL,
  `id` char(36) NOT NULL,
  `stamp` char(36) NOT NULL,
  `title` varchar(180) NOT NULL,
  `subject_id` char(36) DEFAULT NULL,
  `revision` int unsigned NOT NULL,
  `deleted_at` datetime(6) DEFAULT NULL,
  `archive_cleared_at` datetime(6) DEFAULT NULL,
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `file_key` binary(16) DEFAULT NULL,
  `file_sha256` binary(32) DEFAULT NULL,
  `file_bytes` bigint unsigned DEFAULT NULL,
  PRIMARY KEY (`user_id`,`id`),
  KEY `draw_notebooks_trash` (`archive_cleared_at`,`deleted_at`),
  CONSTRAINT `draw_notebook_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `draw_drive_item_ids` (
  `user_id` char(36) NOT NULL,
  `account_hash` char(64) NOT NULL,
  `item_hash` char(64) NOT NULL,
  `file_id` varchar(160) NOT NULL,
  `confirmed` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`account_hash`,`item_hash`),
  KEY `draw_drive_item_ids_owner` (`user_id`),
  CONSTRAINT `draw_drive_item_ids_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `draw_drive_backups` (
  `user_id` char(36) NOT NULL,
  `book_id` char(36) NOT NULL,
  `account_key` varchar(191) NOT NULL,
  `target_stamp` char(36) DEFAULT NULL,
  `expected_version` varchar(24) NOT NULL DEFAULT '',
  `archive_id` varchar(160) DEFAULT NULL,
  `archive_version` varchar(24) DEFAULT NULL,
  `archive_stamp` char(36) DEFAULT NULL,
  `pdf_version` varchar(24) DEFAULT NULL,
  `backup_stamp` char(36) DEFAULT NULL,
  `history_state` json DEFAULT NULL,
  `attempts` int unsigned NOT NULL DEFAULT 0,
  `next_at` datetime(6) DEFAULT NULL,
  `error_code` varchar(64) DEFAULT NULL,
  `session_cipher` varbinary(4096) DEFAULT NULL,
  `session_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`user_id`,`book_id`),
  KEY `draw_backup_due` (`next_at`,`user_id`,`book_id`),
  CONSTRAINT `draw_backup_book` FOREIGN KEY (`user_id`,`book_id`) REFERENCES `draw_notebooks` (`user_id`,`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `draw_catalog` (
  `user_id` char(36) NOT NULL,
  `kind` enum('subject','handwriting') NOT NULL,
  `id` char(36) NOT NULL,
  `stamp` char(36) NOT NULL,
  `data` json NOT NULL,
  PRIMARY KEY (`user_id`,`kind`,`id`),
  CONSTRAINT `draw_catalog_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_category_lock` (
  `id` int unsigned NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_members` (
  `user_id` char(36) NOT NULL,
  `role` enum('student','moderator','admin') NOT NULL DEFAULT 'student',
  `blocked` tinyint NOT NULL DEFAULT 0,
  `seen_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`user_id`),
  KEY `members_role` (`role`),
  CONSTRAINT `sp_members_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_categories` (
  `id` char(36) NOT NULL,
  `name` varchar(80) NOT NULL,
  `slug` varchar(100) NOT NULL,
  `state` enum('pending','open','hidden','merged') NOT NULL,
  `merged_into` char(36) DEFAULT NULL,
  `owner_user_id` char(36) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `categories_slug` (`slug`),
  KEY `categories_state_name` (`state`,`name`),
  CONSTRAINT `sp_categories_owner_user_id` FOREIGN KEY (`owner_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_listings` (
  `id` char(36) NOT NULL,
  `owner_user_id` char(36) NOT NULL,
  `kind` enum('task','service') NOT NULL,
  `title` varchar(180) NOT NULL,
  `subject` varchar(120) NOT NULL,
  `description` text NOT NULL,
  `category_id` char(36) NOT NULL,
  `price` int unsigned NOT NULL,
  `due_at` datetime(6) DEFAULT NULL,
  `duration_days` smallint unsigned,
  `assignment` enum('first','manual') NOT NULL,
  `state` enum('pending','open','closed','assigned','deleted','rejected') NOT NULL DEFAULT 'pending',
  `reason` varchar(500),
  `revision` int unsigned NOT NULL DEFAULT 1,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `listings_kind_state_created_at_id` (`kind`,`state`,`created_at`,`id`),
  KEY `listings_state_price_id` (`state`,`price`,`id`),
  KEY `listings_category_id_state` (`category_id`,`state`),
  KEY `listings_owner_user_id_created_at` (`owner_user_id`,`created_at`),
  KEY `listings_state_created_at_id` (`state`,`created_at`,`id`),
  CONSTRAINT `sp_listings_price` CHECK (price >= 100 AND price <= 10000000),
  CONSTRAINT `sp_listings_owner_user_id` FOREIGN KEY (`owner_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `sp_listings_category_id` FOREIGN KEY (`category_id`) REFERENCES `market_categories` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_responses` (
  `id` char(36) NOT NULL,
  `listing_id` char(36) NOT NULL,
  `applicant_user_id` char(36) NOT NULL,
  `comment` text NOT NULL,
  `state` enum('active','withdrawn','closed','selected') NOT NULL DEFAULT 'active',
  `active_applicant` char(36) GENERATED ALWAYS AS (IF(`state`='active',`applicant_user_id`,NULL)) STORED,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `responses_listing_id_active_applicant` (`listing_id`,`active_applicant`),
  KEY `responses_applicant_user_id_updated_at` (`applicant_user_id`,`updated_at`),
  CONSTRAINT `sp_responses_listing_id` FOREIGN KEY (`listing_id`) REFERENCES `market_listings` (`id`),
  CONSTRAINT `sp_responses_applicant_user_id` FOREIGN KEY (`applicant_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_orders` (
  `id` char(36) NOT NULL,
  `listing_id` char(36) NOT NULL,
  `response_id` char(36) DEFAULT NULL,
  `kind` enum('task','service') NOT NULL,
  `customer_user_id` char(36) NOT NULL,
  `performer_user_id` char(36) DEFAULT NULL,
  `source_files` json NOT NULL,
  `title` varchar(180) NOT NULL,
  `description` text NOT NULL,
  `subject` varchar(120) NOT NULL,
  `category` varchar(80) NOT NULL,
  `price` int unsigned NOT NULL,
  `due_at` datetime NOT NULL,
  `duration_days` smallint unsigned,
  `status` enum('choosing','awaiting_acceptance','negotiating','in_progress','submitted','revision','disputed','completed','cancelled','archived') NOT NULL,
  `extension_by` char(36) DEFAULT NULL,
  `extension_at` datetime(6) DEFAULT NULL,
  `review_at` datetime(6) DEFAULT NULL,
  `accepted_at` datetime(6) DEFAULT NULL,
  `completed_at` datetime(6) DEFAULT NULL,
  `warranty_until` datetime(6) DEFAULT NULL,
  `support` tinyint NOT NULL DEFAULT 0,
  `version` int unsigned NOT NULL DEFAULT 1,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `orders_response_id` (`response_id`),
  KEY `orders_listing_id_status` (`listing_id`,`status`),
  KEY `orders_customer_user_id_updated_at` (`customer_user_id`,`updated_at`),
  KEY `orders_performer_user_id_updated_at` (`performer_user_id`,`updated_at`),
  KEY `orders_status_review_at` (`status`,`review_at`),
  KEY `orders_status_due_at` (`status`,`due_at`),
  KEY `orders_created_at` (`created_at`),
  CONSTRAINT `sp_orders_price` CHECK (price >= 100 AND price <= 10000000),
  CONSTRAINT `sp_orders_listing_id` FOREIGN KEY (`listing_id`) REFERENCES `market_listings` (`id`),
  CONSTRAINT `sp_orders_response_id` FOREIGN KEY (`response_id`) REFERENCES `market_responses` (`id`),
  CONSTRAINT `sp_orders_customer_user_id` FOREIGN KEY (`customer_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `sp_orders_performer_user_id` FOREIGN KEY (`performer_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_order_events` (
  `id` char(36) NOT NULL,
  `seq` bigint unsigned NOT NULL AUTO_INCREMENT,
  `order_id` char(36) NOT NULL,
  `actor_user_id` char(36) DEFAULT NULL,
  `recipient` char(36) DEFAULT NULL,
  `event` varchar(32) NOT NULL,
  `status` varchar(24) NOT NULL,
  `comment` text NOT NULL,
  `reply_to` char(36) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`seq`),
  UNIQUE KEY `order_events_id` (`id`),
  KEY `order_events_order_id_seq` (`order_id`,`seq`),
  KEY `order_events_actor_user_id` (`actor_user_id`),
  KEY `order_events_event_created_at` (`event`,`created_at`),
  CONSTRAINT `sp_order_events_order_id` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_order_events_actor_user_id` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_readers` (
  `order_id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `seen_seq` bigint NOT NULL DEFAULT 0,
  `typing_until` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`order_id`,`user_id`),
  CONSTRAINT `sp_readers_order_id` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_readers_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_files` (
  `id` char(36) NOT NULL,
  `owner_user_id` char(36) NOT NULL,
  `listing_id` char(36) DEFAULT NULL,
  `order_id` char(36) DEFAULT NULL,
  `event_id` char(36) DEFAULT NULL,
  `kind` enum('source','sample','result','chat','evidence') NOT NULL,
  `current_file` tinyint NOT NULL DEFAULT 1,
  `original_name` varchar(240) NOT NULL,
  `mime_type` varchar(120) NOT NULL,
  `size_bytes` bigint unsigned NOT NULL,
  `checksum_sha256` char(64) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `files_listing_id_current_file` (`listing_id`,`current_file`),
  KEY `files_order_id_event_id` (`order_id`,`event_id`),
  KEY `files_event_id` (`event_id`),
  CONSTRAINT `sp_files_owner_user_id` FOREIGN KEY (`owner_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `sp_files_listing_id` FOREIGN KEY (`listing_id`) REFERENCES `market_listings` (`id`),
  CONSTRAINT `sp_files_order_id` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_files_event_id` FOREIGN KEY (`event_id`) REFERENCES `market_order_events` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_favorites` (
  `user_id` char(36) NOT NULL,
  `kind` enum('listing','person') NOT NULL,
  `target` char(36) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`,`kind`,`target`),
  KEY `favorites_user_id_kind_created_at` (`user_id`,`kind`,`created_at`),
  CONSTRAINT `sp_favorites_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_reviews` (
  `id` char(36) NOT NULL,
  `order_id` char(36) NOT NULL,
  `author_user_id` char(36) NOT NULL,
  `target_user_id` char(36) NOT NULL,
  `rating` tinyint unsigned NOT NULL,
  `comment` text NOT NULL,
  `published` tinyint NOT NULL DEFAULT 1,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `reviews_order_id_author_user_id` (`order_id`,`author_user_id`),
  KEY `reviews_target_user_id_published_created_at` (`target_user_id`,`published`,`created_at`),
  KEY `reviews_created_at` (`created_at`),
  CONSTRAINT `sp_reviews_rating` CHECK (rating >= 1 AND rating <= 5),
  CONSTRAINT `sp_reviews_order_id` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_reviews_author_user_id` FOREIGN KEY (`author_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `sp_reviews_target_user_id` FOREIGN KEY (`target_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_reports` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `kind` enum('listing','review','person','order') NOT NULL,
  `target` char(36) NOT NULL,
  `reason` varchar(500) NOT NULL,
  `closed_at` datetime(6) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `reports_closed_at_created_at` (`closed_at`,`created_at`),
  UNIQUE KEY `reports_user_id_kind_target` (`user_id`,`kind`,`target`),
  CONSTRAINT `sp_reports_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_audit` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `actor_user_id` char(36) DEFAULT NULL,
  `action` varchar(48) NOT NULL,
  `target` varchar(80) NOT NULL,
  `detail` text NOT NULL,
  `signature` char(64) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `chain_seq` bigint unsigned DEFAULT NULL,
  `key_id` varchar(32) DEFAULT NULL,
  `previous_signature` char(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `audit_target_created_at` (`target`,`created_at`),
  UNIQUE KEY `audit_chain_seq` (`chain_seq`),
  CONSTRAINT `sp_audit_actor_user_id` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_audit_head` (
  `id` tinyint unsigned NOT NULL,
  `chain_seq` bigint unsigned NOT NULL,
  `signature` char(64) NOT NULL,
  `legacy_count` bigint unsigned NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_order_source_files` (
  `file_id` char(36) NOT NULL,
  `order_id` char(36) NOT NULL,
  PRIMARY KEY (`file_id`,`order_id`),
  KEY `order_source_order` (`order_id`),
  CONSTRAINT `sp_order_source_file` FOREIGN KEY (`file_id`) REFERENCES `market_files` (`id`),
  CONSTRAINT `sp_order_source_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
INSERT IGNORE INTO market_audit_head(id,chain_seq,signature,legacy_count)
SELECT 1,0,REPEAT('0',64),COUNT(*) FROM market_audit WHERE chain_seq IS NULL;
CREATE TABLE `market_contact_profiles` (
  `user_id` char(36) NOT NULL,
  `contacts` text NOT NULL,
  `capable` tinyint(1) NOT NULL DEFAULT 0,
  `public_activity` tinyint(1) NOT NULL DEFAULT 0,
  `allow_sharing` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `sp_market_contact_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_order_shares` (
  `order_id` char(36) NOT NULL,
  `owner_id` char(36) NOT NULL,
  `details` text NOT NULL,
  `shared_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`order_id`,`owner_id`),
  KEY `market_shares_owner` (`owner_id`),
  CONSTRAINT `sp_market_share_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_market_share_owner` FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_direct_terms` (
  `order_id` char(36) NOT NULL,
  `pattern` enum('prepay','after','partial','cash','custom') DEFAULT NULL,
  `method` enum('sbp','card','cash','other') DEFAULT NULL,
  `advance` int unsigned NOT NULL DEFAULT 0,
  `note` varchar(500) NOT NULL DEFAULT '',
  `proposed_by` char(36) DEFAULT NULL,
  `proposal` json DEFAULT NULL,
  `agreed_at` datetime(6) DEFAULT NULL,
  `disputed` tinyint(1) NOT NULL DEFAULT 0,
  `refund_by` char(36) DEFAULT NULL,
  `refund_amount` int unsigned NOT NULL DEFAULT 0,
  `refund_agreed` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`order_id`),
  CONSTRAINT `sp_direct_terms_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `market_direct_transfers` (
  `order_id` char(36) NOT NULL,
  `phase` enum('advance','final','refund') NOT NULL,
  `attempt` int unsigned NOT NULL DEFAULT 1,
  `amount` int unsigned NOT NULL,
  `state` enum('sent','confirmed','disputed','voided') NOT NULL,
  `sent_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `confirmed_at` datetime(6) DEFAULT NULL,
  `active_phase` char(7) GENERATED ALWAYS AS (IF(`state`='voided',NULL,`phase`)) VIRTUAL,
  PRIMARY KEY (`order_id`,`phase`,`attempt`),
  UNIQUE KEY `market_transfer_active_phase` (`order_id`,`active_phase`),
  CONSTRAINT `sp_direct_transfer_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_direct_transfer_amount` CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TRIGGER market_audit_no_update BEFORE UPDATE ON market_audit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Append-only market history';
CREATE TRIGGER market_audit_no_delete BEFORE DELETE ON market_audit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Append-only market history';
CREATE TRIGGER market_orders_immutable_terms BEFORE UPDATE ON market_orders FOR EACH ROW SET NEW.price=IF(NEW.price=OLD.price AND NEW.listing_id=OLD.listing_id AND NEW.customer_user_id=OLD.customer_user_id AND NEW.kind=OLD.kind AND BINARY NEW.title=BINARY OLD.title AND BINARY NEW.description=BINARY OLD.description AND BINARY NEW.subject=BINARY OLD.subject AND BINARY NEW.category=BINARY OLD.category AND NEW.source_files=OLD.source_files AND (NEW.duration_days <=> OLD.duration_days),OLD.price,NULL);
INSERT INTO market_category_lock(id) VALUES(1);
INSERT INTO market_categories(id,name,slug,state) VALUES
(UUID(),'Онлайн-помощь','онлайнпомощь','open'),
(UUID(),'Помощь лично','помощьлично','open');
CREATE TABLE `km` (
  `id` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `group_id` char(36) NOT NULL,
  `term_id` char(36) NOT NULL,
  `subject_key` varchar(240) NOT NULL,
  `subject_title` varchar(240) NOT NULL,
  `km_number` tinyint unsigned NOT NULL,
  `week` tinyint unsigned NOT NULL,
  `subgroup_key` varchar(120) NOT NULL DEFAULT '',
  `lesson_type` varchar(80) NOT NULL DEFAULT '',
  `teacher` varchar(120) NOT NULL DEFAULT '',
  `cancelled` tinyint(1) NOT NULL DEFAULT 0,
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `km_identity` (`group_id`,`term_id`,`subject_key`,`km_number`,`subgroup_key`),
  KEY `km_week` (`group_id`,`term_id`,`week`),
  CONSTRAINT `km_group_fk` FOREIGN KEY (`group_id`) REFERENCES `academic_groups` (`id`) ON DELETE CASCADE,
  CONSTRAINT `km_term_fk` FOREIGN KEY (`term_id`) REFERENCES `terms` (`id`) ON DELETE CASCADE,
  CONSTRAINT `km_positive` CHECK (`week` > 0 AND `km_number` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
CREATE TABLE `ntb_books` (
  `user_id` char(36) NOT NULL,
  `notice_id` varchar(12) NOT NULL,
  `selection` text NOT NULL,
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`,`notice_id`),
  CONSTRAINT `ntb_book_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `ntb_connections` (
  `session_id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `ciphertext` text NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `next_check` datetime(6) DEFAULT NULL,
  `card_version` char(36) DEFAULT NULL,
  PRIMARY KEY (`session_id`),
  KEY `ntb_user` (`user_id`),
  KEY `ntb_next` (`next_check`),
  CONSTRAINT `ntb_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `ntb_session` FOREIGN KEY (`session_id`) REFERENCES `user_sessions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `ntb_reader_cards` (
  `user_id` char(36) NOT NULL,
  `binding_version` char(36) NOT NULL,
  `ciphertext` text NOT NULL,
  `verified_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `updated_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `ntb_card_owner` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `material_favorites` (
  `user_id` char(36) NOT NULL,
  `material_id` char(36) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`,`material_id`),
  KEY `material_id` (`material_id`),
  CONSTRAINT `material_favorites_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `material_favorites_ibfk_2` FOREIGN KEY (`material_id`) REFERENCES `materials` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `material_folders` (
  `id` char(36) NOT NULL,
  `user_id` char(36) NOT NULL,
  `name` varchar(80) NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `folder_title` (`user_id`,`name`),
  UNIQUE KEY `folder_owner` (`user_id`,`id`),
  CONSTRAINT `material_folders_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `material_folder_items` (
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

CREATE TABLE `bars_appointment_state` (
  `user_id` char(36) NOT NULL,
  `profile_hash` char(64) NOT NULL,
  `verified_at` datetime(6) DEFAULT NULL,
  `pending` text,
  `next_check` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`user_id`),
  KEY `appointment_check` (`next_check`),
  CONSTRAINT `bars_appointment_state_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `bars_appointments` (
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
