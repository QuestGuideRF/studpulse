<?php
declare(strict_types=1);
use StudPulse\Domain\ControlAssessments;
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit(1);
}
$apply = false;
$group = null;
foreach (array_slice($argv, 1) as $argument) {
    if ($argument === '--apply') {
        $apply = true;
    } elseif (preg_match('/^--group=([\p{L}\d-]{1,40})$/uD', $argument, $match)) {
        $group = $match[1];
    } else {
        fwrite(STDERR, "Использование: php bin/recover-km.php [--group=ЭЛ-03-26] [--apply]\n");
        exit(2);
    }
}
try {
    require_once dirname(__DIR__) . '/app/bootstrap.php';
    $result = ControlAssessments::recover($group, $apply);
    printf(
        "%s. Групп: %d. Дисциплин по группам: %d. %s КМ: %d.\n",
        $apply ? 'Восстановление' : 'Проверка без записи',
        $result['groups'],
        $result['subjects'],
        $apply ? 'Добавлено' : 'Можно добавить',
        $result['missing']
    );
} catch (Throwable $error) {
    fwrite(STDERR, 'Восстановление КМ прервано (' . get_class($error) . ").\n");
    exit(1);
}
