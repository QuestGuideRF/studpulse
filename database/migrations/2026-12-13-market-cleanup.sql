-- Upgrade a v114-v117 audited marketplace or resume a partial update.
-- Stop all writers, back up the database, and use mysql --skip-reconnect without --force.
-- The gate terminates its own connection on failure if the SQL client keeps executing.
SET @sp_lock_name=CONCAT('market-direct:',SHA1(DATABASE()));
SET @sp_lock=IF(IS_USED_LOCK(@sp_lock_name)=CONNECTION_ID(),1,GET_LOCK(@sp_lock_name,5));
SET @sp_old=(SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='market_orders' AND column_name IN ('fee_bps','total','reward','cost','payment','mode','checkout_until','checkout_closed','deal_expires'));
SET @sp_shape=(SELECT COUNT(*)=8 FROM information_schema.columns WHERE table_schema=DATABASE() AND (
 (table_name='market_orders' AND column_name IN ('id','status','price','listing_id','customer_user_id')) OR
 (table_name='market_audit' AND column_name='chain_seq') OR
 (table_name='market_reports' AND column_name='kind') OR
 (table_name='market_members' AND column_name='role')));
SET @sp_audit=(SELECT COUNT(*)=2 FROM information_schema.triggers WHERE trigger_schema=DATABASE() AND event_object_table='market_audit'
 AND ((trigger_name='market_audit_no_update' AND event_manipulation='UPDATE') OR
 (trigger_name='market_audit_no_delete' AND event_manipulation='DELETE')));
SET @sp_obligations=NULL;
SET @sp_ready=IF(@sp_lock=1 AND @sp_shape=1 AND @sp_audit=1 AND @sp_old IN (0,9),1,0);
SET @sp_check=CONCAT('SELECT 0',
 IF(@sp_old=9,' OR EXISTS(SELECT 1 FROM market_orders WHERE mode=''live'' AND (
 payment IN (''pending'',''held'',''payable'',''refunding'') OR
 (status NOT IN (''choosing'',''awaiting_payment'',''completed'',''cancelled'',''refund'',''archived'') AND payment<>''unpaid'')))',''),
 IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_operations' AND table_type='BASE TABLE'),' OR EXISTS(SELECT 1 FROM market_operations WHERE mode=''live'' AND state IN (''new'',''pending'',''manual''))',''),
 IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_accounts' AND table_type='BASE TABLE'),' OR EXISTS(SELECT 1 FROM market_accounts WHERE mode=''live'' AND (available<>0 OR reserved<>0 OR pending<>0))',''),
 IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_ledger' AND table_type='BASE TABLE'),' OR EXISTS(SELECT 1 FROM market_ledger WHERE mode=''live'' GROUP BY order_id,user_id HAVING SUM(available)<>0 OR SUM(reserved)<>0 OR SUM(pending)<>0)',''),
 ' INTO @sp_obligations');
