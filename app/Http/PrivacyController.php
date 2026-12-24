<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Database\DB;
use StudPulse\Domain\{GroupRating, MarketOrders, MarketProfiles, MaterialStorage, Widgets};
use StudPulse\Integrations\{GoogleDrive, MpeiMailCache, MpeiMailDrafts};
use StudPulse\Security\Auth;
/**
 * Обслуживает операции пользователя с персональными данными и удалением аккаунта.
 */
final class PrivacyController
{
    public function export(Auth $a): array
    {
        $a->browserOnly(true);
        $sections = $this->sections($a);
        if (($_GET['download'] ?? '') === '1') {
            self::download($sections);
        }
        foreach ($sections as $name => $value) {
            if ($value instanceof \Generator) {
                $sections[$name] = iterator_to_array($value, false);
            }
        }
        return $sections;
    }
    // Готовим файл до отправки заголовков. При ошибке БД или расшифровки
    // клиент получит штатную ошибку API, а не обрезанный файл.
    private static function download(array $sections): never
    {
        $file = fopen('php://temp/maxmemory:2097152', 'w+b');
        if (!$file) {
            throw new \RuntimeException('Не удалось подготовить выгрузку');
        }
        try {
            $flags = JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR;
            $write = static function (string $chunk) use ($file): void {
                if (fwrite($file, $chunk) !== strlen($chunk)) {
                    throw new \RuntimeException('Ошибка записи выгрузки');
                }
            };
            $separator = '{';
            foreach ($sections as $name => $value) {
                $write($separator . json_encode($name, $flags) . ':');
                $separator = ',';
                if (!$value instanceof \Generator) {
                    $write(json_encode($value, $flags));
                    continue;
                }
                $write('[');
                $comma = '';
                foreach ($value as $row) {
                    $write($comma . json_encode($row, $flags));
                    $comma = ',';
                }
                $write(']');
            }
            $write('}');
            if (!rewind($file)) {
                throw new \RuntimeException('Ошибка чтения выгрузки');
            }
            header('Content-Type: application/json; charset=utf-8');
            header('Content-Disposition: attachment; filename="studpulse-personal-export.json"');
            header('Cache-Control: private, no-store');
            fpassthru($file);
        } finally {
            fclose($file);
        }
        exit;
    }
    private function sections(Auth $a): array
    {
        $user = $a->user['id'];
        $records = [];
        $owned = [
            'memberships' => ['group_memberships', 'user_id'],
            'subgroups' => ['subgroup_memberships', 'user_id'],
            'homework' => ['homework', 'author_user_id'],
            'homeworkCompletions' => ['homework_completions', 'user_id'],
            'homeworkExamples' => ['homework_examples', 'uploader_user_id'],
            'materials' => ['materials', 'owner_user_id'],
            'announcements' => ['group_announcements', 'author_user_id'],
            'notifications' => [
                'notifications',
                'recipient_user_id',
                'id,type,title,body,read_at,created_at,received_at',
            ],
            'rating' => ['group_rating_profiles', 'user_id'],
            'barsRatingHistory' => ['bars_rating_points', 'user_id'],
            'syncHistory' => [
                'sync_runs',
                'user_id',
                'provider,resource,trigger_type,started_at,ended_at,status,rows_changed,error_code',
            ],
            'sessions' => [
                'user_sessions',
                'user_id',
                'id,device_label,created_at,last_seen_at,expires_at,revoked_at',
            ],
            'apiTokens' => [
                'api_tokens',
                'user_id',
                'id,name,scopes,created_at,expires_at,last_used_at,revoked_at',
            ],
            'marketListings' => ['market_listings', 'owner_user_id'],
            'marketResponses' => ['market_responses', 'applicant_user_id'],
            'widgets' => ['scriptable_widgets', 'user_id', 'id,name,config,revision,created_at,updated_at'],
            'integrations' => ['provider_connections', 'user_id', 'provider,connection_status'],
        ];
        foreach ($owned as $key => [$table, $column]) {
            $fields = $owned[$key][2] ?? '*';
            $records[$key] = DB::stream("SELECT $fields FROM $table WHERE $column=?", [$user]);
        }
        return [
            'format' => 'studpulse-personal-export',
            'version' => 1,
            'exportedAt' => gmdate('c'),
            'profile' => $a->publicUser(),
            'settings' => json_decode(
                DB::one('SELECT preferences FROM user_preferences WHERE user_id=?', [$user])['preferences'] ?? '{}',
                true,
                32,
                JSON_THROW_ON_ERROR
            ),
            ...$records,
            'ntbBooks' => \StudPulse\Ntb\Selections::list($user),
            'marketReviews' => DB::stream('SELECT rating,comment,created_at FROM market_reviews WHERE author_user_id=?',[$user]),
            'marketOrders' => DB::stream(
                'SELECT id,listing_id,title,description,price,due_at,status,accepted_at,created_at,updated_at
            FROM market_orders o WHERE customer_user_id=? OR (performer_user_id=? AND (status<>\'archived\' OR kind=\'task\' OR accepted_at IS NOT NULL
                OR EXISTS(SELECT 1 FROM market_readers r WHERE r.order_id=o.id AND r.user_id=o.performer_user_id)))',
                [$user, $user]
            ),
            'marketContacts' => MarketProfiles::export($user),
            'marketPaymentTerms' => DB::stream(
                "SELECT t.order_id,t.pattern,t.method,t.advance,t.note,t.agreed_at,t.disputed,t.refund_amount,t.refund_agreed
                 FROM market_direct_terms t JOIN market_orders o ON o.id=t.order_id
                 WHERE o.customer_user_id=? OR o.performer_user_id=?", [$user,$user]
            ),
            'marketTransferMarks' => DB::stream(
                "SELECT t.order_id,t.phase,t.attempt,t.amount,t.state,t.sent_at,t.confirmed_at
                 FROM market_direct_transfers t JOIN market_orders o ON o.id=t.order_id
                 WHERE o.customer_user_id=? OR o.performer_user_id=?", [$user,$user]
            ),
            'marketEvents' => DB::stream(
                'SELECT order_id,event,comment,created_at FROM market_order_events WHERE actor_user_id=?',
                [$user]
            ),
            'drawCatalog' => (new DrawController())->catalog($a)['items'],
            'drawNotebooks' => DrawController::records($user),
            'materialFiles' => DB::stream(
                'SELECT f.id,f.material_id,f.original_name,f.mime_type,f.size_bytes,f.version,f.file_status,f.created_at
                FROM material_files f JOIN materials m ON m.id=f.material_id WHERE m.owner_user_id=?',
                [$user]
            ),
            'mailFolders' => DB::stream(
                'SELECT folder,unread_total,checked_at,scanned_at FROM mpei_mail_folders WHERE user_id=?',
                [$user]
            ),
            'mailMessages' => MpeiMailCache::exportEnvelopes($user),
            'mailDrafts' => MpeiMailDrafts::exportFor($user),
            'excluded' => [
                'credentials',
                'session_and_token_secrets',
                'mail_message_bodies',
                'binary_files',
                'other_users_data',
                'live_university_records',
            ],
        ];
    }
    public function erase(Auth $a, Request $r): array
    {
        $a->browserOnly(true);
        if (($r->body['confirmation'] ?? '') !== 'УДАЛИТЬ') {
            throw new ApiError(422, 'CONFIRM_REQUIRED', 'Введите УДАЛИТЬ для подтверждения');
        }
        return Idempotency::erase($a, $r, fn(callable $recordDeletion): array => $this->eraseAccount($a, $recordDeletion));
    }
    private function eraseAccount(Auth $a, callable $recordDeletion): array
    {
        $user = $a->user['id'];
        $locks = [];
        try {
            foreach (DB::all('SELECT id FROM drive_sync_roots WHERE user_id=? ORDER BY id', [$user]) as $root) {
                self::lock('drive-sync:' . $root['id'], $locks);
            }
            $drive = (new GoogleDrive())->disconnect(
                $a,
                static function (bool $driveCleanupWarning) use ($user, $recordDeletion): void {
                    DB::run(
                        "UPDATE users SET display_name='Удалённый пользователь',external_subject=NULL,provider=NULL,
                    status='deleted',university_verified_at=NULL,avatar_jpeg=NULL,avatar_version=NULL WHERE id=?",
                        [$user]
                    );
                    GroupRating::erase($user);
                    MpeiMailCache::erase($user);
                    foreach (
                        [
                            'user_sessions',
                            'api_tokens',
                            'scriptable_widgets',
                            'bars_accounts',
                            'provider_connections',
                            'oauth_states',
                            'push_subscriptions',
                            'market_favorites',
                            'ntb_books',
                            'ntb_connections',
                            'user_preferences',
                            'bars_academic_watch',
                            'bars_rating_points',
                            'calendar_subscriptions',
                            'subgroup_memberships',
                            'homework_completions',
                            'google_drive_folders',
                            'sync_runs',
                            'google_backup_jobs',
                            'draw_notebooks',
                            'draw_catalog',
                            'draw_drive_item_ids',
                        ] as $table
                    ) {
                        DB::run("DELETE FROM $table WHERE user_id=?", [$user]);
                    }
                    DB::run(
                        "UPDATE market_listings SET state='deleted' WHERE owner_user_id=? AND state<>'assigned'",
                        [$user]
                    );
                    DB::run(
                        "UPDATE market_responses SET state='withdrawn' WHERE applicant_user_id=? AND state='active'",
                        [$user]
                    );
                    MarketOrders::eraseMember($user);
                    MarketProfiles::erase($user);
                    DB::run("UPDATE market_members SET role='student',seen_at=NULL WHERE user_id=?",[$user]);
                    DB::run("DELETE f FROM market_files f JOIN market_listings l ON l.id=f.listing_id WHERE l.owner_user_id=? AND l.state='deleted'
                        AND NOT EXISTS (SELECT 1 FROM market_order_source_files o WHERE o.file_id=f.id)",[$user]);
                    DB::run('DELETE FROM notifications WHERE recipient_user_id=?', [$user]);
                    DB::run('DELETE FROM google_drive_copies WHERE recipient_user_id=?', [$user]);
                    DB::run(
                        'UPDATE drive_sync_roots SET active=0,page_token=NULL WHERE user_id=?',
                        [$user]
                    );
                    DB::run(
                        "UPDATE drive_sync_runs j JOIN drive_sync_roots r ON r.id=j.root_id
                    SET j.status='cancelled',j.finished_at=UTC_TIMESTAMP(6),j.checkpoint=JSON_OBJECT()
                    WHERE r.user_id=? AND j.status IN ('pending','running','retry','paused')",
                        [$user]
                    );
                    DB::run(
                        'DELETE q FROM drive_sync_repairs q JOIN drive_sync_roots r ON r.id=q.root_id WHERE r.user_id=?',
                        [$user]
                    );
                    DB::run(
                        'UPDATE drive_sync_entries e JOIN drive_sync_roots r ON r.id=e.root_id
                    SET e.upload_session=NULL,e.upload_file_id=NULL,e.resolution=NULL WHERE r.user_id=?',
                        [$user]
                    );
                    DB::run(
                        "UPDATE material_files f JOIN materials m ON m.id=f.material_id
                    SET f.file_status='deleted' WHERE m.owner_user_id=?",
                        [$user]
                    );
                    DB::run(
                        'UPDATE materials SET deleted_at=COALESCE(deleted_at,UTC_TIMESTAMP(6)) WHERE owner_user_id=?',
                        [$user]
                    );
                    DB::run(
                        'UPDATE homework SET deleted_at=COALESCE(deleted_at,UTC_TIMESTAMP(6)) WHERE author_user_id=?',
                        [$user]
                    );
                    DB::run(
                        'UPDATE group_memberships SET valid_to=UTC_TIMESTAMP(6) WHERE user_id=? AND valid_to>UTC_TIMESTAMP(6)',
                        [$user]
                    );
                    $recordDeletion($driveCleanupWarning);
                }
            );
        } finally {
            foreach (array_reverse($locks) as $lock) {
                DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
            }
        }
        try {
            Widgets::purgeUserFiles($user);
        } catch (\Throwable $error) {
            error_log('StudPulse widget account cleanup: ' . get_class($error));
        }
        try {
            MaterialStorage::purgeErasedFiles($user, 100);
        } catch (\Throwable $error) {
            error_log('StudPulse account storage cleanup: ' . get_class($error));
        }
        try {
            \StudPulse\Draw\ArchiveCleanup::eraseOwner($user);
        } catch (\Throwable $error) {
            error_log('StudPulse Draw account cleanup: ' . get_class($error));
        }
        Auth::cookie('', time() - 3600);
        return [
            'deleted' => true,
            'driveCleanupWarning' => $drive['driveCleanupWarning'],
        ];
    }
    private static function lock(string $name, array &$locks): void
    {
        if (!(int) DB::one('SELECT GET_LOCK(?,2) AS acquired', [$name])['acquired']) {
            throw new ApiError(
                409,
                'ACCOUNT_ERASE_BUSY',
                'Синхронизация ещё выполняется. Повторите удаление позже.'
            );
        }
        $locks[] = $name;
    }
}
