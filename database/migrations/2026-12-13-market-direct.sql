-- Upgrade the installed audited marketplace. Pause application writes and cron, and back up the DB.
-- Existing orders and financial history are retained. No older migration is required.
SET @sp_lock_name = CONCAT('market-direct:', SHA1(DATABASE()));
SET @sp_lock = IF(IS_USED_LOCK(@sp_lock_name)=CONNECTION_ID(),1,GET_LOCK(@sp_lock_name,5));
SET @sp_structure = (SELECT COUNT(*)=7 FROM information_schema.columns
 WHERE table_schema=DATABASE() AND (
 (table_name='market_orders' AND column_name IN ('mode','status','payment','checkout_closed')) OR
 (table_name='market_audit' AND column_name='chain_seq') OR
 (table_name='market_reports' AND column_name='kind') OR
 (table_name='market_members' AND column_name='role')));
SET @sp_audit_guards = (SELECT COUNT(*)=3 FROM information_schema.triggers WHERE trigger_schema=DATABASE()
 AND ((event_object_table='market_orders' AND trigger_name='market_orders_immutable_terms') OR
 (event_object_table='market_audit' AND trigger_name IN ('market_audit_no_update','market_audit_no_delete'))));
SET @sp_archives = (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()
 AND table_name IN ('market_ledger','market_operations'));
SET @sp_account_table = (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()
 AND table_name='market_accounts');
SET @sp_account_sql = IF(@sp_account_table=1,
 ' OR EXISTS(SELECT 1 FROM market_accounts WHERE mode=''live'' AND (available<>0 OR reserved<>0 OR pending<>0))', '');
SET @sp_unsettled = NULL;
SET @sp_sql = CASE
 WHEN @sp_lock=1 AND @sp_structure=1 AND @sp_archives=2 THEN
 CONCAT('SELECT EXISTS(SELECT 1 FROM market_orders WHERE mode=''live'' AND payment IN (''pending'',''held'',''payable'',''refunding''))
     OR EXISTS(SELECT 1 FROM market_operations WHERE mode=''live'' AND state IN (''new'',''pending'',''manual''))
     OR EXISTS(SELECT 1 FROM market_ledger WHERE mode=''live'' GROUP BY order_id,user_id HAVING SUM(reserved)<>0 OR SUM(pending)<>0 OR SUM(available)<>0)',@sp_account_sql,' INTO @sp_unsettled')
 WHEN @sp_lock=1 AND @sp_structure=1 AND @sp_archives=0 AND EXISTS(
     SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_orders'
     AND column_name='mode' AND column_type LIKE '%direct%') THEN
 'SELECT EXISTS(SELECT 1 FROM market_orders WHERE mode=''live'') INTO @sp_unsettled'
 ELSE 'DO 0' END;
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;
SET @sp_ready = IF(@sp_lock=1 AND @sp_structure=1 AND @sp_audit_guards=1 AND @sp_unsettled=0,1,0);
SELECT CASE WHEN @sp_ready=1 THEN 'READY'
 WHEN @sp_unsettled=1 THEN 'BLOCKED: outstanding live marketplace obligations. Keep the previous release and reconcile them.'
 ELSE 'BLOCKED: unexpected marketplace schema or migration lock not acquired.' END AS market_direct_preflight;
DROP TEMPORARY TABLE IF EXISTS sp_direct_migration_guard;
CREATE TEMPORARY TABLE sp_direct_migration_guard (
 proceed tinyint NOT NULL,
 CONSTRAINT market_direct_preflight_blocked CHECK (proceed=1)
);
INSERT INTO sp_direct_migration_guard VALUES (@sp_ready);
DROP TEMPORARY TABLE sp_direct_migration_guard;

SET @sp_sql = IF(@sp_ready=1 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='market_orders' AND column_name='mode' AND column_type LIKE '%direct%'), 'ALTER TABLE market_orders MODIFY COLUMN mode enum(''off'',''sandbox'',''test'',''live'',''direct'') NOT NULL', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

SET @sp_sql = IF(@sp_ready=1 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='market_orders' AND column_name='status' AND column_type LIKE '%negotiating%'), 'ALTER TABLE market_orders MODIFY COLUMN status enum(''choosing'',''awaiting_payment'',''paid'',''in_progress'',''submitted'',''revision'',''disputed'',''completed'',''cancelled'',''refund'',''awaiting_acceptance'',''negotiating'') NOT NULL', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

SET @sp_sql = IF(@sp_ready=1 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='market_reports' AND column_name='kind' AND column_type LIKE '%order%'), 'ALTER TABLE market_reports MODIFY COLUMN kind enum(''listing'',''review'',''person'',''order'') NOT NULL', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;
SET @sp_sql = IF(@sp_ready = 1, 'CREATE TABLE IF NOT EXISTS `market_contact_profiles` (
  `user_id` char(36) NOT NULL,
  `contacts` text NOT NULL,
  `capable` tinyint(1) NOT NULL DEFAULT 0,
  `public_activity` tinyint(1) NOT NULL DEFAULT 0,
  `allow_sharing` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`user_id`),
  CONSTRAINT `sp_market_contact_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

SET @sp_sql = IF(@sp_ready = 1, 'CREATE TABLE IF NOT EXISTS `market_order_shares` (
  `order_id` char(36) NOT NULL,
  `owner_id` char(36) NOT NULL,
  `details` text NOT NULL,
  `shared_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`order_id`,`owner_id`),
  KEY `market_shares_owner` (`owner_id`),
  CONSTRAINT `sp_market_share_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_market_share_owner` FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