SET @sp_sql=IF(@sp_ready=1,@sp_check,'DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;
SET @sp_ready=IF(@sp_ready=1 AND @sp_obligations=0,1,0);
SELECT @sp_obligations AS unsettled_live_history;
SELECT IF(@sp_ready=1,'READY','BLOCKED: unsupported schema, outstanding live obligations or migration lock unavailable') AS market_cleanup_preflight;
DROP TEMPORARY TABLE IF EXISTS sp_market_guard;
CREATE TEMPORARY TABLE sp_market_guard (ready tinyint NOT NULL, CONSTRAINT market_cleanup_blocked CHECK (ready=1));
INSERT INTO sp_market_guard VALUES (@sp_ready);
DROP TEMPORARY TABLE sp_market_guard;
SET @sp_sql=IF(@sp_ready=1,'DO 0',CONCAT('KILL CONNECTION ',CONNECTION_ID()));
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_old_mode=@@SESSION.sql_mode;
SET @sp_old_tz=@@SESSION.time_zone;
SET SESSION time_zone='+00:00';
SET SESSION sql_mode=CONCAT_WS(',',NULLIF(@sp_old_mode,''),'STRICT_ALL_TABLES');

-- Add the direct tables when the previous upgrade was skipped or interrupted.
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


SET @sp_sql=IF(@sp_ready=1 AND EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_settings' AND table_type='BASE TABLE') AND NOT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_category_lock' AND table_type='BASE TABLE'),'RENAME TABLE market_settings TO market_category_lock','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1 AND EXISTS(SELECT 1 FROM information_schema.table_constraints WHERE table_schema=DATABASE() AND table_name='market_category_lock' AND constraint_name='sp_settings_rate'),'ALTER TABLE market_category_lock DROP CHECK sp_settings_rate','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1 AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_category_lock' AND column_name='fee_bps'),'ALTER TABLE market_category_lock DROP COLUMN fee_bps','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_reports' AND column_name='kind' AND column_type LIKE '%order%'),'ALTER TABLE market_reports MODIFY kind enum(''listing'',''review'',''person'',''order'') NOT NULL','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_ready=IF(@sp_ready=1 AND EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_category_lock' AND table_type='BASE TABLE') AND NOT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_settings' AND table_type='BASE TABLE')
 AND (SELECT COUNT(*)=4 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN
 ('market_contact_profiles','market_order_shares','market_direct_terms','market_direct_transfers')),1,0);
SELECT IF(@sp_ready=1,'READY','BLOCKED: direct schema prerequisites were not created') AS market_cleanup_preflight;
DROP TEMPORARY TABLE IF EXISTS sp_market_guard;
CREATE TEMPORARY TABLE sp_market_guard (ready tinyint NOT NULL, CONSTRAINT market_cleanup_blocked CHECK (ready=1));
INSERT INTO sp_market_guard VALUES (@sp_ready);
DROP TEMPORARY TABLE sp_market_guard;
SET @sp_sql=IF(@sp_ready=1,'DO 0',CONCAT('KILL CONNECTION ',CONNECTION_ID()));
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1,'INSERT IGNORE INTO market_category_lock (id) VALUES (1)','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

-- Only test drafts without work, messages, files, reviews, complaints or audit references qualify.
SET @sp_trial=CONCAT('DELETE FROM market_orders WHERE mode IN (''sandbox'',''test'') AND kind=''service''
 AND status=''cancelled'' AND payment=''unpaid'' AND accepted_at IS NULL AND support=0 AND response_id IS NULL AND JSON_LENGTH(source_files)=0
 AND EXISTS(SELECT 1 FROM market_listings l WHERE l.id=market_orders.listing_id AND l.owner_user_id=market_orders.performer_user_id
 AND BINARY l.title=BINARY market_orders.title AND BINARY l.description=BINARY market_orders.description
 AND BINARY l.subject=BINARY market_orders.subject AND l.price=market_orders.price)
 AND NOT EXISTS(SELECT 1 FROM market_order_events e WHERE e.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_readers r WHERE r.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_files f WHERE f.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_order_source_files f WHERE f.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_reviews r WHERE r.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_reports r WHERE r.kind=''order'' AND r.target=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_audit a WHERE a.target=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_order_shares s WHERE s.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_direct_terms t WHERE t.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM market_direct_transfers t WHERE t.order_id=market_orders.id)
 AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.type=''market'' AND n.related_id=market_orders.id)',
 IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_operations' AND table_type='BASE TABLE'),' AND NOT EXISTS(SELECT 1 FROM market_operations x WHERE x.order_id=market_orders.id)',''),
 IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_ledger' AND table_type='BASE TABLE'),' AND NOT EXISTS(SELECT 1 FROM market_ledger x WHERE x.order_id=market_orders.id)',''),
 IF(EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='market_order_archive' AND table_type='BASE TABLE'),' AND NOT EXISTS(SELECT 1 FROM market_order_archive x WHERE x.order_id=market_orders.id)',''));
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,@sp_trial,'DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

