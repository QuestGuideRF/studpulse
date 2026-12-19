<!doctype html>
<html lang="ru" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="apple-mobile-web-app-title" content="StudPulse">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="theme-color" content="#181818">
  <meta name="description" content="StudPulse — учебное пространство студента: расписание, домашние задания и материалы.">
  <title>StudPulse</title>
  <link rel="icon" href="/icons/icon.svg?v=2" type="image/svg+xml">
  <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="stylesheet" href="/assets/css/app.css?v=126">
  <link rel="modulepreload" href="/assets/js/api.js?v=128">
  <link rel="modulepreload" href="/runtime-config.js">
  <link rel="modulepreload" href="/assets/js/offline.js?v=122">
  <?php if ($public) : ?>
  <link rel="modulepreload" href="/assets/js/pages-account.js?v=141">
  <?php elseif ($path === '/notifications') : ?>
  <link rel="modulepreload" href="/assets/js/pages-notifications.js?v=125">
  <?php elseif (in_array($path, ['/schedule', '/grades', '/bars', '/rating', '/attendance'], true)) : ?>
  <link rel="modulepreload" href="/assets/js/pages-study.js?v=153">
  <?php if (in_array($path, ['/grades', '/bars'], true)) : ?>
  <link rel="modulepreload" href="/assets/js/pages-bars.js?v=132">
  <?php elseif (in_array($path, ['/attendance', '/rating'], true)) : ?>
  <link rel="modulepreload" href="/assets/js/pages-statistics.js?v=130">
  <?php endif; ?>
  <?php endif; ?>
  <?php if (!$public || $path === '/offline') : ?>
  <link rel="stylesheet" id="study-styles" href="/assets/css/study.css?v=143">
  <?php endif; ?>
  <?php if ($path === '/mail') : ?>
  <link rel="stylesheet" id="mail-styles" href="/assets/css/mail.css?v=125">
  <?php endif; ?>
  <script type="module" src="/assets/js/app.js?v=179"></script>
</head>
<body>
  <a class="skip" href="#main">Перейти к содержимому</a>
  <div id="app"><div class="boot" role="status"><?php if (($path ?? '') !== '/login') :
        ?><img class="brand-mark" src="/icons/icon.svg?v=2" alt="" width="40" height="40"><?php
                                                endif; ?><p>Загрузка…</p><div class="skeleton"></div></div></div>
  <div id="toasts" aria-live="polite" aria-atomic="true"></div>
  <dialog id="modal" aria-labelledby="modal-title"></dialog>
  <noscript>Для интерактивных функций нужен JavaScript. <a href="https://bars.mpei.ru/BARS_Web" rel="noreferrer">Официальный БАРС МЭИ</a></noscript>
</body>
</html>
