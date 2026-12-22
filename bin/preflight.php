<?php
declare(strict_types=1);
// Проверяет конфигурацию окружения и доступность зависимостей до запуска StudPulse.
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Database\Schema;
use StudPulse\Draw\ArchiveFiles;
use StudPulse\Http\ApiError;
use StudPulse\Integrations\MpeiMailbox;
if (PHP_SAPI !== 'cli') {
    exit(1);
}
$mode = $argv[1] ?? '';
function drawStorage(bool $create): bool
{
    try {
        ArchiveFiles::checkStorage($create);
        echo "Draw storage OK (права чтения и записи)\n";
        return true;
    } catch (ApiError $error) {
        fwrite(
            STDERR,
            'Draw storage FAIL ' . $error->errorCode . ' · ' . $error->getMessage() . PHP_EOL
        );
        return false;
    }
}
function checkMailRuntime(): bool
{
    if (!Config::bool('MPEI_MAIL_ENABLED')) {
        return true;
    }
    $ok = false;
    if (MpeiMailbox::available() && is_readable(MpeiMailbox::caFile())) {
        $process = @proc_open(
            [
                MpeiMailbox::python(),
                ROOT . '/scripts/mpei-mail.py',
                '--check',
                MpeiMailbox::caFile(),
            ],
            [0 => STDIN, 1 => STDOUT, 2 => STDERR],
            $pipes
        );
        $ok = is_resource($process) && proc_close($process) === 0;
    }
    echo $ok ? "MPEI Mail Python / TLS CA OK\n" : "MPEI Mail Python / TLS CA FAIL. Проверьте proc_open, MPEI_MAIL_PYTHON и цепочку сертификатов.\n";
    return $ok;
}
function checkDatabaseSchema(): bool
{
    $stage = 'подключение';
    try {
        $database = DB::connection();
        $version = (string) $database->query('SELECT VERSION()')->fetchColumn();
        if (stripos($version, 'MariaDB') !== false || !preg_match('/\b(\d+\.\d+\.\d+)\b/', $version, $match)
            || version_compare($match[1], '8.0.25', '<')) {
            echo "Версия сервера $version. Для StudPulse требуется MySQL 8.0.25 или новее.\n";
            return false;
        }
        echo "MySQL $version OK\n";
        $stage = 'сверка схемы';
        $differences = Schema::differences();
    } catch (PDOException $error) {
        printf(
            "MySQL / schema BLOCKED_HOSTING (%s, SQLSTATE %s, MySQL %d)\n",
            $stage,
            $error->errorInfo[0] ?? $error->getCode(),
            (int) ($error->errorInfo[1] ?? 0)
        );
        return false;
    } catch (RuntimeException $error) {
        echo "MySQL / schema FAIL ($stage) · " . $error->getMessage() . PHP_EOL;
        return false;
    }
    if ($differences) {
        echo "Schema mismatch. Сверьте отличия с database/schema.sql. Импорт полной схемы предназначен для пустой базы.\n";
        foreach ($differences as $difference) {
            echo "  $difference\n";
        }
        return false;
    }
    echo "StudPulse schema OK\n";
    return true;
}
if ($mode === '' || $mode === '--php-only') {
    $ok = PHP_VERSION_ID >= 80200 && PHP_INT_SIZE >= 8;
    echo 'PHP ' . PHP_VERSION . ' ' . ($ok ? 'OK' : 'FAIL') . PHP_EOL;
    foreach (
        [
            'pdo',
            'pdo_mysql',
            'openssl',
            'mbstring',
            'json',
            'curl',
            'fileinfo',
            'sodium',
            'zlib',
            'zip',
            'dom',
        ] as $extension
    ) {
        $loaded = extension_loaded($extension);
        echo $extension . ' ' . ($loaded ? 'OK' : 'FAIL') . PHP_EOL;
        $ok = $loaded && $ok;
    }
    $opcache = extension_loaded('Zend OPcache');
    echo 'OPcache CLI: '
        . (!$opcache ? 'недоступен' : (function_exists('opcache_get_status') && opcache_get_status(false) !== false ? 'включён' : 'отключён'))
        . PHP_EOL;
    if ($opcache) {
        echo 'OPcache: memory_consumption=' . ini_get('opcache.memory_consumption') . ', validate_timestamps='
            . ini_get('opcache.validate_timestamps')
            . ', revalidate_freq='
            . ini_get('opcache.revalidate_freq')
            . PHP_EOL;
    }
    if ($mode === '--php-only') {
        exit($ok ? 0 : 1);
    }
}
try {
    require dirname(__DIR__) . '/app/bootstrap.php';
    Config::validate();
} catch (Throwable) {
    fwrite(STDERR, "Config BLOCKED_HOSTING. Проверьте параметры приложения в .env и переменных окружения.\n");
    if ($mode === '') {
        echo "SSO BLOCKED_EXTERNAL; production readiness not certified\n";
    }
    exit(1);
}
switch ($mode) {
    case '--storage-path':
        echo Config::storage(), PHP_EOL;
        exit(0);
    case '--init-draw-storage':
        exit(drawStorage(true) ? 0 : 1);
    case '--mail-install-paths':
        if (Config::bool('MPEI_MAIL_ENABLED')) {
            echo MpeiMailbox::caSource(), "\n", MpeiMailbox::installedCaFile(), "\n", Config::get('MPEI_MAIL_PYTHON', 'python3') ?: 'python3', "\n";
        }
        exit(0);
    case '--mail-runtime':
        exit(checkMailRuntime() ? 0 : 1);
    case '--schema-only':
        exit(checkDatabaseSchema() ? 0 : 1);
    case '':
        break;
    default:
        fwrite(STDERR, "Неизвестный режим preflight.\n");
        exit(2);
}
$ok = checkMailRuntime() && $ok;
$ok = checkDatabaseSchema() && $ok;
$directory = Config::storage();
$private = is_dir($directory) && is_readable($directory) && is_writable($directory);
echo 'Private storage ' . ($private ? 'OK' : 'FAIL') . PHP_EOL;
$ok = drawStorage(false) && $private && $ok;
echo "SSO BLOCKED_EXTERNAL; production readiness not certified\n";
exit($ok ? 0 : 1);