-- Retain the former amounts and statuses for every non-direct order kept in history.
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,'CREATE TABLE IF NOT EXISTS market_order_archive (order_id char(36) NOT NULL PRIMARY KEY, snapshot json NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,'INSERT INTO market_order_archive(order_id,snapshot)
 SELECT id,JSON_OBJECT(''status'',status,''mode'',mode,''payment'',payment,''fee_bps'',fee_bps,''total'',total,
 ''reward'',reward,''cost'',cost,''checkout_until'',checkout_until,''checkout_closed'',checkout_closed,''deal_expires'',deal_expires)
 FROM market_orders o WHERE o.mode<>''direct'' AND NOT EXISTS(SELECT 1 FROM market_order_archive h WHERE h.order_id=o.id)','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_missing=NULL;
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9, 'SELECT EXISTS(SELECT 1 FROM market_orders o WHERE o.mode<>''direct'' AND NOT EXISTS(SELECT 1 FROM market_order_archive h WHERE h.order_id=o.id)) INTO @sp_missing', 'SET @sp_missing=0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_ready=IF(@sp_ready=1 AND @sp_missing=0,1,0);
SELECT IF(@sp_ready=1,'READY','BLOCKED: legacy order evidence was not archived') AS market_cleanup_preflight;
DROP TEMPORARY TABLE IF EXISTS sp_market_guard;
CREATE TEMPORARY TABLE sp_market_guard (ready tinyint NOT NULL, CONSTRAINT market_cleanup_blocked CHECK (ready=1));
INSERT INTO sp_market_guard VALUES (@sp_ready);
DROP TEMPORARY TABLE sp_market_guard;
SET @sp_sql=IF(@sp_ready=1,'DO 0',CONCAT('KILL CONNECTION ',CONNECTION_ID()));
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_orders' AND column_name='status' AND column_type LIKE '%archived%'),'ALTER TABLE market_orders MODIFY status enum(''choosing'',''awaiting_payment'',''paid'',''in_progress'',''submitted'',''revision'',''disputed'',''completed'',''cancelled'',''refund'',''awaiting_acceptance'',''negotiating'',''archived'') NOT NULL','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

-- Keep assigned, unpaid tasks available for the parties to agree on a direct transfer.
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,'UPDATE market_orders o JOIN market_listings l ON l.id=o.listing_id
 SET o.status=''negotiating'',o.version=o.version+1
 WHERE o.mode<>''direct'' AND o.kind=''task'' AND o.status=''awaiting_payment'' AND o.payment=''unpaid''
 AND o.performer_user_id IS NOT NULL AND o.support=0 AND l.state=''assigned'' AND o.due_at>UTC_TIMESTAMP()','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,'INSERT IGNORE INTO market_readers(order_id,user_id)
 SELECT o.id,o.customer_user_id FROM market_orders o JOIN market_order_archive h ON h.order_id=o.id
 WHERE o.mode<>''direct'' AND o.status=''negotiating''
 UNION ALL SELECT o.id,o.performer_user_id FROM market_orders o JOIN market_order_archive h ON h.order_id=o.id
 WHERE o.mode<>''direct'' AND o.status=''negotiating'' AND o.performer_user_id IS NOT NULL','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,'UPDATE market_orders SET support=IF(status IN (''paid'',''in_progress'',''revision'',''submitted'',''disputed''),1,support),
 review_at=NULL,extension_by=NULL,extension_at=NULL,status=''archived'',version=version+1
 WHERE mode<>''direct'' AND status NOT IN (''choosing'',''negotiating'',''completed'',''cancelled'',''archived'')','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_bad_status=(SELECT COUNT(*) FROM market_orders WHERE status NOT IN ('choosing','awaiting_acceptance','negotiating',
 'in_progress','submitted','revision','disputed','completed','cancelled','archived'));