SET @sp_sql = IF(@sp_ready = 1, 'CREATE TABLE IF NOT EXISTS `market_direct_terms` (
  `order_id` char(36) NOT NULL,
  `pattern` enum(''prepay'',''after'',''partial'',''cash'',''custom'') DEFAULT NULL,
  `method` enum(''sbp'',''card'',''cash'',''other'') DEFAULT NULL,
  `advance` int unsigned NOT NULL DEFAULT 0,
  `note` varchar(500) NOT NULL DEFAULT '''',
  `proposed_by` char(36) DEFAULT NULL,
  `proposal` json DEFAULT NULL,
  `agreed_at` datetime(6) DEFAULT NULL,
  `disputed` tinyint(1) NOT NULL DEFAULT 0,
  `refund_by` char(36) DEFAULT NULL,
  `refund_amount` int unsigned NOT NULL DEFAULT 0,
  `refund_agreed` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`order_id`),
  CONSTRAINT `sp_direct_terms_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

SET @sp_sql = IF(@sp_ready=1 AND NOT EXISTS(
 SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_direct_terms' AND column_name='proposal'
), 'ALTER TABLE market_direct_terms ADD COLUMN proposal json DEFAULT NULL AFTER proposed_by', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

SET @sp_sql = IF(@sp_ready = 1, 'CREATE TABLE IF NOT EXISTS `market_direct_transfers` (
  `order_id` char(36) NOT NULL,
  `phase` enum(''advance'',''final'',''refund'') NOT NULL,
  `amount` int unsigned NOT NULL,
  `state` enum(''sent'',''confirmed'') NOT NULL,
  `sent_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `confirmed_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`order_id`,`phase`),
  CONSTRAINT `sp_direct_transfer_order` FOREIGN KEY (`order_id`) REFERENCES `market_orders` (`id`),
  CONSTRAINT `sp_direct_transfer_amount` CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;

-- Only revoke obsolete credentials. Legacy operations and journals are preserved.
SET @sp_sql=IF(@sp_ready=1 AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='market_members' AND column_name='payout_cipher'),
 'UPDATE market_members SET payout_cipher=NULL,payout_mode=NULL,payout_shop=NULL WHERE payout_cipher IS NOT NULL', 'DO 0');
PREPARE sp_direct_stmt FROM @sp_sql;
EXECUTE sp_direct_stmt;
DEALLOCATE PREPARE sp_direct_stmt;
SET @sp_applied = @sp_ready=1
 AND (SELECT COUNT(*)=4 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN
 ('market_contact_profiles','market_order_shares','market_direct_terms','market_direct_transfers'))
 AND (SELECT COUNT(*)=4 FROM information_schema.columns WHERE table_schema=DATABASE() AND (
  (table_name='market_orders' AND column_name='mode' AND column_type LIKE '%direct%') OR
  (table_name='market_orders' AND column_name='status' AND column_type LIKE '%negotiating%') OR
  (table_name='market_reports' AND column_name='kind' AND column_type LIKE '%order%') OR
  (table_name='market_direct_terms' AND column_name='proposal' AND data_type='json')));
SELECT IF(@sp_applied,'OK: direct marketplace schema ready','BLOCKED: migration incomplete') AS market_direct_migration;
DO RELEASE_LOCK(@sp_lock_name);
