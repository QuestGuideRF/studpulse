<?php
declare(strict_types=1);

use StudPulse\Http\{ApiError, Router};
use StudPulse\Ntb\{Connection, Metrics};
use StudPulse\Security\{Auth, RateLimit};

/** @var \StudPulse\Http\Request $request */
header('Cache-Control: private, no-store');
$auth = new Auth($request);
$auth->browserOnly();
if (!in_array($request->method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Используйте GET или POST.');
}

$errorText = '';
$showPassword = false;
$replacing = ($_GET['action'] ?? '') === 'replace';
if ($request->method === 'POST') {
    $json = str_contains($request->header('Accept'), 'application/json');
    Auth::origin($request);
    $token = $request->body['csrf'] ?? null;
    if (!is_string($token) || !hash_equals($auth->csrf(), $token)) {
        throw new ApiError(403, 'CSRF', 'Откройте страницу подключения заново.');
    }

    $action = $request->body['action'] ?? (isset($request->body['disconnect']) ? 'disconnect' : 'connect');
    $replacing = $action === 'replace';
    $local = in_array($action, ['disconnect', 'forget'], true);
    try {
        if ($local) {
            RateLimit::check('ntb-control:' . $auth->user['id'], 12);
        } else {
            RateLimit::check('ntb-login-ip:' . ($_SERVER['REMOTE_ADDR'] ?? ''), 20, 600);
            RateLimit::check('ntb-login:' . $auth->user['id'], 5, 600);
        }
        $result = Connection::manage($auth, $request->body);
        Metrics::header();
        if ($json) {
            Router::respond($result, $request);
        }
        header('Location: /library?section=ntb&tab=mine' . ($local ? '&skip-ticket=1' : ''), true, 303);
        exit;
    } catch (ApiError $error) {
        Metrics::header();
        Router::logError([
            'at' => gmdate('c'), 'correlationId' => $request->correlationId,
            'category' => 'ntb_connection', 'code' => $error->errorCode, 'status' => $error->status,
        ] + array_intersect_key($error->logContext, ['reason' => true]));
        if ($json) {
            throw $error;
        }
        $errorText = $error->getMessage() . ' · Код: ' . $request->correlationId;
        $showPassword = in_array($error->errorCode, ['NTB_OPAC_CREDENTIALS', 'NTB_OPAC_PASSWORD'], true);
    }
}

$status = Connection::status($auth, Connection::find($auth));
$connected = $status['state'] === 'connected';
$hasSaved = $status['hasSavedTicket'];
$replacing = $replacing && $hasSaved && in_array($status['state'], ['login', 'connected'], true);
$canLogin = $status['canSave'] && !$status['needsDisconnect'] && ($status['state'] === 'login' || $replacing);
$useSaved = $hasSaved && !$replacing && $status['canResume'];
$needsPassword = $showPassword || ($useSaved && $status['requiresPassword']);
$preferences = json_decode($auth->settingsRow()['preferences'] ?? '{}', true, 32, JSON_THROW_ON_ERROR);
$theme = ($preferences['theme'] ?? '') === 'light' ? 'light' : 'dark';
$escape = static fn(string $value): string => htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$csrf = $escape($status['csrf']);
$revision = $escape($status['revision'] ?? '');
header('Content-Security-Policy: default-src \'none\'; script-src \'self\'; connect-src \'self\'; style-src \'self\'; img-src \'self\'; base-uri \'none\'; frame-ancestors \'none\'; form-action \'self\'');
?>
<!doctype html>
<html lang="ru" data-theme="<?= $theme ?>">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Читательский билет · StudPulse</title>
    <link rel="stylesheet" href="/assets/css/app.css?v=127">
    <link rel="stylesheet" href="/assets/ntb/ntb.css?v=4">
    <script type="module" src="/assets/ntb/connect.js?v=3"></script>
</head>
<body>
<main class="ntb-connect ntb">
    <a class="btn" href="/library?section=ntb&amp;tab=mine&amp;skip-ticket=1">Вернуться в «Мои книги»</a>
    <h1>Читательский билет</h1>
    <p id="ntb-connect-error" role="alert"<?= $errorText === '' ? ' hidden' : '' ?>><?= $escape($errorText) ?></p>
    <?php if ($hasSaved): ?>
        <p>Билет сохранён в аккаунте.</p>
    <?php endif; ?>
    <?php if ($canLogin && ($replacing || !$hasSaved || $useSaved)): ?>
        <form class="card ntb-stack" data-ntb-connect method="post" action="/ntb/connect" autocomplete="off">
            <input type="hidden" name="csrf" value="<?= $csrf ?>">
            <input type="hidden" name="revision" value="<?= $revision ?>">
            <input type="hidden" name="action" value="<?= $replacing ? 'replace' : ($useSaved ? 'resume' : 'connect') ?>">
            <?php if (!$useSaved): ?>
                <label class="field"><?= $replacing ? 'Новый номер читательского билета' : 'Номер читательского билета' ?>
                    <input name="ticket" inputmode="numeric" required maxlength="53" pattern="[0-9]{1,40}(/[0-9]{1,12})?">
                </label>
            <?php endif; ?>
            <label class="field"<?= $needsPassword ? '' : ' hidden' ?>>Пароль электронного каталога
                <input type="password" name="opacPassword" maxlength="256" autocomplete="off"<?= $needsPassword ? ' required' : ' disabled' ?>>
            </label>
            <?php if ($replacing): ?>
                <label><input type="checkbox" name="confirmReplace" value="1" required> Заменить билет и отключить прежние подключения на всех устройствах</label>
            <?php endif; ?>
            <?php if (!$hasSaved): ?>
                <label><input type="checkbox" name="remember" value="1"> Запомнить билет в аккаунте</label>
            <?php endif; ?>
            <?php if ($status['remindersAllowed']): ?>
                <label><input type="checkbox" name="reminders" value="1"> Напоминать о возврате книг</label>
            <?php endif; ?>
            <button type="submit" class="btn primary"><?= $replacing ? 'Проверить и заменить билет' : 'Подключить OPAC' ?></button>
        </form>
    <?php elseif (!$connected): ?>
        <p><?= match ($status['state']) {
            'disabled' => 'Связь с электронным каталогом временно отключена.',
            'bars_required' => 'Для входа в OPAC нужен подтверждённый профиль БАРС.',
            default => $status['needsDisconnect'] ? 'Отключите недоступный сеанс и подключите билет заново.' :
                ($hasSaved ? 'Сохранённый билет можно заменить или удалить.' : 'Подключение доступно после обновления базы библиотеки.'),
        } ?></p>
    <?php endif; ?>
    <?php if ($hasSaved && !$replacing && in_array($status['state'], ['login', 'connected'], true)): ?>
        <a class="btn" href="/ntb/connect?action=replace">Сменить номер билета</a>
    <?php endif; ?>
    <?php if ($connected || $hasSaved || $status['state'] === 'disabled' || $status['needsDisconnect']): ?>
        <form class="card ntb-stack" data-ntb-connect method="post" action="/ntb/connect">
            <input type="hidden" name="csrf" value="<?= $csrf ?>">
            <input type="hidden" name="revision" value="<?= $revision ?>">
            <p>Сеанс OPAC на этом устройстве будет закрыт. Сохранённый билет останется в аккаунте.</p>
            <button class="btn" type="submit" name="action" value="disconnect">Отключить это устройство</button>
        </form>
    <?php endif; ?>
    <?php if ($hasSaved): ?>
        <form class="card ntb-stack" data-ntb-connect method="post" action="/ntb/connect">
            <input type="hidden" name="csrf" value="<?= $csrf ?>">
            <input type="hidden" name="revision" value="<?= $revision ?>">
            <label><input type="checkbox" name="confirmForget" value="1" required> Удалить билет и отключить OPAC на всех устройствах</label>
            <button class="btn" type="submit" name="action" value="forget">Удалить сохранённый билет</button>
        </form>
    <?php endif; ?>
</main>
</body>
</html>