SET @sp_ready=IF(@sp_ready=1 AND @sp_bad_status=0,1,0);
SELECT IF(@sp_ready=1,'READY','BLOCKED: unsupported order status remains') AS market_cleanup_preflight;
DROP TEMPORARY TABLE IF EXISTS sp_market_guard;
CREATE TEMPORARY TABLE sp_market_guard (ready tinyint NOT NULL, CONSTRAINT market_cleanup_blocked CHECK (ready=1));
INSERT INTO sp_market_guard VALUES (@sp_ready);
DROP TEMPORARY TABLE sp_market_guard;
SET @sp_sql=IF(@sp_ready=1,'DO 0',CONCAT('KILL CONNECTION ',CONNECTION_ID()));
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

-- The earlier trigger refers to columns being removed. Recreate it before altering the table.
-- The application stays paused and preflight checks the new trigger before restart.
DROP TRIGGER IF EXISTS market_orders_immutable_terms;
CREATE TRIGGER market_orders_immutable_terms BEFORE UPDATE ON market_orders FOR EACH ROW SET NEW.price=IF(NEW.price=OLD.price AND NEW.listing_id=OLD.listing_id AND NEW.customer_user_id=OLD.customer_user_id AND NEW.kind=OLD.kind AND BINARY NEW.title=BINARY OLD.title AND BINARY NEW.description=BINARY OLD.description AND BINARY NEW.subject=BINARY OLD.subject AND BINARY NEW.category=BINARY OLD.category AND NEW.source_files=OLD.source_files AND (NEW.duration_days <=> OLD.duration_days),OLD.price,NULL);
SET @sp_guard=(SELECT COUNT(*)=1 FROM information_schema.triggers WHERE trigger_schema=DATABASE()
 AND trigger_name='market_orders_immutable_terms' AND action_statement LIKE '%NEW.source_files%');
SET @sp_ready=IF(@sp_ready=1 AND @sp_guard=1,1,0);
SELECT IF(@sp_ready=1,'READY','BLOCKED: immutable order trigger was not installed') AS market_cleanup_preflight;
DROP TEMPORARY TABLE IF EXISTS sp_market_guard;
CREATE TEMPORARY TABLE sp_market_guard (ready tinyint NOT NULL, CONSTRAINT market_cleanup_blocked CHECK (ready=1));
INSERT INTO sp_market_guard VALUES (@sp_ready);
DROP TEMPORARY TABLE sp_market_guard;
SET @sp_sql=IF(@sp_ready=1,'DO 0',CONCAT('KILL CONNECTION ',CONNECTION_ID()));
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_order_indexes=(SELECT GROUP_CONCAT(DISTINCT CONCAT('DROP INDEX ',index_name) SEPARATOR ',') FROM information_schema.statistics
 WHERE table_schema=DATABASE() AND table_name='market_orders' AND index_name IN
 ('orders_mode_created_at','orders_mode_completed_at','orders_payment_mode','orders_checkout_deadline'));
SET @sp_order_check=IF(EXISTS(SELECT 1 FROM information_schema.table_constraints WHERE table_schema=DATABASE() AND table_name='market_orders'
 AND constraint_name='sp_orders_reward'),'DROP CHECK sp_orders_reward,','');
