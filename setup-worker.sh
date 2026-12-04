#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [[ ! -f .env ]]; then
    echo "Создайте и заполните .env по инструкции в README.md, затем повторите настройку." >&2
    exit 1
fi

for command in flock timeout; do
    if ! command -v -- "$command" >/dev/null 2>&1; then
        printf 'Не найдена команда %s. Проверьте PHP_CLI_PATH, util-linux (flock) и GNU coreutils (timeout) на хостинге.\n' "$command" >&2
        exit 1
    fi
done
echo "Проверяю PHP и расширения…"
source scripts/worker-php.sh
select_worker_php
printf 'Выбран PHP CLI: %s\n' "$(command -v -- "${worker_php[0]}")"
storage_path=$("${worker_php[@]}" bin/preflight.php --storage-path)
mkdir -p -- "$storage_path"/{files,logs,mail,notifications}
"${worker_php[@]}" bin/preflight.php --init-draw-storage
echo "Проверяю конфигурацию, MySQL и закрытое хранилище…"
mail_paths=$("${worker_php[@]}" bin/preflight.php --mail-install-paths)
mail_failed=0
if [[ -n "$mail_paths" ]]; then
    mapfile -t paths <<< "$mail_paths"
    source scripts/mpei-ca.sh
    if ! prepare_mail_ca "${paths[@]}"; then
        mail_failed=1
        echo 'Почта МЭИ: подготовка или сетевой тест завершились с ошибкой.' >&2
    fi
fi
"${worker_php[@]}" bin/preflight.php
if (( mail_failed )); then exit 1; fi
echo "Подготовка StudPulse завершена."
