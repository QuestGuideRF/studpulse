<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Database\{DB, JournalLease};
use StudPulse\Integrations\MpeiMailConnections;
use StudPulse\Security\Auth;
use StudPulse\Security\Crypto;
/**
 * Связывает ключ операции с владельцем, содержимым запроса и подтверждённым ответом.
 */
final class Idempotency
{
    /**
     * Связывает ключ с телом запроса, контрольными суммами вложений и контекстом прав. При повторе отдаёт
     * сохранённый результат, а несовпадение запроса считается конфликтом.
     * Обычная операция и запись результата выполняются в одной транзакции. Для внешних эффектов и операций
     * СтудМаркета используется именованная блокировка, чтобы конкурентный повтор получил явный статус
     * выполнения.
     * Ответы с одноразовыми секретами очищаются перед сохранением. Ответы черновиков почты дополнительно
     * связаны с сессией и шифруются.
     */
    public static function execute(
        Auth $a,
        Request $r,
        callable $handler,
        ?array $journal = null,
        bool $external = false,
        bool $journalWrite = false,
        ?callable $prepare = null,
        ?callable $confirmJournal = null,
    ): mixed {
        if ($journalWrite && (!$external || empty($journal['group_id']) || DB::connection()->inTransaction())) {
            throw new \LogicException('Journal write requires an external request and a verified group');
        }
        $keyHash = self::keyHash($r);
        $fileFingerprints = [];
        foreach (Request::uploadedFiles() as $upload) {
            $temporaryPath = $upload['tmp_name'] ?? null;
            $checksum = is_string($temporaryPath) && is_uploaded_file($temporaryPath) ? Request::uploadHash($temporaryPath) : null;
            if (isset($_FILES['file'])) {
                $fileFingerprints['file'] = $checksum;
            } else {
                $fileFingerprints[] = [$upload['name'] ?? null, $checksum, $upload['error'] ?? null];
            }
        }
        $market = str_starts_with($r->path, '/api/v1/market/');
        $membership = $market ? null : $journal ?? $a->membership;
        $permissionContext = [
            $membership['id'] ?? null,
            $membership['group_id'] ?? null,
            $membership['term_id'] ?? null,
            $membership['role'] ?? null,
            $membership['valid_to'] ?? null,
            $a->apiToken['id'] ?? 'browser',
        ];
        $payload = $r->method . $r->path . json_encode($r->body, JSON_THROW_ON_ERROR) . json_encode($fileFingerprints, JSON_THROW_ON_ERROR)
            . json_encode($permissionContext, JSON_THROW_ON_ERROR);
        $privateBrowserRequest = str_starts_with($r->path, '/api/v1/mail/') || $r->path === '/api/v1/attendance/qr' || $r->path === '/api/v1/push/config'
            || $r->path === '/api/v1/grades/auto'
            || $r->path === '/api/v1/market/settings' || ($market && str_ends_with($r->path, '/contacts'));
        if ($privateBrowserRequest) {
            $a->browserOnly();
        }
        $requestHash = $privateBrowserRequest ? Crypto::hash($a->session['id'] . ':' . $payload) : hash('sha256', $payload);
        $irreversibleExternal = $external && ($journalWrite || in_array($r->path, [
            '/api/v1/mail/send', '/api/v1/push/test', '/api/v1/attendance/qr', '/api/v1/grades/auto',
            '/api/v1/integrations/google/backup', '/api/v1/integrations/google/disconnect',
        ], true) || preg_match('~^/api/v1/materials/[^/]+/drive$~D', $r->path) && ($r->body['phase'] ?? null) === 'delete');
        $protected = $irreversibleExternal || $r->method === 'DELETE'
            || str_starts_with($r->path, '/api/v1/integrations/google/sync/conflicts')
            || str_starts_with($r->path, '/api/v1/draw/books/') && in_array($r->body['purged'] ?? null, ['1', 1], true)
            || $market && (str_ends_with($r->path, '/settlement') || $r->path === '/api/v1/market/admin');
        // Для автоматов защитный маркер привязан к ведомости и создаётся после проверки формы.
        $deferMarker = $journalWrite || in_array($r->path, ['/api/v1/mail/send', '/api/v1/grades/auto'], true);
        $claim = function () use ($a, $keyHash, $requestHash, $market, $external, $irreversibleExternal, $deferMarker, $journalWrite): ?array {
            $user = $a->user['id'];
            self::requireActive($user, exclusive: !$market && !$external);
            return self::claim($user, $keyHash, $requestHash, $irreversibleExternal, $deferMarker, $journalWrite);
        };
        // Повтор завершённого импорта не зависит от доступности РУЗ.
        // Для новой записи claim() ещё раз проверит ключ внутри транзакции.
        if ($prepare !== null) {
            $saved = DB::one("SELECT request_hash,response_json FROM idempotency_keys
                WHERE user_id=? AND key_hash=? AND state='completed' AND expires_at>UTC_TIMESTAMP(6)",
                [$a->user['id'], $keyHash]);
            if (isset($saved['response_json']) && hash_equals($saved['request_hash'], $requestHash)) {
                self::requireActive($a->user['id']);
                return json_decode($saved['response_json'], true, 32, JSON_THROW_ON_ERROR);
            }
            $handler = $prepare();
        }
        $lease = null;
        $executeOnce = function () use ($a, $r, $handler, $keyHash, $requestHash, $claim, $external, $protected, $journalWrite, &$lease, $confirmJournal) {
            $receipt = $external ? DB::transaction($claim) : $claim();
            if (isset($receipt['response_json'])) {
                $cachedResponse = json_decode($receipt['response_json'], true, 32, JSON_THROW_ON_ERROR);
                if (str_starts_with($r->path, '/api/v1/mail/drafts/') && isset($cachedResponse['sealed'])) {
                    $reply = json_decode(Crypto::decrypt($cachedResponse['sealed']), true, 32, JSON_THROW_ON_ERROR);
                    if (($reply['hash'] ?? '') !== $keyHash) {
                        throw new \RuntimeException('Invalid draft operation binding');
                    }
                    if (!MpeiMailConnections::find($a->session['id'])) {
                        throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Подключение к почте уже завершено.');
                    }
                    return $reply['result'];
                }
                if ($r->path === '/api/v1/grades/auto' && !isset($cachedResponse['actualStatus'])
                    && ($cachedResponse['confirmed'] ?? null) === true && isset($cachedResponse['decision'])) {
                    $cachedResponse['actualStatus'] = $cachedResponse['decision'] === 'accept' ? 'accepted' : 'declined';
                }
                return $cachedResponse;
            }
            $journalEffect = null;
            $effectOwner = $lease?->token;
            if (isset($receipt['reconcile'])) {
                // При повторе исходного ключа доступно только чтение. Ветка с POST недостижима.
                $pending = $receipt['reconcile'];
                if (!$confirmJournal) {
                    throw new ApiError(409, 'IDEMPOTENCY_OUTCOME_UNKNOWN', 'Обновите журнал и проверьте результат.');
                }
                $result = $confirmJournal($pending['proof']);
                $journalEffect = $pending['effect'];
                $effectOwner = $pending['token'];
            } elseif ($journalWrite) {
                try {
                    $result = $handler(static function (string $effect, callable $verify, array $proof) use ($a, $keyHash, &$journalEffect, $lease): bool {
                        if ($journalEffect !== null) {
                            throw new \LogicException('Only one journal form can be sent in a request');
                        }
                        // Не держим транзакцию при повторном чтении формы БАРС.
                        $pending = DB::one('SELECT lease_until>UTC_TIMESTAMP(6) AS busy
                            FROM bars_journal_pending WHERE effect_key=?', [$effect]);
                        if (!empty($pending['busy'])) {
                            throw new ApiError(409, 'JOURNAL_OUTCOME_UNKNOWN',
                                'Результат отправки уточняется. Обновите журнал через две минуты.');
                        }
                        if ($pending && !$verify()) {
                            $journalEffect = $effect;
                            DB::run('DELETE FROM bars_journal_pending WHERE effect_key=?
                                AND (lease_until IS NULL OR lease_until<=UTC_TIMESTAMP(6))', [$effect]);
                            return false;
                        }
                        self::beginJournalWrite($a->user['id'], $keyHash, $effect, $lease, $proof);
                        $journalEffect = $effect;
                        return true;
                    });
                } catch (\Throwable $error) {
                    if ($journalEffect === null) {
                        throw $error;
                    }
                    if ($error instanceof ApiError && $error->errorCode === 'BARS_LESSON_REJECTED') {
                        self::finishRejectedJournalWrite($a->user['id'], $keyHash, $journalEffect, $lease);
                        throw $error;
                    }
                    if (!$error instanceof ApiError) {
                        error_log('StudPulse journal: confirmation failed after sending the form.');
                    }
                    throw new ApiError(502, 'JOURNAL_OUTCOME_UNKNOWN',
                        'БАРС не подтвердил операцию. Обновите журнал. Если изменение не появилось, через две минуты откройте форму заново.');
                }
            } else {
                $result = $handler();
            }
            $cachedResponse = $result;
            if ($r->path === '/api/v1/headman/bars/sync' && ($result['status'] ?? '') === 'review') {
                // Предпросмотр содержит имена студентов. Не сохраняем его в квитанции запроса.
                $cachedResponse = ['status' => 'manual', 'reason' => 'Откройте свежий список посещаемости.'];
            }
            if (in_array($r->path, ['/api/v1/sync/refresh', '/api/v1/grades/auto'], true)) {
                // Повтор возвращает статус. Оценки остаются в персональном кеше БАРС.
                unset($cachedResponse['grades']);
            }
            if (
                in_array($r->path, ['/api/v1/widgets', '/api/v1/widgets/access'], true)
                && is_array($cachedResponse)
            ) {
                unset($cachedResponse['accessKey'], $cachedResponse['token']);
            }
            if ($r->path === '/api/v1/tokens' && is_array($cachedResponse)) {
                unset($cachedResponse['token']);
                $cachedResponse['message'] = 'Токен уже был показан один раз. Создайте новый, если не сохранили его.';
            }
            if ($r->path === '/api/v1/calendar/subscriptions' && is_array($cachedResponse)) {
                unset($cachedResponse['url']);
                $cachedResponse['message'] = 'Ссылка уже была показана один раз. Создайте новую, если не сохранили её.';
            }
            if ($r->path === '/api/v1/integrations/google/connect' && is_array($cachedResponse)) {
                unset($cachedResponse['url']);
                $cachedResponse['message'] = 'OAuth ссылка уже выдана. Начните новое подключение при необходимости.';
            }
            if (str_starts_with($r->path, '/api/v1/mail/drafts/')) {
                $cachedResponse = ['sealed' => Crypto::encrypt(json_encode(['hash' => $keyHash, 'result' => $result], JSON_THROW_ON_ERROR))];
            }
            $save = static fn(): int => DB::run(
                'UPDATE idempotency_keys SET response_json=?, state=?, expires_at=UTC_TIMESTAMP(6)+INTERVAL 1 DAY
                 WHERE user_id=? AND key_hash=? AND request_hash=?',
                [json_encode($cachedResponse, JSON_THROW_ON_ERROR), $protected && (!$journalWrite || $journalEffect !== null) ? 'protected' : 'completed', $a->user['id'], $keyHash, $requestHash]
            )->rowCount();
            $saved = $journalEffect === null ? $save() : DB::transaction(static function () use ($save, $journalEffect, $effectOwner): int {
                $saved = $save();
                if ($saved) {
                    DB::run('DELETE FROM bars_journal_pending WHERE effect_key=? AND lease_token=?', [$journalEffect, $effectOwner]);
                }
                return $saved;
            });
            if ($external && !$saved && (DB::one('SELECT status FROM users WHERE id=?', [$a->user['id']])['status'] ?? '') !== 'active') {
                throw new ApiError(401, 'AUTH_REQUIRED', 'Войдите в StudPulse');
            }
            return $result;
        };
        if (!$external && !$market) {
            return DB::transaction($executeOnce);
        }
        if ($journalWrite) {
            $user = $a->user['id'];
            // Удаление аккаунта и резервирование не могут пересечься. После
            // резервирования освобождаем GET_LOCK до первого обращения к БАРС.
            $lease = self::whileAccountActive($user, static fn() => JournalLease::acquire(
                'journal:' . $journal['group_id'], 'journal-user:' . $user
            ));
            try {
                return $executeOnce();
            } finally {
                $lease->release();
            }
        }
        $lockName = 'idem:' . substr(hash('sha256', $a->user['id'] . $keyHash), 0, 59);
        if (!(int) DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lockName])['acquired']) {
            throw new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Запрос ещё выполняется');
        }
        try {
            if ($external) {
                return self::whileAccountActive($a->user['id'], $executeOnce);
            }
            $attempts=$market && !$fileFingerprints && empty($r->body['uploadBatch'])?3:1;
            for ($attempt=1;;++$attempt) {
                try {
                    return DB::transaction($executeOnce);
                } catch (\PDOException $error) {
                    if (!$market || !in_array((int)($error->errorInfo[1]??0),[1205,1213],true)) throw $error;
                    if ($attempt>=$attempts) {
                        throw new ApiError(409,'IDEMPOTENCY_IN_PROGRESS','Запрос пересёкся с другой операцией. Повторите с тем же ключом.');
                    }
                    usleep(random_int(20000,90000)*$attempt);
                }
            }
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lockName]);
        }
    }
    /** Фиксируем отправку до POST. Защита действует и при другом ключе или другом старосте. */
    private static function beginJournalWrite(
        string $user,
        string $keyHash,
        string $effect,
        JournalLease $lease,
        array $proof
    ): void {
        DB::transaction(static function () use ($user, $keyHash, $effect, $lease, $proof): void {
            $lease->check();
            self::requireActive($user);
            if (!JournalLease::reserve($effect, $lease->token)) {
                throw new ApiError(409, 'JOURNAL_OUTCOME_UNKNOWN',
                    'Предыдущее изменение этой пары не подтверждено. Проверьте занятие в БАРС.');
            }
            $pending = json_encode(['effect' => $effect, 'token' => $lease->token, 'proof' => $proof], JSON_THROW_ON_ERROR);
            if (!DB::run("UPDATE idempotency_keys SET state='running',response_json=?
                WHERE user_id=? AND key_hash=? AND state='retryable'", [$pending, $user, $keyHash])->rowCount()) {
                throw new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Не удалось зарезервировать отправку.');
            }
        });
    }
    private static function finishRejectedJournalWrite(string $user, string $keyHash, string $effect, JournalLease $lease): void
    {
        DB::transaction(static function () use ($user, $keyHash, $effect, $lease): void {
            DB::run("UPDATE idempotency_keys SET state='retryable',response_json=NULL WHERE user_id=? AND key_hash=? AND state='running'", [$user, $keyHash]);
            DB::run('DELETE FROM bars_journal_pending WHERE effect_key=? AND lease_token=?', [$effect, $lease->token]);
        });
    }
    public static function requireActive(string $user, bool $exclusive = false): void
    {
        $lock = DB::connection()->inTransaction() ? ($exclusive ? ' FOR UPDATE' : ' FOR SHARE') : '';
        if ((DB::one('SELECT status FROM users WHERE id=?' . $lock, [$user])['status'] ?? '') !== 'active') {
            throw new ApiError(401, 'AUTH_REQUIRED', 'Войдите в StudPulse');
        }
    }
    /** Одноразовый маркер на студента и ведомость. Двоеточие недопустимо в ключе клиента. */
    public static function reserveExamAuto(string $user, string $ref, string $offer): bool
    {
        return self::insert($user, hash('sha256', 'exam-auto:' . $ref), $offer, 'protected') === 1;
    }
    /** БАРС явно отклонил запрос на запись. Следующая попытка начинается с новой формы. */
    public static function releaseExamAuto(string $user, string $ref, string $offer): void
    {
        DB::run("DELETE FROM idempotency_keys WHERE user_id=? AND key_hash=? AND request_hash=? AND state='protected'",
            [$user, hash('sha256', 'exam-auto:' . $ref), $offer]);
    }
    /** Проверяем ещё не завершённые предложения, включая данные из прошлого снимка. */
    public static function pendingExamAutos(string $user, array $subjects): array
    {
        $keys = [];
        foreach ($subjects as $index => $subject) {
            if (isset($subject['exam_auto']['ref']) && !in_array($subject['exam_auto']['status'], ['accepted', 'declined'], true)) {
                $keys[hash('sha256', 'exam-auto:' . $subject['exam_auto']['ref'])] = $index;
            }
        }
        if (!$keys) {
            return [];
        }
        $placeholders = implode(',', array_fill(0, count($keys), '?'));
        $claims = DB::all(
            "SELECT key_hash FROM idempotency_keys WHERE user_id=? AND key_hash IN ($placeholders)",
            [$user, ...array_keys($keys)]
        );
        return array_intersect_key($keys, array_column($claims, null, 'key_hash'));
    }
    public static function beginMailDelivery(string $user, Request $request): void
    {
        if (!DB::run("UPDATE idempotency_keys SET state='running' WHERE user_id=? AND key_hash=? AND state='retryable'",
            [$user, self::keyHash($request)])->rowCount()) {
            throw new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Не удалось зарезервировать отправку письма.');
        }
    }
    public static function mailRejected(string $user, Request $request): void
    {
        DB::run("UPDATE idempotency_keys SET state='retryable' WHERE user_id=? AND key_hash=? AND state='running'",
            [$user, self::keyHash($request)]);
    }
    /** Именованная блокировка защищает внешние эффекты без открытой транзакции и блокировок строк. */
    public static function whileAccountActive(string $user, callable $handler, int $wait = 2): mixed
    {
        $lock = 'erase:' . $user;
        if (!(int) DB::one('SELECT GET_LOCK(?,?) AS acquired', [$lock, $wait])['acquired']) {
            throw new ApiError(409, 'ACCOUNT_ERASE_BUSY', 'Другая операция с аккаунтом ещё выполняется. Повторите запрос.');
        }
        try {
            self::requireActive($user);
            return $handler();
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }
    /** Повтор удаления доступен только запросу, уже прошедшему проверки сессии и CSRF. */
    public static function erase(Auth $auth, Request $request, callable $handler): array
    {
        $user = $auth->user['id'];
        $keyHash = self::keyHash($request);
        $requestHash = Crypto::hash($auth->session['id'] . ':' . $request->method . ':' . $request->path
            . ':' . json_encode($request->body, JSON_THROW_ON_ERROR));
        $lock = 'erase:' . $user;
        if (!(int) DB::one('SELECT GET_LOCK(?,2) AS acquired', [$lock])['acquired']) {
            throw new ApiError(409, 'ACCOUNT_ERASE_BUSY', 'С аккаунтом выполняется другая операция. Повторите удаление позже.');
        }
        try {
            if (JournalLease::busy('journal-user:' . $user)) {
                throw new ApiError(409, 'ACCOUNT_ERASE_BUSY', 'Дождитесь завершения записи в журнал.');
            }
            $replay = DB::transaction(static function () use ($user, $keyHash, $requestHash): ?array {
                $status = DB::one('SELECT status FROM users WHERE id=? FOR UPDATE', [$user])['status'] ?? '';
                if ($status === 'active') {
                    self::claim($user, $keyHash, $requestHash);
                    return null;
                }
                $receipt = DB::one('SELECT request_hash,response_json FROM idempotency_keys
                    WHERE user_id=? AND key_hash=? AND expires_at>UTC_TIMESTAMP(6)', [$user, $keyHash]);
                if ($status !== 'deleted' || !isset($receipt['response_json']) || !hash_equals($receipt['request_hash'], $requestHash)) {
                    throw new ApiError(401, 'AUTH_REQUIRED', 'Войдите в StudPulse');
                }
                return json_decode($receipt['response_json'], true, 8, JSON_THROW_ON_ERROR);
            });
            if ($replay !== null) {
                Auth::cookie('', time() - 3600);
                return $replay;
            }
            return $handler(static function (bool $driveCleanupWarning) use ($user, $keyHash, $requestHash): void {
                DB::run('DELETE FROM idempotency_keys WHERE user_id=?', [$user]);
                self::insert($user, $keyHash, $requestHash, 'completed', ['deleted' => true, 'driveCleanupWarning' => $driveCleanupWarning]);
            });
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
        }
    }
    private static function keyHash(Request $request): string
    {
        $key = $request->header('Idempotency-Key');
        if (!preg_match('/^[A-Za-z0-9_-]{16,100}$/', $key)) {
            throw new ApiError(400, 'IDEMPOTENCY_REQUIRED', 'Укажите Idempotency-Key (16–100 символов)');
        }
        return hash('sha256', $key);
    }
    private static function claim(
        string $user,
        string $keyHash,
        string $requestHash,
        bool $irreversible = false,
        bool $deferMarker = false,
        bool $journalWrite = false
    ): ?array {
        $state = $irreversible && !$deferMarker ? 'running' : 'retryable';
        if (self::insert($user, $keyHash, $requestHash, $state)) {
            return null;
        }
        $receipt = DB::one('SELECT request_hash,response_json,state,expires_at<=UTC_TIMESTAMP(6) AS expired
            FROM idempotency_keys WHERE user_id=? AND key_hash=? FOR UPDATE',
            [$user, $keyHash]);
        if (!$receipt || !hash_equals($receipt['request_hash'], $requestHash)) {
            throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Этот ключ уже использован для другого запроса');
        }
        $legacyUnknown = $receipt['state'] === 'legacy' && $irreversible &&
            (!isset($receipt['response_json']) || $receipt['response_json'] === '{"sent":false,"deliveryUnknown":true}');
        if ($journalWrite && $receipt['state'] === 'running' && !$receipt['expired'] && isset($receipt['response_json'])) {
            $pending = json_decode($receipt['response_json'], true, 8, JSON_THROW_ON_ERROR);
            if (isset($pending['proof'], $pending['token'], $pending['effect'])) {
                return ['reconcile' => $pending];
            }
        }
        if ($receipt['state'] === 'running' || $legacyUnknown) {
            throw new ApiError(409, 'IDEMPOTENCY_OUTCOME_UNKNOWN', 'Исход операции не подтверждён. Проверьте результат перед повторной отправкой.');
        }
        if (!$receipt['expired'] && isset($receipt['response_json'])) {
            return $receipt;
        }
        if ($receipt['state'] === 'protected' || $receipt['state'] === 'legacy' && isset($receipt['response_json'])) {
            throw new ApiError(409, 'IDEMPOTENCY_EXPIRED', 'Сохранённый ответ истёк. Операция уже зарегистрирована.');
        }
        DB::run('UPDATE idempotency_keys SET state=?,response_json=NULL,expires_at=UTC_TIMESTAMP(6)+INTERVAL 1 DAY
            WHERE user_id=? AND key_hash=?', [$state, $user, $keyHash]);
        return null;
    }
    private static function insert(string $user, string $keyHash, string $requestHash, string $state, ?array $receipt = null): int
    {
        $mode = $receipt === null ? 'INSERT IGNORE' : 'INSERT';
        return DB::run("$mode INTO idempotency_keys(user_id,key_hash,request_hash,response_json,expires_at,state)
            VALUES(?,?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 DAY),?)",
            [$user, $keyHash, $requestHash, $receipt === null ? null : json_encode($receipt, JSON_THROW_ON_ERROR), $state])->rowCount();
    }
}
