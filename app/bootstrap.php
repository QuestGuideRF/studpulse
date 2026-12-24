<?php
declare(strict_types=1);
// Регистрирует автозагрузку StudPulse и задаёт общие параметры выполнения PHP.
define('ROOT', dirname(__DIR__));
spl_autoload_register(
    static function (string $class): void {
        $prefix = 'StudPulse\\';
        $libraryPrefix = 'StudPulse\\Ntb\\';
        if (str_starts_with($class, $libraryPrefix)) {
            $path = ROOT . '/lib/' . substr($class, strlen($libraryPrefix)) . '.php';
            if (is_file($path)) {
                require $path;
            }
            return;
        }
        if (str_starts_with($class, $prefix)) {
            $path = ROOT . '/app/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
            if (is_file($path)) {
                require $path;
            }
        }
    }
);
date_default_timezone_set('UTC');
StudPulse\Config::load(ROOT . '/.env');
