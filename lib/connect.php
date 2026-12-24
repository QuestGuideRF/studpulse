<?php
declare(strict_types=1);

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Ntb\{Connection,Transport};
use StudPulse\Security\RateLimit;

$auth = new StudPulse\Security\Auth($request);
$auth->browserOnly();
if (!Connection::allowed() || !in_array($request->method, ['GET','POST'], true)) {
    throw new ApiError(403, 'NTB_DISABLED', 'Войдите на официальном сайте МЭИ.');
}
$err = '';
if ($request->method === 'POST') {
    StudPulse\Security\Auth::origin($request);
    $token = $request->body['csrf'] ?? null;
    if (!is_string($token) || !hash_equals($auth->csrf(), $token)) {
        throw new ApiError(403, 'CSRF', 'Откройте страницу подключения заново.');
    }
    RateLimit::check('ntb-login-ip:' . ($_SERVER['REMOTE_ADDR'] ?? ''), 20, 600);
    RateLimit::check('ntb-login:' . $auth->user['id'], 5, 600);
    $lock = 'studpulse:ntb:' . $auth->session['id'];
    if (!(int)DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired']) {
        throw new ApiError(409, 'NTB_CONNECTING', 'Подключение уже обрабатывается.');
    }
    $disconnect = isset($request->body['disconnect']);
    try {
        if ($disconnect) {
            Connection::disconnect($auth);
        } elseif (!Connection::find($auth)) {
            Connection::connect($auth, $request->body);
        }
    } catch (ApiError $e) {
        $err = $e->errorCode === 'NTB_LOGIN' ? 'Не удалось подтвердить вход. Проверьте номер и имя на сайте OPAC.' : $e->getMessage();
    } finally {
        DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
    }
    if ($err === '') {
        header('Location: /library?tab=mine' . ($disconnect ? '&skip-ticket=1' : ''), true, 303);
        exit;
    }
}
$profile = $auth->publicUser();
$preferences = json_decode($auth->settingsRow()['preferences'] ?? '{}', true, 32, JSON_THROW_ON_ERROR);
$theme = ($preferences['theme'] ?? '') === 'light' ? 'light' : 'dark';
$parts = preg_split('/\s+/u', trim($profile['displayName'] ?? ''));
$name = !empty($profile['barsConnected']) ? ($parts[1] ?? $parts[0] ?? '') : '';
$escape = static fn($v)=>htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
header('Content-Security-Policy: default-src \'none\'; style-src \'self\'; img-src \'self\'; base-uri \'none\'; frame-ancestors \'none\'; form-action \'self\'');
?>
<!doctype html>
<html lang="ru" data-theme="<?= $theme ?>"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Подключение НТБ МЭИ · StudPulse</title>
<link rel="stylesheet" href="/assets/css/app.css?v=127">
<link rel="stylesheet" href="/assets/ntb/ntb.css?v=2">
</head><body>
<main class="ntb-connect ntb">
<a class="btn" href="/library?tab=mine&amp;skip-ticket=1">Вернуться в «Мои книги»</a>
<h1>НТБ МЭИ</h1>
<form class="card ntb-stack" method="post" action="/ntb/connect" autocomplete="off">
    <h2>Электронный каталог</h2>
    <input type="hidden" name="csrf" value="<?= $escape($auth->csrf()) ?>">
    <?php if ($err): ?><p role="alert"><?= $escape($err) ?></p><?php endif ?>
    <?php if (Connection::find($auth)): ?>
        <p>Отключение удалит подключение OPAC в этой сессии StudPulse. Для выхода на других устройствах используйте сайт библиотеки.</p>
        <button class="btn" name="disconnect" value="1">Отключить OPAC</button>
    <?php else: ?>
        <label class="field">Номер читательского билета<input name="ticket" required maxlength="53" pattern="[0-9]{1,40}(/[0-9]{1,12})?" autofocus></label>
        <p>Учитываются все цифры до косой черты, в том числе нули в начале.</p>
        <label class="field">Имя<input name="name" maxlength="80" value="<?= $escape($name) ?>"></label>
        <label class="field">Индивидуальный пароль, если меняли<input type="password" maxlength="80" name="password" autocomplete="current-password"></label>
        <p>StudPulse передаст номер и пароль или имя в OPAC для проверки. Пароль не сохраняется. Подключение действует только в этой сессии StudPulse, до 14 дней.</p>
        <?php if (Config::bool('NTB_LOANS_VERIFIED')): ?>
        <label><input type="checkbox" name="reminders" value="1"> Проверять выдачи в фоне и напоминать за неделю до возврата</label>
        <?php endif ?>
        <div class="ntb-line">
            <button class="btn primary">Подключить билет</button>
            <a class="btn" href="/library?tab=mine&amp;skip-ticket=1">Продолжить без билета</a>
        </div>
    <?php endif ?>
    <a class="btn" href="<?= Transport::OPAC ?>/users/login" target="_blank" rel="noreferrer">Вход на сайте OPAC</a>
</form>
</main></body></html>
