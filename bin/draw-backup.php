<?php

declare(strict_types=1);

// Диагностика проверяет готовность встроенной проверки PDF в том же PHP, которым запущен планировщик.

if (PHP_SAPI !== 'cli') {
    exit(1);
}
require dirname(__DIR__) . '/app/bootstrap.php';
if (in_array('--check-pdf-runtime', $argv, true)) {
    $runtime = \StudPulse\Draw\BackupPdf::runtime();
    fwrite(STDOUT, json_encode($runtime, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . PHP_EOL);
    exit($runtime['ready'] ? 0 : 1);
}

try {
    exit(\StudPulse\Draw\CloudJobs::tick(microtime(true) + 175));
} catch (\StudPulse\Http\ApiError $error) {
    fwrite(STDERR, $error->errorCode . ' · ' . $error->getMessage() . PHP_EOL);
    exit(1);
}