SET @sp_sql=IF(@sp_ready=1 AND @sp_old=9,CONCAT('ALTER TABLE market_orders ',@sp_order_check,IFNULL(CONCAT(@sp_order_indexes,','),''),
 'DROP COLUMN fee_bps,DROP COLUMN total,DROP COLUMN reward,DROP COLUMN cost,DROP COLUMN payment,DROP COLUMN mode,DROP COLUMN checkout_until,DROP COLUMN checkout_closed,DROP COLUMN deal_expires,MODIFY status enum(''choosing'',''awaiting_acceptance'',''negotiating'',''in_progress'',''submitted'',''revision'',''disputed'',''completed'',''cancelled'',''archived'') NOT NULL'),'DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

SET @sp_sql=IF(@sp_ready=1 AND NOT EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='market_orders' AND index_name='orders_created_at'),'ALTER TABLE market_orders ADD INDEX orders_created_at (created_at)','DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

-- These profile attributes are obsolete credentials or eligibility flags, not settlement records.
SET @sp_member_drop=(SELECT GROUP_CONCAT(CONCAT('DROP COLUMN ',column_name)) FROM information_schema.columns WHERE table_schema=DATABASE()
 AND table_name='market_members' AND column_name IN ('eligible_until','payout_cipher','payout_mode','payout_shop'));
SET @sp_sql=IF(@sp_ready=1 AND @sp_member_drop IS NOT NULL,CONCAT('ALTER TABLE market_members ',@sp_member_drop),'DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;

UPDATE notifications SET related_type='marketSettings',related_id=NULL
 WHERE @sp_ready=1 AND type='market' AND related_type='marketFinance';

-- Discover eligible tables without dropping data or dependencies.
SET @sp_concat_limit=@@SESSION.group_concat_max_len;
SET SESSION group_concat_max_len=16384;
SELECT GROUP_CONCAT(CONCAT('SELECT ',QUOTE(t.table_name),' AS name, EXISTS(SELECT 1 FROM ',t.table_name,') AS keep_table')
 SEPARATOR ' UNION ALL ') INTO @sp_archive_probe
FROM information_schema.tables t WHERE t.table_schema=DATABASE() AND t.table_type='BASE TABLE' AND t.table_name IN (
 'market_report_checks','market_provider_health','market_accounts','market_ledger','market_operations','market_order_archive',
 'legacy_market_order_events','legacy_market_files','legacy_market_responses','legacy_market_orders','legacy_market_listings','legacy_market_contacts'
) AND NOT EXISTS(SELECT 1 FROM information_schema.key_column_usage k
 WHERE k.referenced_table_schema=t.table_schema AND k.referenced_table_name=t.table_name)
 AND NOT EXISTS(SELECT 1 FROM information_schema.view_table_usage v WHERE v.table_schema=t.table_schema AND v.table_name=t.table_name)
 AND NOT EXISTS(SELECT 1 FROM information_schema.triggers g WHERE g.trigger_schema=t.table_schema
   AND g.event_object_table<>t.table_name AND LOCATE(t.table_name,g.action_statement)>0)
 AND NOT EXISTS(SELECT 1 FROM information_schema.routines r WHERE r.routine_schema=t.table_schema AND LOCATE(t.table_name,r.routine_definition)>0)
 AND NOT EXISTS(SELECT 1 FROM information_schema.events e WHERE e.event_schema=t.table_schema AND LOCATE(t.table_name,e.event_definition)>0);
SET @sp_empty_archives=NULL;
SET @sp_sql=IF(@sp_ready=1 AND @sp_archive_probe IS NOT NULL,
 CONCAT('SELECT GROUP_CONCAT(name ORDER BY name) INTO @sp_empty_archives FROM (',@sp_archive_probe,') a WHERE keep_table=0'),'DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;
SET @sp_sql=IF(@sp_ready=1 AND @sp_empty_archives IS NOT NULL,CONCAT('DROP TABLE ',@sp_empty_archives),'DO 0');
PREPARE sp_market_stmt FROM @sp_sql;
EXECUTE sp_market_stmt;
DEALLOCATE PREPARE sp_market_stmt;
SET SESSION group_concat_max_len=@sp_concat_limit;

SET @sp_applied=@sp_ready=1 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_orders' AND column_name='mode')
 AND NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='market_members' AND column_name='payout_cipher')
 AND EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='market_orders' AND index_name='orders_created_at');
SET SESSION sql_mode=@sp_old_mode;
SET SESSION time_zone=@sp_old_tz;
DO RELEASE_LOCK(@sp_lock_name);
SELECT IF(@sp_applied,'OK: marketplace cleanup complete','BLOCKED: schema incomplete; keep application paused') AS market_cleanup;
