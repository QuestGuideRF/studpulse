-- MySQL 8.0.25+. Выполнить в выбранной базе StudPulse отдельно от транзакций приложения.
-- ALTER TABLE выполняет неявный COMMIT. Существующие ключи и данные не изменяются.
SET @sp_drive_columns = (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'google_drive_copies'
      AND COLUMN_NAME IN ('recipient_user_id', 'account_key', 'last_error_code', 'updated_at')
);
SET @sp_drive_index = (
    SELECT GROUP_CONCAT(COALESCE(COLUMN_NAME, '?') ORDER BY SEQ_IN_INDEX SEPARATOR ',')
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'google_drive_copies'
      AND INDEX_NAME = 'drive_copies_error'
);
SET @sp_drive_ddl = CASE
    WHEN @sp_drive_columns <> 4 THEN
        'SELECT ''Skipped. Check the selected StudPulse database and google_drive_copies columns.'' AS migration_status'
    WHEN @sp_drive_index IS NULL THEN
        'ALTER TABLE google_drive_copies ADD KEY drive_copies_error (recipient_user_id, account_key, last_error_code, updated_at), ALGORITHM=INPLACE, LOCK=NONE'
    WHEN @sp_drive_index = 'recipient_user_id,account_key,last_error_code,updated_at' THEN
        'SELECT ''drive_copies_error already exists'' AS migration_status'
    ELSE
        'SELECT ''Skipped. Existing drive_copies_error has different columns. Check the schema.'' AS migration_status'
END;
PREPARE sp_drive_migration FROM @sp_drive_ddl;
EXECUTE sp_drive_migration;
DEALLOCATE PREPARE sp_drive_migration;
