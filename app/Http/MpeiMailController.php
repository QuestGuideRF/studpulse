<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Bars\{BarsLesson, BarsOfficialAdapter, BarsTeacherDirectory};
use StudPulse\Database\DB;
use StudPulse\Integrations\{MpeiMailbox, MpeiMailCache, MpeiMailConnections, MpeiMailDrafts};
use StudPulse\Integrations\MpeiSchedule;
use StudPulse\Security\{Auth, RateLimit};
/**
 * Обслуживает университетский ящик, черновики и отправку писем в контексте текущей сессии StudPulse.
 */
final class MpeiMailController
{
    public function contacts(Auth $auth): array
    {
        $auth->browserOnly();
        $by = $_GET['by'] ?? 'name';
        $query = $_GET['q'] ?? '';
        if (
            !in_array($by, ['name', 'subject'], true)
            || !is_string($query)
            || !$this->directoryQuery($query = trim($query))
        ) {
            throw new ApiError(
                422,
                'MAIL_CONTACT_QUERY',
                'Введите фамилию или название дисциплины от трёх символов.'
            );
        }
        RateLimit::check('mail-contact:' . $auth->user['id'], 25, 60);
        $group = $auth->membership['canonical_code'] ?? null;
        $items = BarsTeacherDirectory::search($query, $by, $group);
        if ($by === 'name') {
            return ['items' => $items];
        }
        $today = new \DateTimeImmutable('today', new \DateTimeZone('Europe/Moscow'));
        $utc = new \DateTimeZone('UTC');
        $names = [];
        try {
            $schedule = (new BarsOfficialAdapter($auth))->getMySchedule(
                $today->modify('-14 days')->setTimezone($utc)->format('Y-m-d H:i:s'),
                $today->modify('+15 days')->setTimezone($utc)->format('Y-m-d H:i:s')
            );
            $key = BarsLesson::subjectKey($query);
            foreach ($schedule->items as $lesson) {
                if (
                    $lesson['status'] !== 'cancelled'
                    && BarsLesson::subjectKey($lesson['subject_title']) === $key
                    && !empty($lesson['teacher_name'])
                ) {
                    $names[$lesson['teacher_name']] = true;
                }
            }
        } catch (ApiError) {
        }
        $teachers = array_keys($names);
        if (!$teachers) {
            return ['items' => array_values(array_filter($items, static fn(array $item): bool => $item['ownGroup']))];
        }
        $own = [];
        $lookups = 0;
        foreach ($teachers as $teacher) {
            $matches = static fn(array $item): bool => MpeiSchedule::sameTeacher($teacher, $item['name']);
            $published = array_filter($items, $matches);
            if (!$published && $lookups < 3 && ($name = MpeiSchedule::teacherSurname($teacher)) !== '') {
                ++$lookups;
                try {
                    $published = array_filter(BarsTeacherDirectory::search($name, 'name', $group), $matches);
                } catch (ApiError) {
                    $lookups = 3;
                }
            }
            foreach ($published as $item) {
                $own[$item['email']] = $item;
            }
        }
        return ['items' => array_values($own)];
    }
    public function status(Auth $auth): array
    {
        $auth->browserOnly();
        $account = null;
        if (($auth->user['provider'] ?? '') === 'bars' && !empty($auth->user['university_verified_at'])) {
            $account = DB::one(
                'SELECT a.login,c.session_id,c.ciphertext,c.expires_at,c.poll_enabled,c.last_synced_at
                 FROM bars_accounts a LEFT JOIN mpei_mail_connections c
                    ON c.session_id=? AND c.expires_at>UTC_TIMESTAMP(6)
                 WHERE a.user_id=? ORDER BY a.verified_at DESC LIMIT 1',
                [$auth->session['id'], $auth->user['id']]
            );
        }
        $login = $account ? MpeiMailbox::shortLogin($account['login']) : null;
        $available = $login !== null && MpeiMailbox::available();
        $connection = $available && isset($account['session_id']) ? $account : null;
        if ($connection) {
            [$login] = MpeiMailConnections::credentials($connection);
        }
        return [
            'available' => $available,
            'connected' => $connection !== null,
            'address' => $login === null ? null : $login . '@mpei.ru',
            'mailbox' => $connection ? MpeiMailConnections::mailboxKey($login) : null,
            'lastSyncedAt' => self::syncedAt($connection['last_synced_at'] ?? null),
            'notifications' => (bool) ($connection['poll_enabled'] ?? false),
            'unread' => $connection ? MpeiMailCache::unread($this->scope($auth, $login, 'inbox')) : null,
            'expiresAt' => $connection ? gmdate('c', strtotime($connection['expires_at'] . ' UTC')) : null,
        ];
    }
    public function disconnect(Auth $auth): array
    {
        $auth->browserOnly();
        $connection = $this->connection($auth);
        [$login] = MpeiMailConnections::credentials($connection);
        $scope = $this->scope($auth, $login, 'inbox');
        return MpeiMailCache::locked(
            array_slice($scope, 0, 2),
            function () use ($scope): array {
                DB::transaction(
                    static function () use ($scope): void {
                        MpeiMailConnections::removeAccount($scope[0]);
                        MpeiMailCache::erase($scope[0], $scope[1]);
                    }
                );
                return ['connected' => false];
            }
        );
    }
    public function inbox(Auth $auth): array
    {
        $requested = $_GET['folder'] ?? 'inbox';
        $folder = $requested === 'hidden' ? 'hidden' : $this->folder($requested);
        $state = $_GET['state'] ?? 'all';
        $teacher = $_GET['teacher'] ?? '';
        $subject = $_GET['subject'] ?? '';
        $course = $_GET['course'] ?? '';
        if (
            !in_array($state, ['all', 'unread', 'read', 'flagged'], true)
            || !is_string($teacher)
            || $teacher !== '' && !$this->validAddress($teacher)
            || !is_string($subject)
            || !mb_check_encoding($subject, 'UTF-8')
            || mb_strlen($subject) > 120
            || preg_match('/[\x00-\x1f\x7f]/', $subject)
            || !is_string($course)
            || $course !== '' && !$this->directoryQuery($course = trim($course))
        ) {
            throw new ApiError(422, 'MPEI_MAIL_FILTER', 'Проверьте фильтры почты.');
        }
        $page = $this->number('page', 0, 10000, 0);
        $subject = trim($subject);
        $teacher = strtolower($teacher);
        $filters = compact('folder', 'state', 'teacher', 'subject', 'course', 'page');
        $filters['after'] = $_GET['after'] ?? '';
        if (!is_string($filters['after']) || strlen($filters['after']) > 48) {
            throw new ApiError(422, 'MPEI_MAIL_FILTER', 'Некорректное продолжение поиска.');
        }
        $connection = $this->connection($auth);
        [$login] = MpeiMailConnections::credentials($connection);
        $this->checkMailbox($login, $_GET['mailbox'] ?? null);
        $scope = $this->scope($auth, $login, $folder);
        if ($course !== '') {
            try {
                $contacts = BarsTeacherDirectory::search($course, 'subject', $auth->membership['canonical_code'] ?? null);
                $local = array_filter($contacts, static fn(array $item): bool => $item['ownGroup']);
                $filters['courseTeachers'] = array_values(array_column($local ?: $contacts, 'email'));
            } catch (ApiError) {
            }
            if (empty($filters['courseTeachers']) && $subject === '') {
                $filters['subject'] = $course;
            }
        }
        return MpeiMailCache::listing($scope, $filters);
    }
    public function sync(Auth $auth, Request $request): array
    {
        $folder = $this->folder($request->body['folder'] ?? 'inbox');
        $connection = $this->connection($auth);
        $credentials = MpeiMailConnections::credentials($connection);
        [$login] = $credentials;
        $this->checkMailbox($login, $request->body['mailbox'] ?? null);
        $scope = $this->scope($auth, $login, $folder);
        RateLimit::check('mpei-mail-sync:' . $auth->user['id'], 22, 60);
        try {
            return MpeiMailCache::locked($scope, fn(): array => MpeiMailCache::sync(
                $connection, $scope, $credentials, ($request->body['automatic'] ?? false) === true,
                is_string($request->body['checked'] ?? null) ? $request->body['checked'] : null
            ));
        } catch (ApiError $error) {
            if ($error->errorCode === 'MPEI_MAIL_AUTH') {
                MpeiMailConnections::remove($connection['session_id'], $connection['generation']);
            }
            throw $error;
        }
    }
    public function message(Auth $auth): array
    {
        $uid = $this->number('uid', 1, 4294967295);
        $validity = $this->number('validity', 1, 4294967295);
        $folder = $this->folder($_GET['folder'] ?? 'inbox');
        $connection = $this->connection($auth);
        [$login] = MpeiMailConnections::credentials($connection);
        $this->checkMailbox($login, $_GET['mailbox'] ?? null);
        $key = [...$this->scope($auth, $login, $folder), $validity, $uid];
        $cached = MpeiMailCache::readMessage($key, $known);
        if ($cached) {
            return $cached;
        }
        $message = $this->read($auth, $connection, 'message', compact('uid', 'validity', 'folder'));
        if (($message['uid'] ?? null) !== $uid) {
            throw new ApiError(502, 'MPEI_MAIL_UPSTREAM', 'Почтовый сервер вернул другое письмо.');
        }
        return $message + ['visible' => MpeiMailCache::saveMessage($connection, $key, $message, $known)];
    }
    public function attachment(Auth $auth): never
    {
        $uid = $this->number('uid', 1, 4294967295);
        $validity = $this->number('validity', 1, 4294967295);
        $part = $_GET['part'] ?? null;
        $folder = $this->folder($_GET['folder'] ?? 'inbox');
        if (!is_string($part) || !preg_match('/^[1-9][0-9]{0,2}(?:\.[1-9][0-9]{0,2}){0,11}$/D', $part)) {
            throw new ApiError(422, 'VALIDATION', 'Укажите вложение.');
        }
        [$name, $file] = $this->read(
            $auth,
            $this->connection($auth),
            'attachment',
            compact('uid', 'validity', 'part', 'folder')
        );
        header('Cache-Control: private, no-store');
        header('Content-Security-Policy: sandbox; default-src \'none\'');
        header('Content-Type: application/octet-stream');
        header("Content-Disposition: attachment; filename=\"attachment\"; filename*=UTF-8''" . rawurlencode($name));
        header('Content-Length: ' . fstat($file)['size']);
        fpassthru($file);
        fclose($file);
        exit;
    }
    public function readAll(Auth $auth, Request $request): array
    {
        $folder = $this->folder($request->body['folder'] ?? 'inbox');
        $connection = $this->connection($auth);
        [$login] = MpeiMailConnections::credentials($connection);
        $scope = $this->scope($auth, $login, $folder);
        $mailbox = $request->body['mailbox'] ?? null;
        return MpeiMailCache::locked(
            $scope,
            function () use ($auth, $connection, $scope, $folder, $mailbox): array {
                $result = $this->read($auth, $connection, 'read-all', ['folder' => $folder], $mailbox);
                $validity = $result['uidValidity'] ?? null;
                $through = $result['throughUid'] ?? null;
                $unread = $result['unread'] ?? null;
                if (
                    ($result['saved'] ?? null) !== true
                    || !is_int($validity)
                    || $validity < 1
                    || $validity > 4294967295
                    || !is_int($through)
                    || $through < 0
                    || $through > 4294967295
                    || !is_int($unread)
                    || $unread < 0
                    || $unread > 4294967295
                ) {
                    throw new ApiError(502, 'MPEI_MAIL_UPSTREAM', 'Exchange не подтвердил отметку писем.');
                }
                DB::transaction(
                    function () use ($connection, $scope, $validity, $through, $unread): void {
                        $this->assertActive($connection, $scope[0]);
                        MpeiMailCache::markAllRead($scope, $validity, $through, $unread);
                    }
                );
                return ['saved' => true, 'unread' => $unread];
            },
            5
        );
    }
    public function flags(Auth $auth, Request $request): array
    {
        $flag = $request->body['flag'] ?? null;
        $value = $request->body['value'] ?? null;
        if (!in_array($flag, ['read', 'flagged'], true) || !is_bool($value)) {
            throw new ApiError(422, 'MPEI_MAIL_FLAG', 'Выберите отметку для письма.');
        }
        return $this->change($auth, $request, compact('flag', 'value'));
    }
    public function visibility(Auth $auth, Request $request): array
    {
        $body = $request->body;
        $mailbox = $body['mailbox'] ?? null;
        $visible = $body['visible'] ?? null;
        if (!is_bool($visible) || !is_string($mailbox) || !preg_match('/^[a-f0-9]{64}$/D', $mailbox)) {
            throw new ApiError(422, 'VALIDATION', 'Выберите письмо и его видимость.');
        }
        $folder = $this->folder($body['folder'] ?? null);
        $uid = $this->mailNumber($body['uid'] ?? null, 1, 4294967295);
        $validity = $this->mailNumber($body['validity'] ?? null, 1, 4294967295);
        $connection = $this->connection($auth);
        [$login] = MpeiMailConnections::credentials($connection);
        $this->checkMailbox($login, $mailbox);
        $scope = $this->scope($auth, $login, $folder);
        return MpeiMailCache::locked(
            $scope,
            fn(): array => DB::transaction(
                function () use ($connection, $scope, $uid, $validity, $visible): array {
                    $this->assertActive($connection, $scope[0]);
                    MpeiMailCache::setVisible([...$scope, $validity, $uid], $visible);
                    return ['visible' => $visible];
                }
            ),
            3
        );
    }
    private function change(Auth $auth, Request $request, array $extra): array
    {
        $folder = $this->folder($request->body['folder'] ?? 'inbox');
        $uid = $this->mailNumber($request->body['uid'] ?? null, 1, 4294967295);
        $validity = $this->mailNumber($request->body['validity'] ?? null, 1, 4294967295);
        $mailbox = $request->body['mailbox'] ?? null;
        $connection = $this->connection($auth);
        [$login] = MpeiMailConnections::credentials($connection);
        $scope = $this->scope($auth, $login, $folder);
        return MpeiMailCache::locked(
            $scope,
            function () use ($auth, $connection, $folder, $uid, $validity, $mailbox, $extra, $scope): array {
                $result = $this->read(
                    $auth,
                    $connection,
                    'flags',
                    compact('folder', 'uid', 'validity') + $extra,
                    $mailbox
                );
                DB::transaction(
                    function () use ($connection, $scope, $uid, $validity, $extra): void {
                        $this->assertActive($connection, $scope[0]);
                        MpeiMailCache::changeFlag($scope, $uid, $validity, $extra['flag'], $extra['value']);
                    }
                );
                return $result;
            },
            5
        );
    }
    public function drafts(Auth $auth): array
    {
        return MpeiMailDrafts::listing($this->draftScope($auth), $this->number('page', 0, 10000, 0));
    }
    public function draft(Auth $auth, string $id): array
    {
        return MpeiMailDrafts::get($this->draftScope($auth), $this->draftId($id));
    }
    public function saveDraft(Auth $auth, Request $request, string $id): array
    {
        $connection = $this->connection($auth);
        $scope = $this->draftScope($auth, $connection, $request->body['mailbox'] ?? null);
        $this->checkPostSize();
        $removed = $request->body['removed'] ?? [];
        if (!is_array($removed) || !array_is_list($removed)) {
            throw new ApiError(422, 'VALIDATION', 'Проверьте вложения черновика.');
        }
        $id = $this->draftId($id);
        $revision = $this->mailNumber($request->body['revision'] ?? null, 0, 4294967294);
        return MpeiMailCache::locked(
            $scope,
            fn(): array => DB::transaction(
                function () use ($connection, $scope, $id, $revision, $request, $removed): array {
                    $this->assertActive($connection, $scope[0]);
                    return MpeiMailDrafts::save(
                        $scope,
                        $id,
                        $revision,
                        $this->fields($request->body, true),
                        $this->uploads(),
                        array_map($this->draftId(...), $removed)
                    );
                }
            )
        );
    }
    public function deleteDraft(Auth $auth, Request $request, string $id): array
    {
        $connection = $this->connection($auth);
        $scope = $this->draftScope($auth, $connection, $request->body['mailbox'] ?? null);
        $revision = $this->mailNumber($request->body['revision'] ?? null, 1, 4294967294);
        return MpeiMailCache::locked(
            $scope,
            fn(): array => DB::transaction(
                function () use ($connection, $scope, $id, $revision): array {
                    $this->assertActive($connection, $scope[0]);
                    MpeiMailDrafts::remove($scope, $this->draftId($id), $revision);
                    return ['deleted' => true];
                }
            )
        );
    }
    /**
     * Проверяет состояние черновика и его принадлежность действующему подключению перед передачей письма
     * почтовому клиенту.
     */
    public function send(Auth $auth, Request $request): array
    {
        $connection = $this->connection($auth);
        RateLimit::check('mpei-mail-send:' . $auth->user['id'], 8, 300);
        $this->checkPostSize();
        [$login, $password] = MpeiMailConnections::credentials($connection);
        $this->checkMailbox($login, $request->body['mailbox'] ?? null);
        $from = $login . '@mpei.ru';
        $scope = $this->scope($auth, $login, 'sent');
        if (isset($request->body['from']) && $request->body['from'] !== $from) {
            throw new ApiError(422, 'MPEI_MAIL_SENDER', 'Выберите свой подключённый адрес МЭИ.');
        }
        $id = isset($request->body['draftId']) ? $this->draftId($request->body['draftId']) : null;
        $revision = $id ? $this->mailNumber($request->body['revision'] ?? null, 1, 4294967294) : null;
        return MpeiMailCache::locked(
            array_slice($scope, 0, 2),
            function () use ($connection, $scope, $request, $id, $revision, $login, $password, $from): array {
                $current = MpeiMailConnections::find($connection['session_id']);
                if (($current['generation'] ?? null) !== $connection['generation']) {
                    throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Войдите в БАРС заново, чтобы открыть почту.');
                }
                $draftScope = array_slice($scope, 0, 2);
                $draft = $id ? MpeiMailDrafts::reserve($draftScope, $id, $revision) : null;
                $attachments = [];
                $mime = null;
                $sent = false;
                $unknown = false;
                try {
                    [
                        'to' => $to,
                        'subject' => $subject,
                        'text' => $text,
                        'inReplyTo' => $inReplyTo,
                    ] = $this->fields($draft ?? $request->body);
                    $files = $draft ? $attachments = MpeiMailDrafts::temporaryAttachments($draft) : $this->uploads();
                    if (trim($text) === '' && !$files) {
                        throw new ApiError(422, 'VALIDATION', 'Введите текст или прикрепите файл.');
                    }
                    $mime = MpeiMailbox::mime($from, $to, $subject, $text, $files, $inReplyTo);
                    Idempotency::beginMailDelivery($scope[0], $request);
                    try {
                        MpeiMailbox::send($login, $password, $from, $to, $mime);
                    } catch (ApiError $error) {
                        if ($error->errorCode !== 'MPEI_MAIL_DELIVERY_UNKNOWN') {
                            Idempotency::mailRejected($scope[0], $request);
                        }
                        throw $error;
                    }
                    $sent = true;
                    try {
                        $saved = MpeiMailbox::saveSent($login, $password, $mime);
                        MpeiMailCache::enqueue($scope, true);
                    } catch (\Throwable $error) {
                        $saved = false;
                        error_log('StudPulse MPEI sent copy: ' . get_class($error));
                    }
                    return ['sent' => true, 'copySaved' => $saved];
                } catch (ApiError $error) {
                    $unknown = $error->errorCode === 'MPEI_MAIL_DELIVERY_UNKNOWN';
                    throw $error;
                } finally {
                    if ($mime) {
                        fclose($mime);
                    }
                    foreach ($attachments as [, , $handle]) {
                        fclose($handle);
                    }
                    if ($draft && !$unknown) {
                        try {
                            MpeiMailDrafts::finish($draftScope, $id, $sent);
                        } catch (\Throwable $error) {
                            if (!$sent) {
                                throw $error;
                            }
                            error_log('StudPulse MPEI draft cleanup: ' . get_class($error));
                        }
                    }
                }
            }
        );
    }
    private function checkPostSize(): void
    {
        if (
            $_POST === []
            && $_FILES === []
            && str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'multipart/form-data')
        ) {
            throw new ApiError(
                413,
                'MPEI_MAIL_FILE_SIZE',
                'Сервер отклонил размер письма. Проверьте объём вложений.'
            );
        }
    }
    private function fields(array $body, bool $draft = false): array
    {
        $to = $body['to'] ?? null;
        $subject = $body['subject'] ?? null;
        $text = $body['text'] ?? null;
        if (
            !is_string($to)
            || ($draft ? strlen($to) > 254 || !mb_check_encoding($to, 'UTF-8') || preg_match('/[\x00-\x1f\x7f]/', $to) : !$this->validAddress($to))
            || !is_string($subject)
            || !mb_check_encoding($subject, 'UTF-8')
            || mb_strlen($subject) > 180
            || preg_match('/[\x00-\x1f\x7f]/', $subject)
            || !is_string($text)
            || !mb_check_encoding($text, 'UTF-8')
            || strlen($text) > 100000
        ) {
            throw new ApiError(422, 'VALIDATION', 'Проверьте адрес, тему и текст письма.');
        }
        $inReplyTo = MpeiMailbox::replyId($body['inReplyTo'] ?? null);
        return compact('to', 'subject', 'text', 'inReplyTo');
    }
    /**
     * Привязывает чтение и изменение черновика к текущей браузерной сессии и подключённому почтовому
     * ящику.
     */
    private function draftScope(Auth $auth, ?array $connection = null, mixed $mailbox = null): array
    {
        [$login] = MpeiMailConnections::credentials($connection ?? $this->connection($auth));
        $this->checkMailbox($login, $connection === null ? ($_GET['mailbox'] ?? null) : $mailbox);
        return [$auth->user['id'], MpeiMailConnections::mailboxKey($login)];
    }
    private function assertActive(array $connection, string $user): void
    {
        if (!MpeiMailCache::active($connection, $user)) {
            throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Подключение к почте уже завершено.');
        }
    }
    private function draftId(mixed $id): string
    {
        if (!is_string($id) || !preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $id)) {
            throw new ApiError(422, 'VALIDATION', 'Некорректный идентификатор черновика.');
        }
        return $id;
    }
    private function connection(Auth $auth): array
    {
        $auth->browserOnly();
        if (!MpeiMailbox::available()) {
            throw new ApiError(503, 'MPEI_MAIL_DISABLED', 'Почта МЭИ сейчас недоступна.');
        }
        $connection = MpeiMailConnections::find($auth->session['id']);
        if (!$connection) {
            throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Войдите в БАРС заново, чтобы открыть почту.');
        }
        return $connection;
    }
    private function read(Auth $auth, array $connection, string $action, array $params, mixed $mailbox = null): array
    {
        RateLimit::check('mpei-mail-read:' . $auth->user['id'], 24, 60);
        [$login, $password] = MpeiMailConnections::credentials($connection);
        $this->checkMailbox($login, $mailbox ?? $_GET['mailbox'] ?? null);
        try {
            return MpeiMailbox::read($action, $login, $password, $params);
        } catch (ApiError $error) {
            if ($error->errorCode === 'MPEI_MAIL_AUTH') {
                MpeiMailConnections::remove($connection['session_id'], $connection['generation']);
            }
            throw $error;
        }
    }
    private function checkMailbox(string $login, mixed $mailbox): void
    {
        if (
            $mailbox !== null
            && (!is_string($mailbox) || !hash_equals(MpeiMailConnections::mailboxKey($login), $mailbox))
        ) {
            throw new ApiError(404, 'MPEI_MAIL_MESSAGE', 'Письмо принадлежит другому почтовому ящику.');
        }
    }
    private static function syncedAt(?string $value): ?string
    {
        return $value === null ? null : gmdate('c', strtotime($value . ' UTC'));
    }
    private function scope(Auth $auth, string $login, string $folder): array
    {
        return [$auth->user['id'], MpeiMailConnections::mailboxKey($login), $folder];
    }
    private function number(string $key, int $min, int $max, ?int $default = null): int
    {
        return $this->mailNumber($_GET[$key] ?? $default, $min, $max);
    }
    private function mailNumber(mixed $input, int $min, int $max): int
    {
        $value = is_int($input) || is_string($input) ? filter_var($input, FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => $max]]) : false;
        if ($value === false) {
            throw new ApiError(422, 'VALIDATION', 'Некорректный параметр почты.');
        }
        return $value;
    }
    private function folder(mixed $folder): string
    {
        if (!in_array($folder, ['inbox', 'sent'], true)) {
            throw new ApiError(422, 'MPEI_MAIL_FOLDER', 'Выберите почтовую папку.');
        }
        return $folder;
    }
    private function validAddress(string $address): bool
    {
        return strlen($address) <= 254 && !preg_match('/[\x00-\x20\x7f<>]/', $address) && filter_var($address, FILTER_VALIDATE_EMAIL) !== false;
    }
    private function directoryQuery(string $query): bool
    {
        return preg_match('/^[\p{L}\p{M}\p{N} .(),\/№«»+\-–—]{3,120}$/uD', $query) === 1;
    }
    private function uploads(): array
    {
        $files = Request::uploadedFiles();
        $result = [];
        foreach ($files as $file) {
            if (($file['error'] ?? null) === UPLOAD_ERR_NO_FILE) {
                continue;
            }
            $path = $file['tmp_name'] ?? '';
            if (in_array($file['error'] ?? null, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)) {
                throw new ApiError(413, 'MPEI_MAIL_FILE_SIZE', 'Сервер отклонил размер вложения.');
            }
            if (($file['error'] ?? null) !== UPLOAD_ERR_OK || !is_string($path) || !is_uploaded_file($path)) {
                throw new ApiError(422, 'VALIDATION', 'Не удалось принять вложение.');
            }
            $result[] = [MpeiMailbox::safeName((string) $file['name']), $path];
        }
        return $result;
    }
}
