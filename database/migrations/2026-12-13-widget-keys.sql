-- Apply before deploying the widget key update. Existing token hashes remain valid.
SET @sp_sql = IF(EXISTS(SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='api_tokens' AND COLUMN_NAME='widget_key_ciphertext'),
    'DO 0', 'ALTER TABLE api_tokens ADD COLUMN widget_key_ciphertext TEXT NULL, ALGORITHM=INSTANT');
PREPARE sp_step FROM @sp_sql;
EXECUTE sp_step;
DEALLOCATE PREPARE sp_step;
