<?php
declare(strict_types=1);
// Входная точка HTTP. Выдаёт оболочку приложения, служебные ответы и передаёт запросы API маршрутизатору.
use StudPulse\Config;
use StudPulse\Http\{Request, Router, ApiError};
use StudPulse\Security\Auth;
ini_set('display_errors', '0');
try {
    require dirname(__DIR__) . '/app/bootstrap.php';
} catch (\Throwable $error) {
    Router::error($error);
}
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if (PHP_SAPI === 'cli-server' && $path !== '/') {
    $candidate = realpath(__DIR__ . $path);
    if (
        $candidate
        && str_starts_with(strtolower($candidate), strtolower(__DIR__ . DIRECTORY_SEPARATOR))
        && is_file($candidate)
        && !str_ends_with(strtolower($path), '.php')
    ) {
        return false;
    }
}
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');
header('Permissions-Policy: camera=(self), microphone=(), geolocation=()');
header(
    "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:"
        . ($path === '/notes' ? ' blob:' : '')
        . "; connect-src 'self' https://tiles.openfreemap.org "
        . rtrim(Config::get('APP_BASE_URL'), '/')
        . "; frame-src 'self' https://www.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
        . ($path === '/notes' ? "; style-src-attr 'unsafe-inline'; worker-src 'self' blob:; font-src 'self' blob:" : "")
);
if (!Config::local() && Config::get('APP_ENV') !== '') {
    header('Strict-Transport-Security: max-age=31536000');
}
header('Cache-Control: no-store');
if ($path === '/health/live') {
    header('Content-Type: application/json');
    echo '{"status":"alive"}';
    exit;
}
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '' && $origin === rtrim(Config::get('FRONTEND_ORIGIN'), '/')) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Credentials: true');
    header('Vary: Origin');
    header('Access-Control-Expose-Headers: X-Request-ID, Retry-After, ETag');
}
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    if ($origin !== rtrim(Config::get('FRONTEND_ORIGIN'), '/')) {
        http_response_code(403);
        exit;
    }
    header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, X-NTB-Owner, X-CSRF-Token, Idempotency-Key, Authorization, If-None-Match, Content-Range, X-Chunk-SHA256, X-Draw-Source-Offset');
    http_response_code(204);
    exit;
}
if ($path === '/runtime-config.js') {
    header('Content-Type: text/javascript; charset=utf-8');
    echo 'export default '
        . json_encode(
            [
                'apiBase' => '',
                'staticOnly' => false,
                'localDevelopment' => Config::local(),
                'adminContact' => Config::get('ADMIN_CONTACT'),
            ],
            JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_THROW_ON_ERROR
        )
        . ';';
    exit;
}
if ($path === '/api/openapi.json') {
    header('Content-Type: application/json; charset=utf-8');
    require ROOT . '/api/openapi.php';
    exit;
}
$request = null;
try {
    $request = new Request();
    if (preg_match('~^/calendar/feed/([a-f0-9-]{36})/([A-Za-z0-9_-]{43})\.ics$~', $path, $feed)) {
        Config::validate();
        (new StudPulse\Http\CalendarController())->feed($feed[1], $feed[2]);
    }
    if ($path === '/health/ready') {
        $a = new Auth($request);
        $a->require('settings:read');
        if (($a->user['app_role'] ?? '') !== 'system_admin') {
            throw new ApiError(403, 'FORBIDDEN', 'Защищённая проверка готовности');
        }
        $checks = ['configuration' => 'ready', 'database' => 'ready', 'schema' => 'ready', 'storage' => 'ready'];
        try {
            Config::validate();
        } catch (\RuntimeException) {
            $checks['configuration'] = 'invalid';
        }
        $storage = Config::storage();
        if (!is_dir($storage) || !is_readable($storage) || !is_writable($storage)) {
            $checks['storage'] = 'unavailable';
        }
        try {
            if (StudPulse\Database\Schema::differences()) {
                $checks['schema'] = 'mismatch';
            }
        } catch (\PDOException) {
            $checks['database'] = 'unavailable';
            $checks['schema'] = 'not_checked';
        } catch (\RuntimeException) {
            $checks['schema'] = 'unavailable';
        }
        $ready = !array_diff($checks, ['ready']);
        Router::respond([
            'status' => $ready ? 'ready' : 'not_ready',
            'database' => $checks['database'],
            'checks' => $checks,
            // This endpoint only checks local prerequisites. External services require their own verification.
            'productionReady' => false,
            'externalServices' => 'not_checked',
        ], $request, $ready ? 200 : 503);
    }
    if (str_starts_with($path, '/api/')) {
        Router::respond((new Router())->dispatch($request), $request);
    }
    if ($path === '/ntb/connect') {
        require ROOT . '/lib/connect.php';
        exit;
    }
    if ($path === '/auth/google/callback') {
        $a = new Auth($request);
        try {
            $connection = (new StudPulse\Integrations\GoogleDrive())->callback($a, $request);
            if (!empty($connection['draw'])) {
                header('Location: /notes', true, 303);
                exit;
            }
            $library = $connection['library'];
            $result = !empty($library['next']) ? 'continue' : (empty($library['failed']) ? 'connected' : 'copy_error');
        } catch (ApiError $error) {
            if (!$a->user) {
                header('Location: /login', true, 303);
                exit;
            }
            $result = match ($error->errorCode) {
                'GOOGLE_SCOPE', 'GOOGLE_OFFLINE_ACCESS' => 'permissions',
                'GOOGLE_CONSENT_DENIED' => 'cancelled',
                'OAUTH_STATE' => 'expired',
                default => 'failed',
            };
        }
        header('Location: /settings?google=' . $result . '#integrations', true, 303);
        exit;
    }
    if ($path === '/dashboard') {
        header('Location: /schedule', true, 302);
        exit;
    }
    if (
        !preg_match(
            '~^/(?:login|legal/(?:privacy|terms)|schedule|grades|bars|rating|attendance(?:/scan)?|homework(?:/[a-f0-9-]{36})?|subjects/[a-f0-9-]{36}|teachers/[a-f0-9-]{36}|rooms/[a-f0-9-]{36}|library|ntb|market(?:/admin)?|notes|mail|materials/[a-f0-9-]{36}|map|notifications|headman(?:/[^?]*)?|settings(?:/[^?]*)?|offline)?$~i',
            $path
        )
    ) {
        http_response_code(404);
        require ROOT . '/app/views/404.php';
        exit;
    }
    $public = in_array($path, ['/login', '/offline', '/legal/privacy', '/legal/terms'], true);
    if (!$public) {
        try {
            $a = new Auth($request);
            if ($a->user && in_array(strtolower($path),['/market','/market/admin'],true)) {
                $student=\StudPulse\Domain\Market::student($a);
                if (strtolower($path)==='/market/admin') {
                    \StudPulse\Domain\MarketAdmin::require($student,1);
                }
            }
            if (!$a->user) {
                header('Location: /login', true, 303);
                exit;
            }
        } catch (ApiError $e) {
            if ($e->status === 403) {
                http_response_code(403);
                require ROOT . '/app/views/404.php';
                exit;
            }
            throw $e;
        } catch (\Throwable) {
            http_response_code(503);
            header('X-StudPulse-Shell: 1');
            require ROOT . '/app/views/shell.php';
            exit;
        }
    }
    if ($path === '/') {
        header('Location: /schedule', true, 303);
        exit;
    }
    if ($path === '/notes') {
        header('Content-Type: text/html; charset=utf-8');
        readfile(__DIR__ . '/assets/draw/shell.html');
        exit;
    }
    require ROOT . '/app/views/shell.php';
} catch (\Throwable $e) {
    Router::error($e, $request);
}
