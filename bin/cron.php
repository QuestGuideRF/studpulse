<?php
declare(strict_types=1);
// Один проход фоновых задач. Блокировка MySQL защищает от пересечения запусков, а этап помогает найти источник сбоя.
use StudPulse\Bars\AcademicWatch;
use StudPulse\Database\DB;
use StudPulse\Domain\{MarketOrders, Notices};
use StudPulse\Integrations\MpeiMailConnections;
use StudPulse\Integrations\{MpeiMailCache, MpeiMailbox};
use StudPulse\Integrations\DriveSync;
use StudPulse\Integrations\DriveSyncWorker;
use StudPulse\Http\ApiError;
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit(1);
}
$timestamp = static fn(): string => (new DateTimeImmutable('now', new DateTimeZone('Europe/Moscow')))->format('d.m.Y H:i:s');
$started = $_SERVER['REQUEST_TIME_FLOAT'] ?? microtime(true);
$timings = [];
$measure = static function (string $name, callable $job) use (&$timings): mixed {
    $start = hrtime(true);
    try {
        return $job();
    } finally {
        $timings[] = $name . '=' . (int) round((hrtime(true) - $start) / 1e6);
    }
};
$stage = 'подключение к MySQL';
$locked = false;
$exit = 0;
try {
    require_once dirname(__DIR__) . '/app/bootstrap.php';
    $acquired = DB::one("SELECT GET_LOCK('studpulse:notifications',0) AS acquired")['acquired'] ?? null;
    if ($acquired === null) {
        throw new RuntimeException('Notifications lock unavailable');
    }
    $locked = (bool) $acquired;
    if (!$locked) {
        $exit = 76;
        printf("[%s] Проверка уже выполняется другим экземпляром.\n", $timestamp());
    } else {
        // Переходы заказов проверяем до внешних запросов с переменной длительностью.
        try {
            $measure('market', MarketOrders::tick(...));
        } catch (Throwable $error) {
            fprintf(STDERR, "[%s] СтудМаркет · %s\n", $timestamp(), get_class($error));
            $exit = 1;
        }
        $stage = 'проверка БАРС';
        printf("[%s] Проверяю обновления БАРС…\n", $timestamp());
        $academic = 0;
        try {
            $report = $measure('bars', (new AcademicWatch())->poll(...));
            $academic = $report['checked'];
            printf(
                "[%s] БАРС · успешно %d из %d · в очереди %d · старейшая ждёт %d мин\n",
                $timestamp(),
                $academic,
                $report['attempted'],
                $report['remaining'],
                $report['oldestMinutes']
            );
        } catch (Throwable $error) {
            fwrite(STDERR, "[{$timestamp()}] Ошибка проверки БАРС (" . get_class($error) . ")\n");
            $exit = 1;
        }
        $stage = 'проверка напоминаний';
        try {
            printf("[%s] Новых напоминаний: %d\n", $timestamp(), $measure('reminders', Notices::dueReminders(...)));
        } catch (Throwable $error) {
            fprintf(STDERR,"[%s] %s · %s\n",$timestamp(),$stage,get_class($error));
            $exit=1;
        }
        if (\StudPulse\Config::bool('MPEI_MAIL_ENABLED')) {
            try {
                printf(
                    "[%s] Почта МЭИ · новых уведомлений: %d\n",
                    $timestamp(),
                    $measure('mailNotices', static fn() => MpeiMailConnections::poll($started + 32))
                );
            } catch (Throwable $error) {
                fwrite(
                    STDERR,
                    "[{$timestamp()}] Ошибка проверки почты МЭИ (" . get_class($error) . ")\n"
                );
                $exit = 1;
            }
        }
        $ntbVerifiedSince = null;
        if (\StudPulse\Config::bool('NTB_OPAC_APPROVED')) {
            try {
                $ntbVerifiedSince = $measure('ntb', static fn() => \StudPulse\Ntb\Reminders::poll($started + 38));
            } catch (Throwable $error) {
                fprintf(STDERR, "НТБ МЭИ · %s\n", get_class($error));
                $exit = 1;
            }
        }
        $stage = 'отправка Web Push';
        printf("[%s] Отправляю Web Push…\n", $timestamp());
        // Оставляем время для дополнительных задач. После медленного ответа
        // внешней системы даём Push короткое окно даже при опоздании.
        $push = $measure('push', static fn() => Notices::deliverPending($started + 44, $ntbVerifiedSince));
        printf(
            "[%s] Успешных проверок БАРС: %d · Push принят сервисом: %d (почта: %d) · Подписок к отправке: %d (почта: %d) · Истекло: %d · Ошибок доставки: %d\n",
            $timestamp(),
            (int) $academic,
            $push['sent'],
            $push['mailSent'],
            $push['candidates'],
            $push['mailCandidates'],
            $push['expired'],
            $push['failed']
        );
        foreach ($push['errors'] as $code => $count) {
            fprintf(STDERR, "[%s] Web Push · %s · подписок: %d\n", $timestamp(), $code, $count);
        }
        $exit = max($exit, (int) ($push['failed'] > 0));
    }
} catch (ApiError $error) {
    fwrite(STDERR, "[{$timestamp()}] {$error->getMessage()} PHP: " . PHP_BINARY . "\n");
    $exit = 1;
} catch (Throwable $error) {
    fwrite(STDERR, "[{$timestamp()}] Сбой на этапе «{$stage}» (" . get_class($error) . ")\n");
    $exit = 1;
}
if ($locked) try {
    $tasks = [
        'library' => static function () use (&$exit, $argv, $timestamp): void {
            DriveSyncWorker::requireRuntime();
            $run = DriveSync::tick();
            if (!$run) {
                return;
            }
            printf(
                "[%s] Библиотека · %s · %s · %s%s · восстановлено: %d · ошибок восстановления: %d\n",
                $timestamp(),
                $run['id'],
                $run['stage'],
                $run['status'],
                $run['error_code'] ? ' · ' . $run['error_code'] : '',
                $run['progress']['repaired'] ?? 0,
                $run['progress']['repair_failed'] ?? 0
            );
            if (!empty($run['error']['message'])) {
                fwrite(STDERR, $run['error']['message'] . "\n");
            }
            if (
                in_array($run['status'], ['failed', 'retry'], true)
                || $run['status'] === 'paused' && !empty($run['error_code'])
            ) {
                $exit = 1;
            }
            if (
                $exit === 0
                && ($argv[1] ?? '') === '--worker'
                && $run['status'] === 'paused'
                && !$run['error_code']
            ) {
                $exit = 75;
            }
        },
        'groupRating' => static fn() => \StudPulse\Domain\GroupRatingReport::poll($started + 48),
    ];
    if (MpeiMailbox::available()) {
        $tasks['mail'] = static fn() => MpeiMailCache::worker();
    }
    $slot = (int) floor(time() / 60) % count($tasks);
    $tasks = array_slice($tasks, $slot, null, true) + array_slice($tasks, 0, $slot, true);
    foreach ($tasks as $name => $run) {
        if (microtime(true) >= $started + 48) {
            break;
        }
        try {
            $measure($name, $run);
        } catch (ApiError $error) {
            if ($error->errorCode !== 'MPEI_MAIL_BUSY') {
                fprintf(STDERR, "[%s] %s · %s\n", $timestamp(), $name, $error->errorCode);
            }
            if (!in_array($error->errorCode, ['MPEI_MAIL_BUSY', 'DRIVE_BUSY'], true)) {
                $exit = 1;
            }
        } catch (Throwable $error) {
            fprintf(STDERR, "[%s] %s · %s\n", $timestamp(), $name, get_class($error));
            $exit = 1;
        }
    }
} finally {
    DB::run("SELECT RELEASE_LOCK('studpulse:notifications')");
    printf("[%s] Время задач, мс · %s\n", $timestamp(), implode(' · ', $timings));
}
exit($exit);
