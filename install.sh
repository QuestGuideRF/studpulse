#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
case "${1:-}" in
    ''|--cron) ;;
    *) echo 'Использование: bash install.sh [--cron]' >&2; exit 2 ;;
esac
command -v flock >/dev/null || { echo 'Нужен flock.' >&2; exit 1; }
if [[ ! -f .env ]]; then
    echo 'Создайте и заполните .env по инструкции в README.md.' >&2
    exit 1
fi
source scripts/worker-php.sh
select_worker_php
storage_path=$("${worker_php[@]}" bin/preflight.php --storage-path)
worker_path="$PWD/start-worker.sh"
cron_log="$storage_path/logs/worker-cron.log"
for path in "$worker_path" "$cron_log"; do
    if [[ $path == *$'\n'* || $path == *$'\r'* ]]; then
        echo 'Пути для cron должны быть однострочными.' >&2
        exit 1
    fi
done
mkdir -p -- "$storage_path/logs"
# Storage is provisioned in place by setup-worker.sh under this lock.
exec 8>"$storage_path/install.lock"
flock -n 8 || { echo 'Установка уже выполняется.' >&2; exit 1; }

bash setup-worker.sh
bash grant-worker-permissions.sh
bash start-worker.sh --status
if [[ "${1:-}" == --cron && -s "$storage_path/notifications/worker.pid" ]] &&
   ! flock -n "$storage_path/notifications/worker.lock" true; then
    echo "Остановите работающий цикл StudPulse командой bash stop-worker.sh перед настройкой cron." >&2
    exit 1
fi
cron_quote() {
    local value=${1//\'/\'\\\'\'}
    printf "'%s'" "${value//%/\\%}"
}
worker_arg=$(cron_quote "$worker_path")
cron_line="*/5 * * * * STORAGE_PATH=$(cron_quote "$storage_path") bash $worker_arg --once >> $(cron_quote "$cron_log") 2>&1"
if [[ "${1:-}" != --cron ]]; then
    printf 'Команда для периодического задания:\n%s\n' "$cron_line"
    exit 0
fi
if ! command -v crontab >/dev/null; then
    printf 'Добавьте задание в панели хостинга:\n%s\n' "$cron_line" >&2
    exit 1
fi
existing=$(mktemp)
errors=$(mktemp)
trap 'rm -f -- "$existing" "$errors"' EXIT
if ! LC_ALL=C crontab -l >"$existing" 2>"$errors" && ! grep -q '^no crontab for ' "$errors"; then
    printf 'SSH не позволяет прочитать задания. Проверьте панель хостинга и добавьте при необходимости:\n%s\n' "$cron_line" >&2
    exit 1
fi
if grep -Fxq -- "$cron_line" "$existing"; then
    echo 'Задание cron уже зарегистрировано.'
elif grep -Fq -- "$worker_arg" "$existing" || grep -Fq -- "$worker_path" "$existing" ||
     grep -Eq 'studpulse[^[:space:]]*(bin/cron\.php|start-worker\.sh)' "$existing"; then
    echo 'Найдено прежнее задание StudPulse. Проверьте его перед заменой.' >&2
    printf '%s\n' "$cron_line"
    exit 1
else
    printf '\n%s\n' "$cron_line" >> "$existing"
    if ! crontab "$existing" || ! crontab -l | grep -Fx -- "$cron_line" >/dev/null; then
        printf 'Регистрация через SSH не подтверждена. Проверьте панель хостинга:\n%s\n' "$cron_line" >&2
        exit 1
    fi
    printf 'Задание cron зарегистрировано. Первый проход подтвердите в %s.\n' "$cron_log"
fi
