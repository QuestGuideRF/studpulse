-- StudPulse, MySQL 8.0.25+. Выполнить один раз после обновления PHP, в выбранной БД.
-- Перед запуском сделайте резервную копию и приостановите запись и cron.
-- DDL фиксируется по шагам. Повторный запуск после прерывания безопасен.
-- Для общего хостинга не требуются процедуры, привилегии администратора и смена SQL_MODE.
-- Не ждём длительных блокировок метаданных. Если сервер не поддерживает LOCK=NONE,
-- прервите обновление и проверьте движок и версию сервера.
SET @sp_lock_wait = @@SESSION.lock_wait_timeout;
SET SESSION lock_wait_timeout = 10;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='audit_events' AND INDEX_NAME='audit_expiry'),
    'DO 0', 'ALTER TABLE `audit_events` ADD KEY `audit_expiry` (`occurred_at`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='drive_sync_entries' AND INDEX_NAME='drive_sync_cursor'),
    'DO 0', 'ALTER TABLE `drive_sync_entries` ADD KEY `drive_sync_cursor` (`root_id`,`id`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='homework' AND INDEX_NAME='homework_due'),
    'DO 0', 'ALTER TABLE `homework` ADD KEY `homework_due` (`due_at`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='idempotency_keys' AND INDEX_NAME='idempotency_expiry'),
    'DO 0', 'ALTER TABLE `idempotency_keys` ADD KEY `idempotency_expiry` (`expires_at`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='material_files' AND INDEX_NAME='material_checksum'),
    'DO 0', 'ALTER TABLE `material_files` ADD KEY `material_checksum` (`checksum_sha256`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='notifications' AND INDEX_NAME='notifications_unread'),
    'DO 0', 'ALTER TABLE `notifications` ADD KEY `notifications_unread` (`recipient_user_id`,`read_at`,`created_at`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='notifications' AND INDEX_NAME='notifications_expiry'),
    'DO 0', 'ALTER TABLE `notifications` ADD KEY `notifications_expiry` (`created_at`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='rate_limits' AND INDEX_NAME='rate_expiry'),
    'DO 0', 'ALTER TABLE `rate_limits` ADD KEY `rate_expiry` (`window_start`), ALGORITHM=INPLACE, LOCK=NONE');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

-- Список тетрадей сортируется по id внутри владельца. Этот порядок уже даёт PRIMARY KEY.
-- Индекс с изменённым составом не затрагиваем.
SET @sp_sql = IF((SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)
    FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
    AND TABLE_NAME='draw_notebooks' AND INDEX_NAME='draw_notebooks_updated' AND NON_UNIQUE=1)='user_id,updated_at',
    'ALTER TABLE draw_notebooks DROP INDEX draw_notebooks_updated, ALGORITHM=INPLACE, LOCK=NONE', 'DO 0');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

-- Ответы идемпотентных запросов остаются в response_json. Код 200 дублировал успешный ответ.
-- Старые метки Push удаляем только при отсутствии данных. При сообщении KEPT проверьте поле
-- отдельно. Подписки, ключи, квитанции push_deliveries и пользовательские строки не меняются.
SET @sp_exists = EXISTS(SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='idempotency_keys' AND COLUMN_NAME='response_status');
SET @sp_keep = 1;
SET @sp_sql = IF(@sp_exists,
    'SELECT EXISTS(SELECT 1 FROM idempotency_keys WHERE response_status IS NOT NULL AND (response_status<>200 OR response_json IS NULL)) INTO @sp_keep',
    'DO 0');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(NOT @sp_exists, 'DO 0', IF(@sp_keep,
    'SELECT ''KEPT idempotency_keys.response_status'' AS migration_status',
    'ALTER TABLE idempotency_keys DROP COLUMN response_status, ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_exists = EXISTS(SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='push_subscriptions' AND COLUMN_NAME='last_success_at');
SET @sp_keep = 1;
SET @sp_sql = IF(@sp_exists,
    'SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE last_success_at IS NOT NULL) INTO @sp_keep',
    'DO 0');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(NOT @sp_exists, 'DO 0', IF(@sp_keep,
    'SELECT ''KEPT push_subscriptions.last_success_at'' AS migration_status',
    'ALTER TABLE push_subscriptions DROP COLUMN last_success_at, ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_exists = EXISTS(SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='push_subscriptions' AND COLUMN_NAME='last_mail_success_at');
SET @sp_keep = 1;
SET @sp_sql = IF(@sp_exists,
    'SELECT EXISTS(SELECT 1 FROM push_subscriptions WHERE last_mail_success_at IS NOT NULL) INTO @sp_keep',
    'DO 0');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET @sp_sql = IF(NOT @sp_exists, 'DO 0', IF(@sp_keep,
    'SELECT ''KEPT push_subscriptions.last_mail_success_at'' AS migration_status',
    'ALTER TABLE push_subscriptions DROP COLUMN last_mail_success_at, ALGORITHM=INPLACE, LOCK=NONE'));
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;

SET SESSION lock_wait_timeout = @sp_lock_wait;
-- После выполнения запустите php bin/preflight.php.
