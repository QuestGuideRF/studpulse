<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Config;
use StudPulse\Security\{Auth, RateLimit};
use StudPulse\Integrations\DriveLibrary;
/**
 * Выбирает обработчик API и применяет общие проверки доступа, CSRF, частоты и повторных запросов.
 */
final class Router
{
    /** Разбираем параметры пути один раз. Фигурные скобки допустимы только в таблице маршрутов. */
    private static function routePath(string $path): array
    {
        if (str_contains($path, '{')) {
            return ['', []];
        }
        $ids = [];
        $pattern = preg_replace_callback(
            '~(?<=/)[a-fA-F0-9-]{36}(?=/|$)~D',
            static function (array $part) use (&$ids): string {
                $ids[] = $part[0];
                return count($ids) === 1 ? '{id}' : '{example}';
            },
            $path
        );
        return [$pattern, $ids];
    }
    /**
     * Сопоставляет HTTP-метод и путь с таблицей маршрутов. Права, ограничения частоты и CSRF проверяются
     * до вызова изменяющих операций.
     * Двоичные части Draw и СтудМаркета используют отдельный путь повторной отправки. Целостность повтора
     * проверяется по диапазону и контрольной сумме.
     */
    public function dispatch(Request $r): mixed
    {
        if (Config::get('APP_ENV') === '') {
            throw new ApiError(503, 'SERVER_CONFIGURATION', 'Серверу StudPulse нужна рабочая конфигурация .env.');
        }
        $drawChunk = $r->method === 'PUT' && preg_match('~^/api/v1/draw/uploads/[a-f0-9-]{36}$~iD', $r->path);
        $marketUpload = preg_match('~^/api/v1/market/uploads(?:/[a-f0-9-]{36}/[a-f0-9-]{36})?$~D', $r->path) === 1;
        RateLimit::check(
            ($marketUpload ? 'market-upload-ip:' : ($drawChunk ? 'draw-chunk-ip:' : 'ip:')) . ($_SERVER['REMOTE_ADDR'] ?? ''),
            $marketUpload ? 3600 : 600
        );
        if (
            $r->method === 'POST'
            && preg_match('~^/api/v1/auth/bars/(login|send-code|code|profile|cancel)$~', $r->path, $match)
        ) {
            return (new BarsAuthController())->handle($r, $match[1]);
        }
        $sessionRequest = $r->path === '/api/v1/session' && $r->method === 'GET';
        $withSettings = $sessionRequest && ($_GET['settings'] ?? '') === '1';
        $auth = new Auth($r, withSettings: $withSettings);
        if ($sessionRequest) {
            $auth->refreshBarsMembership();
            $session = [
                'user' => $auth->publicUser(true, deferJournal: ($_GET['journal'] ?? '') === 'defer'),
                'csrf' => $auth->csrf(),
            ];
            if ($withSettings && $auth->session && $auth->user) {
                $session['settings'] = (new SettingsController())->get($auth);
            }
            return $session;
        }
        [$apiPath, $ids] = self::routePath(substr($r->path, strlen('/api/v1')));
        foreach (
            require ROOT . '/api/routes.php' as [
                $method,
                $pattern,
                $scope,
                $class,
                $action,
                $style,
            ]
        ) {
            if ($method !== $r->method || $pattern !== $apiPath) {
                continue;
            }
            $auth->require($scope);
            // Открытая вкладка Draw может пережить замену сессионной cookie другой вкладкой.
            $drawOwner = $r->header('X-Draw-Owner');
            if ($drawOwner !== '' && $drawOwner !== $auth->user['id']) {
                throw new ApiError(403, 'DRAW_OWNER', 'Аккаунт Draw изменился. Откройте блокноты заново.');
            }
            if (str_starts_with($pattern, '/market/')) {
                \StudPulse\Domain\Market::student($auth);
            }
            RateLimit::check(
                ($marketUpload ? 'market-upload-user:' : ($drawChunk ? 'draw-chunk-user:' : 'user:')) . $auth->user['id'],
                $marketUpload ? 1800 : 300
            );
            if ($auth->apiToken) {
                RateLimit::check('token:' . $auth->apiToken['id'], 120);
            }
            $invokeController = function (?callable $beginJournalWrite = null) use ($auth, $r, $class, $action, $style, $ids) {
                if ($class === null) {
                    return match ($action) {
                        'me' => $auth->publicUser(),
                        'logout' => (new SettingsController())->logout($auth),
                        'logoutAll' => (new SettingsController())->logout($auth, true),
                        default => throw new ApiError(404, 'NOT_FOUND', 'Не найдено'),
                    };
                }
                $controller = new $class();
                return match ($style) {
                    'auth' => $controller->{$action}($auth),
                    'request' => $beginJournalWrite === null
                        ? $controller->{$action}($auth, $r)
                        : $controller->{$action}($auth, $r, $beginJournalWrite),
                    'id' => $controller->{$action}($auth, $ids[0]),
                    'requestId' => $controller->{$action}($auth, $r, $ids[0]),
                    'requestIds' => $controller->{$action}($auth, $r, $ids[0], $ids[1]),
                    default => throw new \LogicException('Invalid route'),
                };
            };
            if (!in_array($method, ['GET', 'HEAD'], true)) {
                $auth->verifyCsrf($r);
                if ($pattern === '/ntb/search') {
                    return $invokeController();
                }
                if ($pattern==='/market/orders/{id}/presence') {
                    RateLimit::check('market:presence:'.$auth->user['id'],90);
                    return $invokeController();
                }
                if ($drawChunk && $pattern === '/draw/uploads/{id}') {
                    return Idempotency::whileAccountActive($auth->user['id'], $invokeController);
                }
                if ($marketUpload) {
                    if ($action === 'uploadChunk') {
                        return Idempotency::whileAccountActive($auth->user['id'], $invokeController);
                    }
                    // Byte ranges and checksums make each chunk replayable.
                    RateLimit::check('market-upload-begin:' . $auth->user['id'], 120);
                    return Idempotency::execute($auth, $r, $invokeController, external: true);
                }
                RateLimit::check('mutation:' . $auth->user['id'], 60);
                if ($pattern === '/privacy/delete') {
                    return $invokeController();
                }
                if (str_starts_with($pattern, '/market/')) {
                    ignore_user_abort(true);
                    $handler = $invokeController;
                    $invokeController = static function () use ($handler, $action, $auth) {
                        if (
                            in_array(
                                $action,
                                [
                                    'create',
                                    'respond',
                                    'requestService',
                                    'reportReview',
                                    'reportTarget',
                                    'result',
                                ],
                                true
                            )
                        ) {
                            RateLimit::check('market:' . $action . ':' . $auth->user['id'], 30);
                        }
                        return $handler();
                    };
                }
                if ($pattern === '/reports' && ($r->body['targetType'] ?? null) === 'market') {
                    RateLimit::check('market:report:' . $auth->user['id'], 10, 3600);
                }
                $journalScope = match (true) {
                    $scope === Auth::JOURNAL_WRITE => $auth->journal(allowToken: true),
                    str_starts_with($pattern, '/headman/classes'), str_starts_with($pattern, '/headman/attendance') => $auth->journal(),
                    default => null,
                };
                $journalWrite = $class === BarsJournalController::class && $scope === Auth::JOURNAL_WRITE;
                $external = $journalWrite || (str_starts_with($pattern, '/draw/') && $pattern !== '/draw/catalog/{id}') || in_array(
                    $pattern,
                    [
                        '/integrations/google/backup',
                        '/integrations/google/disconnect',
                        '/integrations/google/restore/preview',
                        '/integrations/google/sync/folder',
                        '/integrations/google/library/retry',
                        '/materials/{id}/drive',
                        '/push/test',
                        '/notifications/refresh',
                        '/sync/refresh',
                        '/rating/group/report',
                        '/mail/connection',
                        '/mail/send',
                        '/mail/sync',
                        '/mail/read-all',
                        '/mail/drafts/{id}',
                        '/mail/message/flags',
                        '/mail/message/visibility',
                        '/push/config',
                        '/attendance/qr',
                        '/grades/auto',
                    ],
                    true
                );
                if ($journalWrite) {
                    ignore_user_abort(true);
                }
                $prepare = match (true) {
                    $class === HomeworkController::class && in_array($action, ['create', 'update'], true)
                        && isset($r->body['lessonId']) =>
                        static fn() => (new HomeworkController())->prepareLesson($auth, $r, $ids[0] ?? null),
                    $class === HeadmanController::class && $action === 'importSchedule' =>
                        static fn() => (new HeadmanController())->prepareImport($auth, $r),
                    default => null,
                };
                $response = Idempotency::execute(
                    $auth, $r, $invokeController, $journalScope, $external, $journalWrite, $prepare,
                    $journalWrite
                        ? static fn(array $proof): array => (new BarsJournalController())->confirmWrite($auth, $r, $proof)
                        : null
                );
                if ($pattern === '/materials/{id}/files' && $method === 'POST') {
                    if (!empty($response['groupMaterial'])) {
                        $response['drive'] = self::syncCopies(
                            $r,
                            $response['materialId'],
                            'copy',
                            array_column($response['files'], 'id')
                        );
                    }
                } elseif ($method === 'DELETE' && in_array($pattern, ['/materials/{id}', '/files/{id}'], true)) {
                    if (!empty($response['groupMaterial'])) {
                        $response['drive'] = self::syncCopies($r, $response['materialId'], 'delete');
                    }
                    MaterialsController::releaseDeletedFiles($response['materialId']);
                }
                if (is_array($response)) {
                    unset($response['groupMaterial']);
                }
                return $response;
            }
            return $invokeController();
        }
        throw new ApiError(404, 'NOT_FOUND', 'Маршрут не найден');
    }
    /**
     * Пробует обработать связанные копии материалов после основного действия. Сбой Google Drive
     * возвращается как состояние синхронизации.
     */
    private static function syncCopies(Request $r, string $material, string $phase, array $files = []): array
    {
        try {
            return DriveLibrary::execute(material: $material, phase: $phase, files: $files);
        } catch (\Throwable $error) {
            error_log('StudPulse Drive copies: ' . get_class($error) . ' · ' . $r->correlationId);
            return ['completed' => 0, 'failed' => 1, 'errorCode' => 'DRIVE_INTERNAL', 'next' => null];
        }
    }
    /**
     * Выдаёт общий JSON-конверт. Если FastCGI завершил ответ СтудМаркета, отправка push-уведомлений может
     * продолжиться после подтверждения клиенту.
     */
    public static function respond(mixed $data, Request $r, int $status = 200): never
    {
        $campus = $r->path === '/api/v1/campus/buildings';
        $flags = JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR;
        $json = json_encode($data, $flags);
        if ($campus || $r->method === 'GET' && $status === 200 && preg_match(
            '~^/api/v1/(?:schedule|grades|attendance|subjects|rating|rating/group(?:/me|/subject)?|library(?:/subjects)?|materials/[a-f0-9-]{36})$~iD',
            $r->path
        )) {
            $etag = '"' . hash('sha256', $json) . '"';
            header('ETag: ' . $etag);
            header($campus ? 'Cache-Control: private, max-age=3600' : 'Cache-Control: private, no-store');
            if ($r->header('If-None-Match') === $etag) {
                http_response_code(304);
                exit;
            }
        }
        $meta = json_encode(['correlationId' => $r->correlationId, 'serverTime' => gmdate('c')], $flags);
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        if (!$campus) {
            header('Cache-Control: private, no-store');
        }
        header('X-Request-ID: ' . $r->correlationId);
        echo '{"data":', $json, ',"error":null,"meta":', $meta, '}';
        exit;
    }
    /**
     * Преобразует исключения во внешний код ошибки и связывает их с идентификатором запроса. Для ошибок
     * MySQL журнал хранит технический контекст, а API получает контролируемый ответ.
     */
    public static function error(\Throwable $e, ?Request $r = null): never
    {
        $id = $r?->correlationId ?? bin2hex(random_bytes(12));
        $api = $e instanceof ApiError;
        $barsAction = null;
        if ($api && preg_match('~^/api/v1/auth/bars/(login|send-code|code|profile)$~D', $r?->path ?? '', $match)) {
            $barsAction = $match[1];
        }
        $barsFailure = $api && (
            ($barsAction !== null && $e->status >= 500)
            || in_array($e->errorCode, ['BARS_PROFILE_FORMAT', 'BARS_AUTH_FORMAT'], true)
        );
        if (!$api || $barsFailure) {
            $dir = Config::storage() . '/logs';
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
            $record = [
                'at' => gmdate('c'),
                'correlationId' => $id,
                'exception' => get_class($e),
                'category' => $api ? 'bars_auth_failure' : 'internal_dependency_failure',
                'file' => basename($e->getFile()),
                'line' => $e->getLine(),
            ];
            if ($api) {
                $record['action'] = $barsAction ?? 'profile_check';
                $record['code'] = $e->errorCode;
                $record['status'] = $e->status;
                $record += array_intersect_key($e->logContext, array_flip([
                    'phase', 'page', 'bytes', 'tables', 'profileTable', 'menuLink', 'retried',
                ]));
                if (isset($e->details['upstreamStatus'])) {
                    $record['upstreamStatus'] = (int) $e->details['upstreamStatus'];
                }
            }
            if ($e instanceof \PDOException) {
                $record['sqlState'] = (string) ($e->errorInfo[0] ?? $e->getCode());
                $record['driverCode'] = (int) ($e->errorInfo[1] ?? 0);
                $record += \StudPulse\Database\DB::queryDiagnostic($e);
            }
            $entry = json_encode($record) . "\n";
            if (@file_put_contents(
                $dir . '/app-' . gmdate('Y-m-d') . '.log',
                $entry,
                FILE_APPEND | LOCK_EX
            ) === false) {
                error_log('StudPulse ' . trim($entry));
            }
            if ($e instanceof \PDOException) {
                $driver = (int) ($e->errorInfo[1] ?? 0);
                [$code, $message] = match ($driver) {
                    1044, 1045 => [
                        'DB_ACCESS_DENIED',
                        'MySQL отклонил доступ. Проверьте пользователя, пароль и права на базу в DATABASE_URL.',
                    ],
                    1049 => ['DB_DATABASE_MISSING', 'База из DATABASE_URL не найдена на MySQL-сервере.'],
                    1146 => [
                        'DB_TABLE_MISSING',
                        'Запросу нужна таблица, которой нет в базе. Для диагностики сообщите администратору код запроса.',
                    ],
                    1054 => [
                        'DB_COLUMN_MISSING',
                        'Структура таблиц БД не соответствует коду: отсутствует нужный столбец.',
                    ],
                    1142, 1143 => [
                        'DB_PERMISSION_DENIED',
                        'У пользователя MySQL нет права выполнить нужную операцию с таблицей.',
                    ],
                    2002, 2003, 2006, 2013 => [
                        'DB_CONNECTION_ERROR',
                        'Не удалось связаться с MySQL. Проверьте сервер и порт в DATABASE_URL.',
                    ],
                    default => [
                        'DB_OPERATION_FAILED',
                        'MySQL не выполнил операцию. Для диагностики используйте код MySQL и код запроса.',
                    ],
                };
                $e = new ApiError(503, $code, $message, ['mysqlCode' => $driver]);
                $api = true;
            }
        }
        $status = $api ? $e->status : 503;
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: private, no-store');
        header('X-Request-ID: ' . $id);
        $details = $api ? $e->details : [];
        if (isset($details['retryAfter'])) {
            header('Retry-After: ' . (int) $details['retryAfter']);
        }
        echo json_encode(
            [
                'data' => null,
                'error' => array_merge(
                    [
                        'code' => $api ? $e->errorCode : 'SERVICE_UNAVAILABLE',
                        'message' => $api ? $e->getMessage() : 'Сервис временно недоступен. Проверьте конфигурацию и подключение к БД.',
                        'correlationId' => $id,
                    ],
                    $details
                ),
                'meta' => ['correlationId' => $id],
            ],
            JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR
        );
        exit;
    }
}
