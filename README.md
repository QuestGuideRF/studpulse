# StudPulse

StudPulse — студенческий кабинет для НИУ «МЭИ». В одном интерфейсе доступны расписание РУЗ, данные БАРС, университетская почта и учебные материалы.

Приложение работает как сайт и как устанавливаемая PWA. На устройстве можно вести рукописные тетради, читать сохранённое расписание и возвращаться к учебным данным без подключения.

[Открыть StudPulse](https://studpulse.ru)

## Скриншоты

| Раздел | Компьютер | Телефон |
| --- | --- | --- |
| Вход | <img src="image/login-desktop.webp" width="430" alt="Вход на компьютере"> | <img src="image/login-mobile.webp" width="150" alt="Вход на телефоне"> |
| Расписание | <img src="image/schedule-day-desktop.webp" width="430" alt="Расписание на компьютере"> | <img src="image/schedule-day-mobile.webp" width="150" alt="Расписание на телефоне"> |
| Оценки | <img src="image/grades-desktop.webp" width="430" alt="Список оценок на компьютере"> | <img src="image/grades-mobile.webp" width="150" alt="Список оценок на телефоне"> |
| Кабинет БАРС | <img src="image/bars-desktop.webp" width="430" alt="Кабинет БАРС на компьютере"> | <img src="image/bars-mobile.webp" width="150" alt="Кабинет БАРС на телефоне"> |
| Библиотека | <img src="image/library-desktop.webp" width="430" alt="Библиотека на компьютере"> | <img src="image/library-mobile.webp" width="150" alt="Библиотека на телефоне"> |
| Редактор тетради | <img src="image/draw-editor-desktop.webp" width="430" alt="Редактор Draw на компьютере"> | <img src="image/draw-editor-mobile.webp" width="150" alt="Редактор Draw на телефоне"> |

<details>
<summary>Библиотека тетрадей и карта кампуса</summary>

| Библиотека тетрадей | Карта МЭИ |
| --- | --- |
| <img src="image/draw-library-desktop.webp" width="430" alt="Библиотека StudPulse Draw"> | <img src="image/map-desktop.webp" width="430" alt="Карта корпусов МЭИ"> |

</details>

## Установка

### 1. Подготовить конфигурацию

```bash
cp .env.example .env
openssl rand -base64 32
openssl rand -base64 32
```

Заполните `.env` по [примеру конфигурации](.env.example). Для `SESSION_SECRET` и `TOKEN_ENCRYPTION_KEY` используйте два разных результата команды. Сохраните оба секрета для следующих обновлений.

| Параметры | Значение |
| --- | --- |
| `APP_ENV`, `APP_BASE_URL`, `FRONTEND_ORIGIN` | `production` и HTTPS-адрес сайта. Режимы `development` и `test` допускают только loopback. |
| `DATABASE_URL` | Строка `mysql://пользователь:пароль@хост:3306/база`. Специальные символы в логине и пароле кодируются как компоненты URL. |
| `STORAGE_PATH` | Закрытый каталог за пределами веб-корня. Относительный путь отсчитывается от корня проекта. |
| `BARS_PROVIDER_MODE` | `official` для подключения к БАРС или `unavailable` для изолированной разработки. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Параметры OAuth для Google Drive. Зарегистрируйте в Google URI `https://ваш-домен/auth/google/callback`. |
| `MPEI_MAIL_ENABLED`, `MPEI_MAIL_PYTHON`, `MPEI_MAIL_CA_FILE` | Включение почты, интерпретатор Python и проверенная цепочка сертификатов МЭИ в PEM. |
| `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY` | Ключи VAPID, если требуется Web Push. |

### 2. Загрузить проект на сервер

Укажите `public/` в качестве веб-корня. Для Apache в комплекте есть `public/.htaccess`. На Nginx направьте запросы к отсутствующим файлам в `public/index.php` и закройте доступ к скрытым файлам.

- PHP 8.2 или 8.3, 64-разрядный. Нужны PDO MySQL, OpenSSL, Mbstring, JSON, cURL, Fileinfo, Sodium, Zip и DOM. Состояние OPcache показывает `preflight`.
- MySQL 8.0.25 или новее в серии 8.0 с `utf8mb4`.
- Linux с Bash, `flock`, `timeout` и cron. Для почтового модуля нужен Python 3.6+ и доступный `proc_open`.

### 3. Подготовить базу

Создайте пустую базу и загрузите [актуальную схему](database/schema.sql).

```bash
mysql -u studpulse -p studpulse < database/schema.sql
```

При обновлении существующей установки проверьте отличия структуры через `preflight` и примените только необходимые изменения к сохранённой базе.

### 4. Настроить планировщик

```bash
bash install.sh --cron
bash start-worker.sh --status
```

Установщик проверяет PHP, MySQL и приватное хранилище, готовит почтовую цепочку при включённой почте и регистрирует проход раз в пять минут. Если хостинг управляет cron через панель, используйте строку установщика. Один проход можно запустить командой `bash start-worker.sh --once`.

Для проверки существующей установки используйте тот же PHP, что и планировщик.

```bash
source scripts/worker-php.sh
select_worker_php
"${worker_php[@]}" bin/preflight.php
```

При необходимости задайте `PHP_CLI_PATH` перед вызовом скрипта. Проверка выводит состояние схемы MySQL, расширений PHP и хранилища. Строка `SSO BLOCKED_EXTERNAL; production readiness not certified` указывает, что вход в реальный БАРС требует отдельной проверки.

## Для разработчиков

| Компонент | Технологии |
| --- | --- |
| Сервер | PHP, собственный маршрутизатор HTTP API, PDO и MySQL 8.0 |
| Интерфейс | JavaScript ES Modules, адаптивный CSS, Service Worker и IndexedDB |
| Почта | Python `imaplib` для IMAP, PHP cURL для SMTP |
| Учебные документы | PDF.js 6.5.438 для просмотра, pdf-lib для формирования PDF |
| Draw | Canvas, Web Worker, форматы ZIP и ZIP64, JSZip для чтения совместимых старых архивов, PHP ZipArchive |
| Карта | MapLibre GL JS, OpenFreeMap, локальный справочник кампуса |
| Интеграции | БАРС, РУЗ, Exchange, Google Drive API, OAuth 2.0, Web Push |

```mermaid
flowchart LR
  Browser[Сайт и PWA] <--> API[PHP API]
  Browser <--> Device[IndexedDB]
  API <--> DB[MySQL]
  API <--> Files[Приватные файлы]
  API --> School[БАРС и РУЗ]
  API --> Mail[Exchange]
  API --> Drive[Google Drive]
  Cron[cron] --> Jobs[Серверные классы фоновых задач]
  Jobs --> DB
  Jobs --> Files
  Jobs --> School
  Jobs --> Mail
  Jobs --> Drive
```

```text
studpulse/
├── api/         маршруты и OpenAPI
├── app/         PHP, интеграции и бизнес-логика
├── bin/         планировщик, проверка и обслуживание
├── config/      карта кампуса и конфигурация виджетов
├── database/    актуальная схема MySQL
├── image/       скриншоты
├── public/      веб-корень и клиентские модули
├── scripts/     выбор PHP и почтовые инструменты
└── .env.example
```

Зависимости PHP проверяет установщик. Лицензии поставляемых библиотек и шрифтов перечислены в [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

HTTP API доступен под `/api/v1`. Спецификация отдаётся на `/api/openapi.json`. `Router` проверяет сессию и полномочия, `Request` разбирает запрос. Изменения через браузер выполняются с CSRF-токеном и ключом идемпотентности. Повтор части Draw сверяется по смещению и контрольной сумме.

## Разделы StudPulse

### Вход · `/login`

`BarsAuthController` ведёт вход через официальный кабинет МЭИ, включая подтверждение кодом, когда его запрашивает БАРС. `BarsClient` получает профиль. Группа берётся из подтверждённых университетских данных, права старосты и заместителя проверяются по доступу к журналу. `Auth` создаёт серверную сессию, `Crypto` шифрует данные внешних подключений.

**API** · `POST /api/v1/auth/bars/login`, `POST /api/v1/auth/bars/code`, `GET /api/v1/session`.

### Расписание · `/schedule`

`MpeiSchedule` ищет группу через `/search` РУЗ, определяет числовой идентификатор и читает `/schedule/group/{id}` на `ts.mpei.ru`. Время занятий интерпретируется по Москве. Аудитории, преподаватели и типы занятий приводятся к структуре StudPulse. `ScheduleSubgroups` учитывает подгруппы, сервер кеширует результаты по неделям.

**API** · `GET /api/v1/schedule`, `GET /api/v1/schedule/subgroups`, `GET /api/v1/schedule/teacher`. Карточки предметов, преподавателей и аудиторий открываются со ссылок в расписании.

### Оценки · `/grades`

`BarsOfficialAdapter` получает студенческую ведомость через `BarsClient`. `BarsHtml` разбирает контрольные мероприятия, текущие, экзаменационные и итоговые оценки, пересдачи и максимальные баллы, когда они указаны. Пустая оценка сохраняется как отсутствие результата. Данные ведомости также используются для группового рейтинга.

**API** · `GET /api/v1/grades`.

### Кабинет БАРС · `/bars`

`BarsSections` собирает доступные студенту разделы навигации БАРС, а `BarsHtml` преобразует выбранную страницу в таблицы, списки и безопасные ссылки. В кабинете есть профиль, ведомости и сводка успеваемости, пропуски, учебные документы и другие доступные по профилю разделы. На телефоне сводка использует компактные столбцы и короткие названия предметов. Полные названия доступны в подсказках.

**API** · `GET /api/v1/bars/sections`, `GET /api/v1/bars/section?section=summary`.

### Рейтинг · `/rating`

`GroupRatingReport` использует официальную ведомость и состав группы. В расчёт могут входить строки студентов без аккаунта StudPulse. `GroupRatingGrades` рассчитывает средний балл, равные показатели получают одно место. `RatingHistory` сохраняет наблюдения учебного рейтинга БАРС и связывает изменения с фактами, которые поддаются проверке по истории. В подробностях точки графика видны изменение рейтинга и события по данным БАРС.

**API** · `GET /api/v1/rating`, `GET /api/v1/rating/group`, `GET /api/v1/rating/group/me`.

### Посещаемость и QR · `/attendance`, `/attendance/scan`

Пропуски и отметки поступают из БАРС. Студент видит свои записи и может передать в БАРС QR-подтверждение для занятия. Страница сканирования использует камеру. Возможность отметки и её результат определяет БАРС.

**API** · `GET /api/v1/attendance`, `POST /api/v1/attendance/qr`.

### Журнал старосты · `/headman`

`JournalScope` и `BarsJournalController` проверяют права на группу. `BarsJournal` и `BarsTrainingJournal` получают пары и состав группы, сопоставляют занятия с расписанием РУЗ и передают изменения посещаемости в БАРС. Староста видит результат сохранения и может сверить существующие занятия. В этом разделе доступны и объявления группы.

**API** · `GET /api/v1/headman/bars/day`, `GET /api/v1/headman/bars/form`, `POST /api/v1/headman/bars/save`, `GET /api/v1/headman/roster`.

### Почта МЭИ · `/mail`

`MpeiMailbox` передаёт запрос в `scripts/mpei-mail.py` и получает данные через IMAP с проверкой TLS на `mail.mpei.ru:993`. Отправка идёт через SMTP на порту 25 с обязательным STARTTLS. `MpeiMailConnections` связывает подключение с сессией, `MpeiMailCache` сохраняет зашифрованные заголовки и тела, `MpeiMailDrafts` ведёт черновики и их вложения.

Вход в БАРС подключает почту этой же учётной записи. В `bars_accounts` хранится хеш пароля. Пароль, полученный при входе, StudPulse хранит зашифрованным в `mpei_mail_connections` до окончания подключения.

Крестик рядом с письмом скрывает его в StudPulse. В разделе «Скрытые» можно прочитать письмо, скачать вложения и вернуть письмо в исходный список. Видимость хранится в MySQL в записи письма: `visible=1` показывает письмо, `visible=0` скрывает. Настройка относится к текущему почтовому ящику и сохраняется между устройствами. Письма и папки Exchange при этом не меняются.

**API** · `POST /api/v1/mail/sync`, `GET /api/v1/mail/message`, `GET /api/v1/mail/attachment`, `PATCH /api/v1/mail/message/visibility`.

### Библиотека · `/library`, `/materials/{id}`

Предметы объединяют материалы и их версии. Доступ определяется владельцем, группой, семестром и подгруппой. Файлы хранятся за веб-корнем, PDF и поддерживаемые документы открываются в просмотрщике.

`DriveSync` и `DriveSyncWorker` сверяют общую папку Google Drive с библиотекой. Конфликты показываются в журнале синхронизации, локальная копия сохраняется до подтверждения операции или выбора пользователя. Плановая синхронизация запускается в **22:00 МСК**. В настройках доступен ручной запуск.

**API** · `GET /api/v1/library`, `GET /api/v1/materials/{id}`, `GET /api/v1/files/{id}/preview`, `POST /api/v1/integrations/google/sync`.

### Домашние задания · `/homework`

`HomeworkController` ведёт задания по предметам, сроки, выполнение, учебные примеры и материалы. В карточке видны вложения и версии задания. Открытые задания можно посмотреть в офлайн-режиме после синхронизации.

**API** · `GET /api/v1/homework`, `POST /api/v1/homework`, `POST /api/v1/homework/{id}/complete`.

### StudPulse Draw · `/notes`

Draw хранит тетради в IndexedDB и поддерживает редактирование офлайн. Если браузер не может надёжно сохранить Blob в IndexedDB, Draw хранит его двоичные части под тем же ключом содержимого. Повреждённое или отсутствующее вложение можно восстановить из подтверждённого архива StudPulse с сохранением локальных записей. PDF-фоны читаются по диапазонам. Для небольших PDF предусмотрено повторное чтение целиком при ошибке диапазонов.

В закрытом каталоге `STORAGE_PATH/draw/<владелец>/` хранится актуальный `.draw`. В MySQL остаются владелец, метаданные версии, размер, SHA‑256 и ссылка на архив. При сохранении новой версии ссылка меняется транзакционно. Архив включает историю, исходные PDF, изображения, шрифты и оформление.

При синхронизации браузер сверяет версии устройства и StudPulse, затем проверяет текущий архив в Google Drive. Если одна версия продолжает другую, используется продолжение. Независимые изменения объединяются, когда они совместимы. При конфликте создаётся отдельная редактируемая тетрадь. При одинаковой версии архив повторно не передаётся. Передача большой изменённой тетради идёт по 512 КиБ с возобновлением. После подтверждения временные части удаляются.

При подключённом Google Drive браузер формирует резервный PDF из подтверждённой версии `.draw` на StudPulse. Ближайший проход PHP-планировщика отправляет `.draw` и `.pdf` и удаляет временный PDF после подтверждения Google Drive. Готовая пара отправляется и после закрытия Draw. Однократный проход можно выполнить командой `bash start-worker.sh --once`. Сохранение `.draw` на StudPulse выполняется независимо от резервного копирования.

| Операция | API |
| --- | --- |
| Сверить версии StudPulse | `GET /api/v1/draw/books` |
| Передать полный архив частями | `POST /api/v1/draw/books/{id}/upload`, `PUT /api/v1/draw/uploads/{id}` |
| Подтвердить либо скачать полную версию | `POST /api/v1/draw/books/{id}`, `GET /api/v1/draw/books/{id}` |
| Сохранить PDF текущей версии | `POST /api/v1/draw/books/{id}/pdf` |
| Восстановить подтверждённо отсутствующий архив | `POST /api/v1/draw/books/{id}/repair` |
| Сверить Google Drive и передать версии воркеру | `GET /api/v1/draw/drive/index`, `POST /api/v1/draw/drive/backup`, `GET /api/v1/draw/drive/backup` |

Окно синхронизации отдельно показывает устройство, StudPulse и Google Drive. Подтверждённую копию можно убрать с устройства и скачать заново. Карточки идут по дате создания. Тетради показаны плитками с фильтром по предмету.

### Виджеты Scriptable · `/settings`

Конструктор предлагает восемь типов виджетов. Тип, размер, видимые сведения и цвета задаются в настройках, результат сразу виден в предпросмотре. У блоков комбинированного виджета собственные параметры. Первый виджет создаёт общий ключ аккаунта. Сгенерированный скрипт обращается к API с этим ключом.

**API** · `POST /api/v1/widgets`, `POST /api/v1/widgets/preview`, `GET /api/v1/widgets/data/{id}`.

### Карта · `/map`

MapLibre GL JS загружается при открытии карты. Слои OpenFreeMap дают базовую карту, а список корпусов, кафедр и других объектов берётся из `config/campus.php` и API кампуса. Объекты можно искать и фильтровать по категориям.

**API** · `GET /api/v1/campus/buildings`.

### Уведомления, календарь и офлайн

| Страница | Что доступно |
| --- | --- |
| `/notifications` | Изменения оценок, пропуски, новые письма, напоминания, обновления расписания и материалов. Подписки Web Push настраиваются отдельно для устройства. |
| `/schedule` | Экспорт `.ics` и подписка на календарь с собственным отзываемым адресом. |
| `/offline` | Сохранённое расписание и кешированные учебные данные. После восстановления сети приложение сверяет сессию и обновляет данные. |
| `/settings` | Тема и оформление, профиль, сессии с названиями браузеров и платформ, ключи, настройки уведомлений, интеграции Google и управление данными. |
| `/legal/privacy`, `/legal/terms` | Политика конфиденциальности и условия использования. |

**API** · `GET /api/v1/notifications`, `POST /api/v1/push/subscriptions`, `GET /api/v1/calendar.ics`, `POST /api/v1/calendar/subscriptions`.

## Примеры

### Расписание из РУЗ

Первый запрос ищет группу. Клиент использует `id` точного совпадения для запроса `/schedule/group/{id}?start=2026.09.07&finish=2026.09.13&lng=1`.

```bash
curl --get 'https://ts.mpei.ru/api/search' \
  --data-urlencode 'term=А-01-26' \
  --data 'type=group'
```

```php
use StudPulse\Integrations\MpeiSchedule;

require 'app/bootstrap.php';
$schedule = MpeiSchedule::forGroup('А-01-26', '2026-09-06T21:00:00+00:00', '2026-09-13T21:00:00+00:00');
foreach ($schedule->items as $lesson) {
    echo $lesson['start_at'], PHP_EOL;
}
```

### Оценки из браузерной сессии

```js
const response = await fetch('/api/v1/grades', {credentials: 'same-origin'});
const {data, error} = await response.json();
if (!response.ok) throw new Error(error.message);
console.log(data.items.length, data.details?.semester);
```

Сокращённый пример конверта API при пустой ведомости.

```json
{
  "data": {
    "items": [],
    "source": "БАРС МЭИ",
    "observedAt": "2026-12-03T09:00:00+00:00",
    "details": {"subjects": [], "semester": null}
  },
  "error": null,
  "meta": {"correlationId": "demo", "serverTime": "2026-12-03T09:00:00+00:00"}
}
```

### Сохранение изменений в Draw

Редактор передаёт набор изменений в `Store.apply`. Метод проверяет ревизию и одной транзакцией сохраняет данные, историю и запись в очередь.

```js
const book = await store.get('notebooks', id);
await store.apply(id, book.revision, 'Переименование', [{
  store: 'book', id: 'title', before: book.title, after: 'Лекции по математике',
}]);
```

### Почтовый адаптер из PHP

После проверки доступа контроллер получает учётные данные из текущего подключения, затем передаёт их Python-процессу через стандартный ввод.

```php
[$login, $password] = \StudPulse\Integrations\MpeiMailConnections::credentials($connection);
$batch = \StudPulse\Integrations\MpeiMailbox::read('sync', $login, $password, ['folder' => 'inbox']);
```

### Данные одного виджета в Scriptable

```js
const id = '11111111-2222-4333-8444-555555555555';
const request = new Request('https://studpulse.ru/api/v1/widgets/data/' + id);
request.headers = {
  Authorization: 'Bearer sp_ВАШ_КЛЮЧ',
  'X-Widget-Renderer': '2',
};
const {data, error} = await request.loadJSON();
if (error) throw new Error(error.message);
console.log(data.timezone);
```

## Фоновые процессы и хранение

Планировщик проверяет дедлайны и изменения данных БАРС, обновляет почтовый кеш, отправляет Web Push и продолжает задания библиотеки и Draw. При изменении настроек планировщик библиотеки сохраняет зашифрованную копию настроек в `appDataFolder` Google Drive. Блокировки MySQL и файловый замок координируют проходы. Обслуживание удаляет просроченные записи и временные файлы.

MySQL хранит учётные данные приложения, права и ссылки на файлы. Содержимое материалов, архивы Draw, кеш и журналы лежат в закрытом `STORAGE_PATH`. Секреты остаются в `.env`. Ответы с приватными данными проверяют полномочия и используют закрытые политики кеширования.

---

Автор: legenda

Telegram: [@LEGENDA_SD](https://t.me/LEGENDA_SD)
