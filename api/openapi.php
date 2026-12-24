<?php
declare(strict_types=1);
// Спецификация берёт список операций из таблицы маршрутов и дополняет его схемами запросов, ответов и прав.
$paths = [];
$errors = [
    '400' => 'Некорректный запрос',
    '401' => 'Необходим вход',
    '403' => 'Нет полномочий / группа не проверена / CSRF',
    '404' => 'Объект недоступен',
    '409' => 'Конфликт версии или идемпотентности',
    '422' => 'Ошибка валидации',
    '429' => 'Rate limit',
    '502' => 'Ответ внешнего сервиса не подтверждён',
    '503' => 'Внешний API или зависимость недоступны',
];
$errors['410'] = 'Виджет удалён или недоступен';
$journalDate = ['type' => 'string', 'format' => 'date'];
$barsLessonId = ['type' => 'string', 'pattern' => '^[1-9]\d{0,12}$'];
$ruzLessonId = ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'];
$journalQueries = [
    '/headman/classes' => ['drafts' => ['type' => 'string', 'enum' => ['1']]],
    '/headman/bars/day' => ['date' => $journalDate],
    '/headman/bars/form' => [
        'date' => $journalDate,
        'lessonId' => $barsLessonId,
        'view' => ['type' => 'string', 'enum' => ['1']],
        'openKey' => ['type' => 'string'],
        'scheduledId' => $ruzLessonId,
        'sheet' => $barsLessonId,
        'type' => $barsLessonId,
    ],
    '/headman/bars/attendance' => ['date' => $journalDate, 'lessonId' => $barsLessonId],
    '/headman/bars/teachers' => ['q' => ['type' => 'string', 'minLength' => 2], 'date' => $journalDate],
    '/headman/bars/check' => ['from' => $journalDate, 'to' => $journalDate],
    '/headman/bars/sync-subjects' => ['from' => $journalDate, 'to' => $journalDate],
];
$journalOperations = [
    '/headman/classes' => 'Подтверждённая группа и период журнала БАРС. Параметр drafts=1 возвращает до 1000 сохранённых локальных черновиков с актуальными отметками.',
    '/headman/bars/day' => 'Занятия БАРС за московский день. id, slot, teacher, attendanceCount, absences и agreement относятся к журналу. agreement принимает agreed, pending или null. Редактируемая пара содержит краткосрочный openKey. В schedule возвращается план РУЗ или null. Только однозначно связанная запись содержит scheduledId и room из РУЗ. При известном плановом преподавателе доступны scheduledTeacher и teacherMismatch. missingIds содержит идентификаторы недостающих занятий по правилам проверки периода.',
    '/headman/bars/form' => 'Форма редактирования записанной пары (lessonId) или создания пары из РУЗ (scheduledId). Совместимый режим view=1 возвращает отметки из списка занятий БАРС.',
    '/headman/bars/attendance' => 'Пропуски по занятиям за день. absences.complete показывает, совпадает ли список с указанным БАРС числом отсутствующих.',
    '/headman/bars/teachers' => 'Поиск преподавателя по фамилии или ФИО в БАРС.',
    '/headman/bars/check' => 'Сверка расписания с журналом по датам включительно. По умолчанию с 1 сентября по сегодня. Возвращает недостающие пары и расхождения преподавателей в teacherMismatches.',
    '/headman/bars/correct-teacher' => 'Повторно сверяет одну пару с РУЗ и сохраняет однозначно найденного преподавателя в БАРС.',
    '/headman/bars/sync-subjects' => 'Названия предметов из расписания группы за указанный период. Возвращает items со списком строк для выбора перед синхронизацией.',
    '/headman/bars/save' => 'Создание пары или изменение отметок. Сначала получите форму и её version. Для изменения передайте lessonId и полный список идентификаторов отсутствующих. Пустой список означает, что все присутствуют.',
    '/headman/bars/sync' => 'Добавление одной недостающей пары из РУЗ. Передайте date и scheduledId из результата проверки. Возможные статусы результата review, created, exists, skipped и manual.',
    '/headman/bars/delete' => 'Удаление указанной пары и её отметок из БАРС. Требуется разрешение на удаление в журнале БАРС.',
];
foreach (
    require __DIR__ . '/routes.php' as [
        $method,
        $route,
        $scope,
        ,
        $action,
    ]
) {
    $params = [];
    foreach (['id', 'example'] as $p) {
        if (str_contains($route, '{' . $p . '}')) {
            $params[] = [
                'name' => $p,
                'in' => 'path',
                'required' => true,
                'schema' => ['type' => 'string', 'format' => 'uuid'],
            ];
        }
    }
    if ($method === 'GET' && in_array($route, ['/homework', '/library', '/notifications'], true)) {
        $params[] = ['name' => 'cursor', 'in' => 'query', 'schema' => ['type' => 'string']];
        $params[] = [
            'name' => 'limit',
            'in' => 'query',
            'schema' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 50],
        ];
    }
    if ($method === 'GET' && in_array($route, ['/schedule', '/schedule/teacher', '/calendar.ics'], true)) {
        foreach (['from', 'to'] as $name) {
            $params[] = [
                'name' => $name,
                'in' => 'query',
                'description' => 'Дата по московскому времени. Допускается до 92 календарных дней, включая обе границы.',
                'schema' => ['type' => 'string', 'format' => 'date'],
            ];
        }
    }
    $filters = match ($route) {
        '/schedule' => ['journal' => ['enum' => ['1'], 'description' => 'План группы для журнала. Нужны headman:write и доступ к журналу.']],
        '/schedule/teacher' => ['name' => ['type' => 'string', 'maxLength' => 120]],
        '/schedule/lecture-number' => ['lesson' => ['type' => 'string', 'maxLength' => 3000]],
        '/calendar.ics' => ['homework' => ['enum' => ['1']]],
        '/notifications' => ['type' => ['type' => 'string', 'maxLength' => 40], 'unread' => ['enum' => ['1']]],
        '/integrations/google/sync/folders' => [
            'parent' => ['type' => 'string', 'pattern' => '^[A-Za-z0-9_-]{1,160}$', 'default' => 'root'],
            'pageToken' => ['type' => 'string', 'maxLength' => 2000],
        ],
        '/files/{id}' => [
            'preview' => ['enum' => ['1'], 'description' => 'Предпросмотр поддерживаемого файла в браузере'],
            'share' => ['enum' => ['1'], 'description' => 'Передать определённый сервером тип содержимого при скачивании'],
        ],
        '/market/settings' => ['details' => ['enum' => ['1']]],
        '/library' => [
            'unfiled' => ['enum' => ['1'], 'description' => 'Только материалы без предмета'],
            'teacher' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
            'common' => ['enum' => ['1'], 'description' => 'Общие материалы, если teacher не указан'],
            'directory' => [
                'type' => 'string',
                'maxLength' => 160,
                'description' => 'Drive ID папки внутри общей библиотеки подтверждённой группы',
            ],
            'subject' => ['type' => 'string', 'format' => 'uuid'],
            'course' => ['type' => 'string'],
            'category' => ['enum' => ['examples', 'materials', 'lectures']],
            'visibility' => ['enum' => ['private', 'group']],
            'q' => ['type' => 'string'],
        ],
        '/library/subjects' => [
            'tree' => [
                'type' => 'string',
                'enum' => ['1'],
                'description' => 'Только сведения о подключённом дереве, если оно доступно',
            ],
        ],
        '/library/lesson' => [
            'ref' => [
                'type' => 'string',
                'maxLength' => 3000,
                'description' => 'libraryRef из /schedule или UUID локального занятия',
            ],
        ],
        '/homework' => [
            'subject' => ['type' => 'string', 'format' => 'uuid'],
            'lessonId' => ['type' => 'string', 'pattern' => '^[0-9a-f]{64}$'],
            'meetingId' => ['type' => 'string', 'format' => 'uuid'],
            'status' => ['enum' => ['open', 'completed']],
        ],
        '/bars/section' => ['section' => ['type' => 'string']],
        default => $journalQueries[$route] ?? [],
    };
    if ($method === 'GET') {
        foreach ($filters as $name => $schema) {
            $required = in_array($route, [
                '/bars/section', '/library/lesson', '/headman/bars/sync-subjects',
                '/schedule/teacher', '/schedule/lecture-number',
            ], true) || (isset($journalQueries[$route]) && ($name === 'q' || $name === 'date' && $action !== 'teachers'));
            $params[] = ['name' => $name, 'in' => 'query', 'required' => $required, 'schema' => $schema];
        }
    }
    $op = [
        'operationId' => $action . preg_replace('/[^a-zA-Z]/', '', $route) . $method,
        'summary' => $method . ' ' . $route,
        'description' => 'Minimal scope: ' . $scope . '. Ownership and active group/term membership are checked independently of scopes.',
        'security' => [['cookieAuth' => []], ['bearerAuth' => []]],
        'parameters' => $params,
        'responses' => [
            '200' => [
                'description' => 'Успех',
                'content' => ['application/json' => ['schema' => ['$ref' => '#/components/schemas/Envelope']]],
            ],
        ],
    ];
    if ($route === '/rating') {
        $op['description'] = 'GET /rating возвращает личные показатели БАРС. details.history содержит сохранённые дневные точки; у показателя study каждая точка включает explanation с предыдущим и новым значением, изменением, подтверждёнными событиями, предметами, контрольными мероприятиями, уверенностью и кратким описанием. Точный вклад не указывается без официальных данных расчёта. История загружается из StudPulse и не вызывает запрос к БАРС при открытии точки.';
    }
    if ($route === '/schedule') {
        $op['description'] = 'План РУЗ МЭИ за указанные московские даты включительно. Время пар указано в UTC. В details.dayObservedAt каждой дате, включая дни без пар, соответствует время получения недели РУЗ в ISO 8601. observedAt содержит минимум по диапазону. details.stale отмечает наличие устаревших данных, details.staleDays перечисляет такие даты. Журнал не меняет план. Для браузерной сессии controlAssessments содержит КМ учебной недели по предмету и подгруппе. Поле score содержит личную оценку, если она найдена в БАРС.';
    }
    if (str_starts_with($route, '/draw/')) {
        $op['security'] = [['cookieAuth' => []]];
        $op['parameters'][] = [
            'name' => 'X-Draw-Owner', 'in' => 'header',
            'description' => 'Проверка владельца при смене браузерной сессии. При несовпадении сервер вернёт 403.',
            'schema' => ['type' => 'string', 'format' => 'uuid'],
        ];
        $op['description'] = match ($route) {
            '/draw/catalog' => 'Личные предметы, отметки удаления и один профиль почерка текущего аккаунта.',
            '/draw/catalog/{id}' => 'Сохраняет объект каталога по stamp и expected. Для почерка можно передать JSON в поле profile запроса multipart.',
            '/draw/books/{id}' => $method === 'GET'
                ? 'Возвращает полный архив .draw. Параметр stamp проверяет текущую версию. При verify=1 сверяет SHA‑256 и возвращает состояние архива в JSON.'
                : 'Публикует проверенный архив .draw. Перед фиксацией сервер ещё раз проверяет владельца и версию expected. При конфликте версий возвращает 409 (DRAW_VERSION). Локальная запись в IndexedDB и экспорт PDF не требуют этого вызова.',
            default => 'Личные данные текущего аккаунта StudPulse.',
        };
        if ($method === 'GET' && $route === '/draw/books/{id}') {
            $op['parameters'][] = [
                'name' => 'stamp',
                'in' => 'query',
                'schema' => ['type' => 'string', 'format' => 'uuid'],
            ];
        }
        if ($method === 'GET' && in_array($route, ['/draw/books/{id}', '/draw/drive/content'], true)) {
            $op['responses']['200']['content'] = ['application/zip' => ['schema' => ['type' => 'string', 'format' => 'binary']]];
        }
    }
    if (isset($journalOperations[$route]) && ($route !== '/headman/classes' || $method === 'GET')) {
        $op['description'] = $journalOperations[$route] . ' Требуется ' . $scope
            . ' и подтверждённый доступ к журналу своей группы в БАРС.';
    }
    if (
        str_starts_with($route, '/push/')
        || str_starts_with($route, '/integrations/google')
        || in_array($route, ['/notifications/refresh', '/notifications/{id}'], true)
    ) {
        $op['security'] = [['cookieAuth' => []]];
    }
    if ($route === '/library/lesson') {
        $op['description'] = 'Материалы пары текущей подтверждённой группы и семестра. Требуется подключение Drive с drive.file. Для пары подгруппы требуется подтверждённое членство в ней.';
    }
    if ($route === '/library/groups') {
        $op['description'] = 'Справочник учебных групп для прежних клиентов.';
    }
    if ($route === '/integrations/google/sync/conflicts') {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = 'Ставит выбранные файлы из конфликтов одной папки в очередь удаления одним запуском.';
    }
    if ($route === '/integrations/google/library/retry') {
        $op['description'] = 'Создаёт папки и синхронизирует личные копии в текущем запросе. Для продолжения передайте объект next в теле нового запроса.';
    }
    if ($route === '/materials/{id}/drive') {
        $op['description'] = 'Владелец материала продолжает или повторяет операции с копиями. phase принимает copy или delete, after берётся из next. При копировании files может ограничить список файлов.';
    }
    if ($route === '/notifications/refresh') {
        $op['description'] = 'Ручная проверка напоминаний и учебных изменений текущего пользователя.';
    }
    if ($route === '/notifications/unread') {
        $op['description'] = 'Счётчики count и mailCount, а также недавние входящие mailNotices для открытой браузерной сессии с подключённой почтой.';
    }
    if ($route === '/integrations/google/disconnect') {
        $op['description'] = 'Перемещает подтверждённую личную папку StudPulse в корзину Google Drive, отключает аккаунт и запрашивает отзыв OAuth. Общие папки группы сохраняются.';
    }
    if ($route === '/notifications/{id}' && $method === 'DELETE') {
        $op['description'] = 'Убирает уведомление текущей браузерной сессии из списка и сохраняет защиту от повторного создания.';
    }
    if ($route === '/push/test') {
        $op['description'] = 'Ставит тестовое уведомление в общую очередь для текущей подписки. Принимает endpoint и keys с p256dh и auth. Старый клиент может опустить endpoint, если у сессии ровно одна подписка.';
    }
    if (str_starts_with($route, '/rating/group')) {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = match ($route) {
            '/rating/group' => 'Рейтинг подтверждённой группы за текущий семестр включает студентов из ведомости без аккаунта StudPulse. Для среднего балла и места приоритет имеют выставленные числовые КМ. Если их нет, рейтинг использует средний балл из групповой ведомости или среднее её текущих баллов по дисциплинам. averageSource указывает источник (assessments, bars_report, bars_current) либо null. При равном среднем выше участники со studyRating по убыванию, затем без него. Далее сравниваются ФИО и id. Места последовательные, без среднего балла position=null.',
            '/rating/group/subject' => 'Рейтинг подтверждённой группы по выбранному предмету. score содержит текущий балл БАРС или null, grades — сохранённые оценки по предмету. Одинаковые баллы получают одинаковое место.',
            '/rating/group/report' => 'Обновить ведомость подтверждённой группы. БАРС проверяет полномочия старосты или заместителя. При успешном обновлении сохраняются источник и время, при ошибке остаются прежние оценки.',
            '/rating/group/me' => 'Личная карточка из БАРС с доступными оценками и прогрессом. position и studyRating относятся к общему рейтингу группы за тот же семестр. fresh=1 принудительно обновляет ведомость.',
            '/rating/group/students/{id}' => 'Карточка участника группы с сохранёнными оценками, пропусками и ссылками на рейтинг по предметам. Студент без аккаунта определяется по строке ведомости.',
        };
        if ($route === '/rating/group/report') {
            $op['requestBody']['content']['application/json']['schema'] = ['type' => 'object', 'properties' => ['force' => ['type' => 'boolean']]];
        }
        if ($route === '/rating/group/subject') {
            $op['parameters'][] = [
                'name' => 'subject',
                'in' => 'query',
                'required' => true,
                'schema' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
            ];
        }
        if ($route === '/rating/group/me') {
            $op['parameters'][] = [
                'name' => 'fresh',
                'in' => 'query',
                'schema' => ['type' => 'string', 'enum' => ['1']],
            ];
            $op['parameters'][] = [
                'name' => 'attendance',
                'in' => 'query',
                'description' => 'Загрузить доступные сведения о посещаемости.',
                'schema' => ['type' => 'string', 'enum' => ['1']],
            ];
        }
    }
    if ($route === '/grades') {
        $op['description'] = 'Ведомость БАРС. В details.subjects возможен exam_auto со статусом notice (метка ПА), available (проверенная форма, offer, grade и until), accepted, declined, unavailable или unknown. Только available допускает отправку решения. fresh=1 запрашивает актуальную ведомость.';
    }
    if ($route === '/grades/auto') {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = 'Отправляет решение по актуальной форме БАРС. В ответе decision содержит выбор студента, actualStatus — подтверждённое состояние, confirmed — совпадение между ними. При 429 учитывайте Retry-After. При неизвестном результате перепроверьте GET /grades?fresh=1.';
    }
    if ($method === 'POST' && str_starts_with($route, '/headman/bars/')) {
        $op['description'] .= ' При неизвестном результате (JOURNAL_OUTCOME_UNKNOWN) проверьте журнал БАРС перед любыми дальнейшими правками. Пока квитанция доступна, повтор с тем же ключом сверяет неизвестный результат без повторной отправки. Для новой попытки откройте актуальную форму через две минуты. Сервер повторно сверит занятие в БАРС.';
    }
    if ($route === '/attendance/qr') {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = 'Регистрирует участие по действующей ссылке QR БАРС от имени текущего пользователя. confirmed=true возвращается после подтверждения БАРС. Если БАРС указал сведения о занятии, ответ также содержит subject, event, teacher, eventDate или registrationDate.';
    }
    if (str_starts_with($route, '/profile/avatar')) {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = match ($method) {
            'GET' => 'Фото владельца или видимого участника той же подтверждённой группы и семестра.',
            'POST' => 'Заменяет фото текущего пользователя. JPEG до 512 КиБ и 512×512 пикселей.',
            'DELETE' => 'Удаляет фото текущего пользователя.',
        };
        if ($method === 'GET') {
            $op['responses']['200']['content'] = ['image/jpeg' => ['schema' => ['type' => 'string', 'format' => 'binary']]];
        }
    }
    if ($route === '/mail' || str_starts_with($route, '/mail/')) {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = match ($route) {
            '/mail' => 'Доступность, адрес, идентификатор почтового ящика, время синхронизации и состояние подключения, созданного при входе в БАРС.',
            '/mail/connection' => 'Удаляет подключения почты аккаунта и его сохранённую копию ящика.',
            '/mail/inbox' => 'Страница из 25 сохранённых в MySQL сообщений выбранной папки, фильтры, UIDVALIDITY и признак непрочитанных писем в папке (hasUnread).',
            '/mail/sync' => 'Сверяет одну порцию выбранной папки Exchange и возвращает more, UIDVALIDITY и число непрочитанных во входящих.',
            '/mail/read-all' => 'Отмечает все письма выбранной папки Exchange прочитанными и возвращает оставшееся число непрочитанных.',
            '/mail/drafts' => 'Страница сохранённых черновиков текущего почтового ящика.',
            '/mail/drafts/{id}' => match ($method) {
                'GET' => 'Загружает черновик с текстом и метаданными вложений.',
                'POST' => 'Сохраняет текст и вложения черновика с номером редакции.',
                'DELETE' => 'Удаляет черновик и его вложения после проверки номера редакции.',
            },
            '/mail/contacts' => 'Поиск опубликованных адресов преподавателей по фамилии или дисциплине в открытом справочнике БАРС.',
            '/mail/message' => 'Текст сообщения и список вложений. Требует папку, UID и UIDVALIDITY из списка писем.',
            '/mail/message/flags' => 'Сохраняет отметку прочтения или флажок непосредственно в Exchange.',
            '/mail/message/visibility' => 'Меняет видимость письма только в StudPulse.',
            '/mail/attachment' => 'Авторизованное скачивание MIME-части указанного письма.',
            '/mail/send' => 'Отправка одного письма через SMTP МЭИ. При неопределённом результате перед повтором проверьте доставку.',
        };
        if ($route === '/mail/inbox') {
            $op['parameters'][] = [
                'name' => 'page',
                'in' => 'query',
                'schema' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 10000, 'default' => 0],
            ];
            $op['parameters'][] = [
                'name' => 'state',
                'in' => 'query',
                'schema' => ['enum' => ['all', 'unread', 'read', 'flagged']],
            ];
            $op['parameters'][] = [
                'name' => 'teacher',
                'in' => 'query',
                'schema' => ['type' => 'string', 'format' => 'email'],
            ];
            foreach (['subject', 'course'] as $filter) {
                $op['parameters'][] = [
                    'name' => $filter,
                    'in' => 'query',
                    'schema' => ['type' => 'string', 'maxLength' => 120],
                ];
            }
        }
        if ($route === '/mail/drafts') {
            $op['parameters'][] = [
                'name' => 'page',
                'in' => 'query',
                'schema' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 10000, 'default' => 0],
            ];
        }
        if ($route === '/mail/contacts') {
            $op['parameters'][] = [
                'name' => 'q',
                'in' => 'query',
                'required' => true,
                'schema' => ['type' => 'string', 'minLength' => 3, 'maxLength' => 120],
            ];
            $op['parameters'][] = ['name' => 'by', 'in' => 'query', 'schema' => ['enum' => ['name', 'subject']]];
        }
        if (in_array($route, ['/mail/inbox', '/mail/message', '/mail/attachment'], true)) {
            $op['parameters'][] = [
                'name' => 'folder',
                'in' => 'query',
                'schema' => ['enum' => $route === '/mail/inbox' ? ['inbox', 'sent', 'hidden'] : ['inbox', 'sent']],
            ];
        }
        if (in_array($route, ['/mail/message', '/mail/attachment'], true)) {
            foreach (['uid', 'validity'] as $key) {
                $op['parameters'][] = [
                    'name' => $key,
                    'in' => 'query',
                    'required' => true,
                    'schema' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 4294967295],
                ];
            }
            $op['parameters'][] = [
                'name' => 'mailbox',
                'in' => 'query',
                'schema' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
            ];
        }
        if ($route === '/mail/attachment') {
            $op['parameters'][] = [
                'name' => 'part',
                'in' => 'query',
                'required' => true,
                'schema' => ['type' => 'string', 'example' => '2.1'],
            ];
            $op['responses']['200']['content'] = ['application/octet-stream' => ['schema' => ['type' => 'string', 'format' => 'binary']]];
        }
    }
    $syncDescriptions = [
        'GET /integrations/google/sync' => 'Общая папка, запуски и открытые конфликты группы текущего старосты или заместителя.',
        'GET /integrations/google/sync/folders' => 'Постраничный выбор папки на Диске текущего пользователя.',
        'POST /integrations/google/sync/folder' => 'Подключает folderId после confirmGroupImport и регистрирует запуск для планировщика.',
        'POST /integrations/google/sync' => 'Регистрирует запуск для планировщика и возвращает id и status. По умолчанию обрабатываются оба направления.',
        'GET /integrations/google/sync/runs/{id}' => 'Статус, прогресс и события одного запуска общей библиотеки текущей группы.',
        'POST /integrations/google/sync/runs/{id}/stop' => 'Останавливает запуск после текущего сетевого шага. Уже применённые изменения сохраняются.',
        'POST /integrations/google/sync/conflicts/{id}' => 'Доступные действия зависят от состояния записи. Для delete_both и detach_delete требуется confirmed=true.',
    ];
    if (isset($syncDescriptions[$method . ' ' . $route])) {
        $op['description'] = $syncDescriptions[$method . ' ' . $route];
    }
    if ($route === '/materials/{id}' && $method === 'GET') {
        $op['description'] = 'Материал, автор, занятия и версии. drive_status и drive_url относятся только к копии текущего пользователя.';
    }
    if ($route === '/materials/{id}' && $method === 'PATCH') {
        $op['description'] = 'Владелец материала может изменить title, description и category.';
    }
    $materialDeletion = $method === 'DELETE' && in_array($route, ['/materials/{id}', '/files/{id}'], true);
    if ($materialDeletion) {
        $op['description'] = 'Удаляет материал или файл из библиотеки. Для связанных групповых копий запускает перемещение в корзину Google Drive.';
    }
    $dataSchema = match (true) {
        $route === '/library/lesson' => [
            'type' => 'object',
            'required' => ['lesson', 'items'],
            'properties' => [
                'lesson' => [
                    'type' => 'object',
                    'properties' => [
                        'id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                        'subject_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                        'subject_title' => ['type' => 'string'],
                        'start_at' => ['type' => 'string'],
                    ],
                ],
                'items' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'properties' => [
                            'id' => ['type' => 'string', 'format' => 'uuid'],
                            'title' => ['type' => 'string'],
                            'author_name' => ['type' => 'string'],
                            'category' => ['enum' => ['examples', 'materials', 'lectures']],
                        ],
                    ],
                ],
            ],
        ],
        in_array($route, ['/integrations/google/library/retry', '/materials/{id}/drive'], true) => ['$ref' => '#/components/schemas/DriveCopyResult'],
        $route === '/integrations/google' => [
            'type' => 'object',
            'properties' => [
                'connected' => ['type' => 'boolean'],
                'fileGranted' => ['type' => 'boolean'],
                'library' => ['$ref' => '#/components/schemas/DriveLibraryStatus'],
            ],
        ],
        $route === '/materials/{id}' && $method === 'GET' => [
            'type' => 'object',
            'properties' => [
                'author_name' => ['type' => 'string'],
                'lessons' => ['type' => 'array', 'items' => ['type' => 'object']],
                'files' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/MaterialFile']],
            ],
        ],
        $route === '/materials/{id}/files' && $method === 'POST' => [
            'type' => 'object',
            'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'fileStatus' => ['type' => 'string'],
                'version' => ['type' => 'integer'],
                'drive' => ['$ref' => '#/components/schemas/DriveCopyResult'],
                'materialId' => ['type' => 'string', 'format' => 'uuid'],
                'files' => [
                    'type' => 'array',
                    'items' => [
                        'type' => 'object',
                        'properties' => [
                            'id' => ['type' => 'string', 'format' => 'uuid'],
                            'fileStatus' => ['type' => 'string'],
                            'version' => ['type' => 'integer'],
                        ],
                    ],
                ],
            ],
        ],
        $materialDeletion => [
            'type' => 'object',
            'properties' => [
                'deleted' => ['const' => true],
                'drive' => ['$ref' => '#/components/schemas/DriveCopyResult'],
                'materialId' => ['type' => 'string', 'format' => 'uuid'],
            ],
        ],
        default => null,
    };
    if ($dataSchema !== null) {
        $op['responses']['200']['content']['application/json']['schema'] = [
            'allOf' => [
                ['$ref' => '#/components/schemas/Envelope'],
                ['type' => 'object', 'properties' => ['data' => $dataSchema]],
            ],
        ];
    }
    foreach ($errors as $code => $description) {
        $op['responses'][(string) $code] = [
            'description' => $description,
            'content' => ['application/json' => ['schema' => ['$ref' => '#/components/schemas/ErrorEnvelope']]],
        ];
    }
    if ($route === '/files/{id}' && $method === 'GET') {
        $op['responses']['423'] = ['description' => 'Файл ждёт проверки формата или отклонён'];
    }
    if ($method !== 'GET') {
        $op['parameters'][] = [
            'name' => 'X-CSRF-Token',
            'in' => 'header',
            'description' => 'Обязателен для cookie-сессии',
            'schema' => ['type' => 'string'],
        ];
        $op['parameters'][] = [
            'name' => 'Idempotency-Key',
            'in' => 'header',
            'required' => true,
            'schema' => ['type' => 'string', 'minLength' => 16, 'maxLength' => 100],
        ];
        $schema = match (true) {
            str_starts_with($route, '/homework') && in_array($action, ['create', 'update'], true) => 'HomeworkInput',
            $route === '/materials' && $action === 'create' => 'MaterialInput',
            $route === '/settings' => 'SettingsInput',
            $route === '/tokens' => 'TokenInput',
            $route === '/headman/bars/save' => 'JournalSave',
            $route === '/headman/bars/sync' => 'JournalSync',
            in_array($route, ['/headman/bars/delete', '/headman/bars/correct-teacher'], true) => 'JournalDelete',
            default => 'ObjectInput',
        };
        $op['requestBody'] = [
            'required' => true,
            'content' => ['application/json' => ['schema' => ['$ref' => '#/components/schemas/' . $schema]]],
        ];
        if ($route === '/grades/auto') {
            $hash = ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'];
            $op['requestBody']['content']['application/json']['schema'] = [
                'type' => 'object', 'additionalProperties' => false,
                'required' => ['courseId', 'offer', 'decision', 'confirm'],
                'properties' => ['courseId' => $hash, 'offer' => $hash, 'decision' => ['enum' => ['accept', 'decline']], 'confirm' => ['const' => true]],
            ];
        }
        if ($route === '/attendance/qr') {
            $op['requestBody']['content']['application/json']['schema'] = [
                'type' => 'object',
                'required' => ['raw'],
                'properties' => ['raw' => ['type' => 'string', 'format' => 'uri', 'maxLength' => 2048, 'writeOnly' => true]],
            ];
        }
        if ($route === '/mail/connection') {
            unset($op['requestBody']);
        }
        if ($route === '/integrations/google/disconnect') {
            unset($op['requestBody']);
        }
        if ($route === '/mail/read-all') {
            $op['requestBody']['content']['application/json']['schema'] = [
                'type' => 'object',
                'properties' => [
                    'folder' => ['enum' => ['inbox', 'sent', 'trash']],
                    'mailbox' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
                ],
            ];
        }
        if ($route === '/mail/sync') {
            $op['requestBody']['content']['application/json']['schema'] = [
                'type' => 'object',
                'properties' => ['folder' => ['enum' => ['inbox', 'sent', 'trash']]],
            ];
        }
        if ($route === '/mail/drafts/{id}') {
            $revision = ['type' => 'integer', 'minimum' => $method === 'POST' ? 0 : 1];
            $fields = ['revision' => $revision];
            $required = ['revision'];
            if ($method === 'POST') {
                $fields += [
                    'to' => ['type' => 'string', 'maxLength' => 254],
                    'subject' => ['type' => 'string', 'maxLength' => 180],
                    'text' => ['type' => 'string'],
                    'inReplyTo' => [
                        'type' => 'string',
                        'maxLength' => 254,
                        'description' => 'Message-ID исходного письма для цепочки ответов.',
                    ],
                    'removed' => [
                        'type' => 'array',
                        'maxItems' => 10,
                        'items' => ['type' => 'string', 'format' => 'uuid'],
                    ],
                ];
                array_push($required, 'to', 'subject', 'text');
                $files = $fields;
                $files['removed[]'] = $files['removed'];
                unset($files['removed']);
                $files['files[]'] = [
                    'type' => 'array',
                    'maxItems' => 10,
                    'items' => ['type' => 'string', 'format' => 'binary'],
                ];
                $op['requestBody']['content']['multipart/form-data']['schema'] = ['type' => 'object', 'required' => $required, 'properties' => $files];
            }
            $op['requestBody']['content']['application/json']['schema'] = ['type' => 'object', 'required' => $required, 'properties' => $fields];
        }
        if ($route === '/profile/avatar' && $method === 'DELETE') {
            unset($op['requestBody']);
        }
        if (in_array($route, ['/mail/message/flags', '/mail/message/visibility'], true)) {
            $fields = [
                'folder' => ['enum' => ['inbox', 'sent']],
                'uid' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 4294967295],
                'validity' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 4294967295],
                'mailbox' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
            ];
            $required = ['uid', 'validity'];
            if ($route === '/mail/message/flags') {
                $fields['flag'] = ['enum' => ['read', 'flagged']];
                $fields['value'] = ['type' => 'boolean'];
                array_push($required, 'flag', 'value');
            } else {
                $fields['visible'] = ['type' => 'boolean'];
                array_push($required, 'folder', 'mailbox', 'visible');
            }
            $op['requestBody']['content']['application/json']['schema'] = ['type' => 'object', 'required' => $required, 'properties' => $fields];
        }
        if ($route === '/mail/send') {
            $op['requestBody'] = [
                'required' => true,
                'content' => [
                    'application/json' => [
                        'schema' => [
                            'type' => 'object',
                            'required' => ['draftId', 'revision'],
                            'properties' => [
                                'draftId' => ['type' => 'string', 'format' => 'uuid'],
                                'revision' => ['type' => 'integer', 'minimum' => 1],
                                'from' => ['type' => 'string', 'format' => 'email'],
                            ],
                        ],
                    ],
                    'multipart/form-data' => [
                        'schema' => [
                            'type' => 'object',
                            'required' => ['to', 'subject', 'text'],
                            'properties' => [
                                'to' => ['type' => 'string', 'format' => 'email'],
                                'subject' => ['type' => 'string', 'maxLength' => 180],
                                'text' => ['type' => 'string'],
                                'files[]' => [
                                    'type' => 'array',
                                    'maxItems' => 10,
                                    'items' => ['type' => 'string', 'format' => 'binary'],
                                ],
                            ],
                        ],
                    ],
                ],
            ];
        }
        if ($materialDeletion) {
            unset($op['requestBody']);
        }
        if ($action === 'storeFiles') {
            $op['responses']['413'] = ['description' => 'Превышен лимит загрузки веб-сервера или PHP'];
            $binary = ['type' => 'string', 'format' => 'binary'];
            $op['requestBody'] = [
                'required' => true,
                'description' => 'Передайте один файл в file или повторите files[] для каждого файла.',
                'content' => [
                    'multipart/form-data' => [
                        'schema' => [
                            'oneOf' => [
                                [
                                    'type' => 'object',
                                    'required' => ['file'],
                                    'additionalProperties' => false,
                                    'properties' => ['file' => $binary],
                                ],
                                [
                                    'type' => 'object',
                                    'required' => ['files[]'],
                                    'additionalProperties' => false,
                                    'properties' => [
                                        'files[]' => [
                                            'type' => 'array',
                                            'minItems' => 1,
                                            'maxItems' => 20,
                                            'items' => $binary,
                                        ],
                                    ],
                                ],
                            ],
                        ],
                    ],
                ],
            ];
        }
        if ($route === '/profile/avatar' && $method === 'POST') {
            $op['requestBody'] = [
                'required' => true,
                'content' => [
                    'multipart/form-data' => [
                        'schema' => [
                            'type' => 'object',
                            'required' => ['file'],
                            'properties' => ['file' => ['type' => 'string', 'format' => 'binary']],
                        ],
                    ],
                ],
            ];
        }
    }
    if ($method === 'POST' && in_array($route, ['/draw/books/{id}'], true)) {
        $op['requestBody'] = [
            'required' => true,
            'content' => [
                'multipart/form-data' => [
                    'schema' => [
                        'type' => 'object',
                        'properties' => [
                            'file' => ['type' => 'string', 'format' => 'binary'],
                            'stamp' => ['type' => 'string', 'format' => 'uuid'],
                            'expected' => ['type' => 'string'],
                        ],
                    ],
                ],
            ],
        ];
    }
    if ($method === 'POST' && $route === '/integrations/google/sync') {
        $op['requestBody']['required'] = false;
        $op['requestBody']['content']['application/json']['schema'] = [
            'type' => 'object', 'properties' => [
                'direction' => ['enum' => ['both', 'pull', 'push', 'check'], 'default' => 'both'],
            ],
        ];
    }
    if ($route === '/integrations/google/sync/folder') {
        $op['requestBody']['content']['application/json']['schema'] = [
            'type' => 'object',
            'required' => ['folderId'],
            'properties' => [
                'folderId' => ['type' => 'string', 'pattern' => '^[A-Za-z0-9_-]{1,160}$'],
                'confirmGroupImport' => [
                    'const' => true,
                    'description' => 'Обязательно при первом подключении. Повторный запрос для той же папки возвращает текущую привязку.',
                ],
            ],
        ];
    }
    if ($route === '/integrations/google/sync/conflicts/{id}') {
        $op['requestBody']['content']['application/json']['schema'] = [
            'type' => 'object', 'required' => ['choice'],
            'properties' => [
                'choice' => ['enum' => ['local', 'remote', 'retry', 'restore_both', 'delete_both', 'detach_delete']],
                'confirmed' => ['type' => 'boolean'],
            ],
            'if' => ['properties' => ['choice' => ['enum' => ['delete_both', 'detach_delete']]]],
            'then' => ['required' => ['confirmed'], 'properties' => ['confirmed' => ['const' => true]]],
        ];
    }
    if ($action === 'deleteLog' || $route === '/integrations/google/sync/runs/{id}/stop') {
        unset($op['requestBody']);
    }
    if ($route === '/integrations/google/sync/conflicts') {
        $op['requestBody'] = [
            'required' => true,
            'content' => [
                'application/json' => [
                    'schema' => [
                        'type' => 'object',
                        'required' => ['ids', 'confirmed'],
                        'properties' => [
                            'choice' => ['enum' => ['delete_both', 'detach_delete'], 'default' => 'delete_both'],
                            'ids' => [
                                'type' => 'array',
                                'minItems' => 1,
                                'maxItems' => 100,
                                'items' => ['type' => 'string', 'format' => 'uuid'],
                            ],
                            'confirmed' => ['const' => true],
                        ],
                    ],
                ],
            ],
        ];
    }
    if (str_starts_with($route, '/market/')) {
        $op['security'] = [['cookieAuth' => []]];
        $op['tags'] = ['СтудМаркет'];
        $op['description'] = match ($action) {
            'catalog' => 'Каталог для подтверждённых студентов. Денежные значения ответа в копейках.',
            'choose' => 'Атомарный выбор исполнителя по условиям задания.',
            'requestService' => 'Заказ услуги с проверкой неизменности объявления по revision и quote.',
            'messages' => 'Чат заказа. after и before указывают номер сообщения.',
            'beginUpload' => 'Начинает или возобновляет загрузку одного вложения и возвращает полученное смещение.',
            'uploadChunk' => 'Принимает двоичную часть вложения. Повтор проверяется по диапазону и SHA-256.',
            'action' => 'Переход заказа с проверкой роли, версии, оплаты и текущего статуса.',
            'admin' => 'Модерация и рассмотрение обращений. Администратор не подтверждает банковские операции.',
            'file' => 'Файл по проверке принадлежности заказу или объявлению. preview=1 открывает безопасное изображение.',
            default => 'Операция СтудМаркета для подтверждённого студента МЭИ.',
        };
        $query = match ($action) {
            'catalog' => [
                'kind' => ['enum' => ['task', 'service']],
                'mine' => ['enum' => ['1']],
                'q' => ['type' => 'string', 'maxLength' => 120],
                'category' => ['type' => 'string'],
                'min' => ['type' => 'string'],
                'max' => ['type' => 'string'],
                'subject' => ['type' => 'string'],
                'sort' => ['enum' => ['new', 'price-asc', 'price-desc', 'due']],
                'page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 500],
            ],
            'orders' => [
                'chats' => ['enum' => ['1']],
                'role' => ['enum' => ['customer', 'performer']],
                'status' => ['type' => 'string'],
                'page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 500],
            ],
            'messages' => ['after' => ['type' => 'integer', 'minimum' => 0], 'before' => ['type' => 'integer', 'minimum' => 1]],
            'responses', 'myResponses' => ['page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 500]],
            'file' => ['preview' => ['enum' => ['1']]],
            default => [],
        };
        foreach ($query as $name => $schema) {
            $op['parameters'][] = ['name' => $name, 'in' => 'query', 'schema' => $schema];
        }
        if (in_array($action, ['file', 'avatar'], true)) {
            $op['responses']['200']['content'] = [$action === 'file' ? 'application/octet-stream' : 'image/jpeg' => ['schema' => ['type' => 'string', 'format' => 'binary']]];
        }
        $props = match ($action) {
            'beginUpload' => [
                'batch' => ['type' => 'string', 'format' => 'uuid'],
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'size' => ['type' => 'integer', 'minimum' => 1],
                'name' => ['type' => 'string'],
                'sha256' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
            ],
            'create', 'update' => [
                'kind' => ['enum' => ['task', 'service']],
                'title' => ['type' => 'string'],
                'description' => ['type' => 'string'],
                'category' => ['type' => 'string'],
                'subject' => ['type' => 'string'], 'assignment' => ['enum' => ['first', 'manual']], 'proposal' => ['type' => 'string'],
                'price' => ['type' => 'string'],
                'dueAt' => ['type' => 'string', 'format' => 'date-time'],
                'durationDays' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 365],
            ],
            'respond', 'requestService' => ['comment' => ['type' => 'string'], 'revision' => ['type' => 'integer'], 'quote' => ['type' => 'string']],
            'action' => [
                'action' => ['enum' => ['cancel', 'accept', 'decline', 'result', 'revision', 'complete', 'dispute', 'extend', 'agree', 'reject', 'review', 'support']],
                'version' => ['type' => 'integer'], 'comment' => ['type' => 'string'], 'rating' => ['type' => 'integer'], 'dueAt' => ['type' => 'string', 'format' => 'date-time']
            ],
            'publication' => ['action' => ['enum' => ['close', 'publish']]],
            'result' => ['comment' => ['type' => 'string'], 'version' => ['type' => 'integer']],
            'saveSettings' => [
                'phone' => ['type' => 'string', 'writeOnly' => true], 'telegram' => ['type' => 'string', 'writeOnly' => true],
                'bank' => ['type' => 'string', 'writeOnly' => true], 'sbpPhone' => ['type' => 'string', 'writeOnly' => true],
                'capable' => ['type' => 'boolean'], 'allowSharing' => ['type' => 'boolean'], 'publicActivity' => ['type' => 'boolean'], 'useContactPhone' => ['type' => 'boolean'],
            ],
            'share' => ['card' => ['type' => 'string', 'writeOnly' => true], 'phone' => ['type' => 'boolean'], 'telegram' => ['type' => 'boolean'],
                'bank' => ['type' => 'boolean'], 'sbpPhone' => ['type' => 'boolean'], 'revoke' => ['type' => 'boolean']],
            'settlement' => ['action' => ['enum' => ['proposeTerms', 'acceptTerms', 'startWork', 'sent', 'received', 'withdrawMark', 'paymentProblem', 'proposeRefund', 'acceptRefund', 'refundSent', 'refundReceived']],
                'version' => ['type' => 'integer'], 'pattern' => ['enum' => ['prepay', 'after', 'partial', 'cash', 'custom']],
                'method' => ['enum' => ['sbp', 'card', 'cash', 'other']], 'advance' => ['type' => 'string'], 'amount' => ['type' => 'string'],
                'note' => ['type' => 'string'], 'comment' => ['type' => 'string']],
            'reportTarget' => ['kind' => ['enum' => ['person', 'order', 'listing']], 'reason' => ['type' => 'string']],
            'send' => ['comment' => ['type' => 'string'], 'reply' => ['type' => 'string', 'format' => 'uuid']],
            'presence' => ['typing' => ['type' => 'boolean'], 'seen' => ['type' => 'integer']],
            'favorite' => ['kind' => ['enum' => ['person', 'listing']], 'save' => ['type' => 'boolean']],
            'reportReview' => ['reason' => ['type' => 'string']],
            'admin' => ['action' => ['type' => 'string'], 'id' => ['type' => 'string', 'format' => 'uuid'],
                'value' => ['type' => 'string', 'description' => 'Решение resolvePayment принимает значения void, awaitReceipt и resume.'],
                'reason' => ['type' => 'string'], 'version' => ['type' => 'integer'], 'revision' => ['type' => 'integer']],
            default => [],
        };
        $acceptsFiles = in_array($action, ['create', 'update', 'result', 'action', 'send', 'settlement'], true);
        if ($acceptsFiles) {
            $props += [
                'uploadBatch' => ['type' => 'string', 'format' => 'uuid'],
                'uploadCount' => ['type' => 'integer', 'minimum' => 1],
            ];
        }
        if ($props) {
            $op['requestBody'] = [
                'required' => true,
                'content' => ['application/json' => ['schema' => ['type' => 'object', 'properties' => $props]]],
            ];
        }
        if ($acceptsFiles) {
            $op['requestBody']['content']['multipart/form-data'] = [
                'schema' => [
                    'type' => 'object',
                    'properties' => array_diff_key($props, array_flip(['uploadBatch', 'uploadCount'])) + ['files[]' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'binary']]],
                ],
            ];
        }
        if ($action === 'beginUpload') {
            $op['requestBody']['content']['application/json']['schema']['required'] = array_keys($props);
        }
        if ($action === 'uploadChunk') {
            $op['parameters'] = array_values(
                array_filter(
                    $op['parameters'],
                    static fn(array $param): bool => $param['name'] !== 'Idempotency-Key'
                )
            );
            foreach (['Content-Range', 'X-Chunk-SHA256'] as $header) {
                $op['parameters'][] = [
                    'name' => $header,
                    'in' => 'header',
                    'required' => true,
                    'schema' => ['type' => 'string'],
                ];
            }
            $op['requestBody'] = [
                'required' => true,
                'content' => ['application/octet-stream' => ['schema' => ['type' => 'string', 'format' => 'binary']]],
            ];
        }
    }
    if ($route === '/calendar.ics') {
        $op['responses']['200'] = [
            'description' => 'Календарь iCalendar. Для включения заданий требуется право homework:read.',
            'content' => ['text/calendar' => ['schema' => ['type' => 'string']]],
        ];
    }
    if (str_starts_with($route, '/calendar/subscriptions') || str_starts_with($route, '/integrations/google/sync')) {
        $op['security'] = [['cookieAuth' => []]];
    }
    if ($method === 'GET' && in_array($route, [
        '/campus/buildings', '/schedule', '/grades', '/attendance', '/subjects', '/rating',
        '/rating/group', '/rating/group/me', '/rating/group/subject', '/library', '/library/subjects',
        '/materials/{id}', '/widgets/{id}/background', '/draw/books', '/draw/books/{id}',
    ], true)) {
        $op['parameters'][] = [
            'name' => 'If-None-Match',
            'in' => 'header',
            'schema' => ['type' => 'string'],
        ];
        $op['responses']['200']['headers']['ETag'] = ['schema' => ['type' => 'string']];
        $op['responses']['304'] = ['description' => 'Версия совпадает. Тело ответа отсутствует.'];
    }
    if (in_array($route, ['/notifications/read-all', '/notifications/all'], true)) {
        $op['security'] = [['cookieAuth' => []]];
        $op['description'] = 'Обновляет уведомления текущего пользователя во всех категориях без учёта фильтра и страницы.';
        $op['requestBody'] = [
            'required' => true,
            'content' => ['application/json' => ['schema' => [
                'type' => 'object',
                'required' => ['ownerId'],
                'properties' => ['ownerId' => ['type' => 'string', 'format' => 'uuid']],
            ]]],
        ];
    }
    $paths['/api/v1' . $route][strtolower($method)] = $op;
}
foreach (
    [
        'login',
        'send-code',
        'code',
        'profile',
        'cancel',
    ] as $route
) {
    $paths['/api/v1/auth/bars/' . $route]['post'] = [
        'operationId' => 'barsAuth' . str_replace('-', '', ucwords($route, '-')),
        'summary' => 'Вход МЭИ: ' . $route,
        'security' => [],
        'description' => 'Origin required. Pending flow is browser-bound and expires after 10 minutes.',
        'requestBody' => [
            'required' => true,
            'content' => [
                'application/json' => [
                    'schema' => [
                        'type' => 'object',
                        'required' => match ($route) {
                            'login' => ['login', 'password'],
                            'send-code' => ['flowToken', 'provider'],
                            'code' => ['flowToken', 'code'],
                            'profile' => ['flowToken', 'studentId'],
                            'cancel' => ['flowToken'],
                        },
                        'properties' => [
                            'login' => ['type' => 'string'],
                            'password' => ['type' => 'string', 'writeOnly' => true],
                            'flowToken' => ['type' => 'string'],
                            'code' => ['type' => 'string', 'writeOnly' => true],
                            'provider' => ['type' => 'string', 'enum' => ['1', '2', '3']],
                            'studentId' => ['type' => 'string'],
                            'remember' => ['type' => 'boolean'],
                            'forceBars' => ['type' => 'boolean'],
                        ],
                    ],
                ],
            ],
        ],
        'responses' => [
            '200' => ['description' => 'two_factor / profiles / authenticated'],
            '403' => ['description' => 'Недопустимый источник запроса'],
            '410' => ['description' => 'Время входа истекло'],
            '422' => ['description' => 'Проверьте введённые данные'],
            '503' => ['description' => 'Вход через БАРС недоступен'],
            '429' => ['description' => 'Rate limited'],
        ],
    ];
}
$paths['/api/v1/session']['get'] = [
    'operationId' => 'currentSession',
    'summary' => 'Текущая браузерная сессия и CSRF',
    'parameters' => [[
        'name' => 'settings', 'in' => 'query', 'schema' => ['type' => 'string', 'enum' => ['1']],
        'description' => 'Включить настройки при входе через браузерную сессию.',
    ]],
    'responses' => ['200' => ['description' => 'user nullable, csrf nullable, settings optional']],
];
$schemas = [
    'Envelope' => [
        'type' => 'object',
        'required' => ['data', 'error', 'meta'],
        'properties' => [
            'data' => (object) [],
            'error' => ['type' => 'null'],
            'meta' => [
                'type' => 'object',
                'properties' => [
                    'correlationId' => ['type' => 'string'],
                    'serverTime' => ['type' => 'string', 'format' => 'date-time'],
                ],
            ],
        ],
    ],
    'ErrorEnvelope' => [
        'type' => 'object',
        'properties' => [
            'data' => ['type' => 'null'],
            'error' => [
                'type' => 'object',
                'required' => ['code', 'message', 'correlationId'],
                'properties' => [
                    'code' => ['type' => 'string'],
                    'message' => ['type' => 'string'],
                    'correlationId' => ['type' => 'string'],
                    'retryAfter' => ['type' => 'integer'],
                ],
            ],
        ],
    ],
    'ObjectInput' => ['type' => 'object', 'additionalProperties' => true],
    'DriveLibraryStatus' => [
        'type' => 'object',
        'required' => ['available'],
        'properties' => [
            'available' => ['type' => 'boolean'],
            'folderStatus' => ['enum' => ['ready', 'pending']],
            'folderUrl' => ['type' => ['string', 'null'], 'format' => 'uri'],
            'synced' => ['type' => 'integer'],
            'pending' => ['type' => 'integer'],
            'failed' => ['type' => 'integer'],
            'lastError' => ['type' => ['string', 'null']],
        ],
    ],
    'DriveCopyResult' => [
        'type' => 'object',
        'required' => ['completed', 'failed', 'next'],
        'properties' => [
            'completed' => ['type' => 'integer'],
            'failed' => ['type' => 'integer'],
            'errorCode' => ['type' => ['string', 'null']],
            'next' => [
                'type' => ['object', 'null'],
                'properties' => [
                    'phase' => ['enum' => ['folders', 'copy', 'delete']],
                    'after' => ['type' => 'string'],
                ],
            ],
        ],
    ],
    'MaterialFile' => [
        'type' => 'object',
        'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'version' => ['type' => 'integer'],
            'file_status' => ['type' => 'string'],
            'drive_status' => [
                'enum' => [
                    'pending',
                    'uploading',
                    'synced',
                    'failed',
                    null,
                ],
            ],
            'drive_url' => ['type' => ['string', 'null'], 'format' => 'uri'],
            'drive_error' => ['type' => ['string', 'null']],
        ],
    ],
    'HomeworkInput' => [
        'type' => 'object',
        'required' => ['title'],
        'properties' => [
            'title' => ['type' => 'string', 'maxLength' => 180],
            'description' => ['type' => 'string', 'maxLength' => 20000],
            'visibility' => [
                'enum' => ['private', 'group'],
                'description' => 'При создании. Общий доступ требует подтверждённого членства в группе.',
            ],
            'subjectId' => ['type' => ['string', 'null'], 'format' => 'uuid'],
            'meetingId' => [
                'type' => ['string', 'null'],
                'format' => 'uuid',
                'description' => 'Идентификатор локальной пары.',
            ],
            'lessonId' => [
                'type' => ['string', 'null'],
                'pattern' => '^[0-9a-f]{64}$',
                'description' => 'Для РУЗ используйте поле id ответа GET /schedule.',
            ],
            'lessonDate' => [
                'type' => 'string',
                'format' => 'date',
                'description' => 'Дата пары РУЗ по московскому времени. Обязательна вместе с lessonId.',
            ],
            'dueAt' => ['type' => ['string', 'null'], 'format' => 'date-time'],
            'revision' => ['type' => 'integer', 'minimum' => 1, 'description' => 'Обязательна при изменении.'],
        ],
    ],
    'MaterialInput' => [
        'type' => 'object',
        'required' => ['title', 'visibility'],
        'properties' => [
            'title' => ['type' => 'string', 'maxLength' => 180],
            'description' => [
                'type' => 'string',
                'maxLength' => 50000,
                'description' => 'Текст материала или лекции. Файл можно отдельно отправить multipart-запросом на POST /materials/{id}/files.',
            ],
            'directory' => [
                'type' => 'string',
                'maxLength' => 160,
                'description' => 'Для групповой публикации Drive ID открытой папки общей библиотеки',
            ],
            'visibility' => [
                'enum' => ['private', 'group'],
                'description' => 'Групповой материал публикуется в группу из профиля, а подгруппа берётся из пары или настроек расписания. Требуется Drive с drive.file.',
            ],
            'subjectId' => [
                'type' => ['string', 'null'],
                'format' => 'uuid',
                'description' => 'Предмет выбранной группы. При отсутствии subjectId и lessonRef можно указать courseTitle.',
            ],
            'courseTitle' => [
                'type' => ['string', 'null'],
                'maxLength' => 240,
                'description' => 'Название предмета для материала без локального subjectId.',
            ],
            'libraryVariant' => [
                'type' => ['string', 'null'],
                'pattern' => '^[a-f0-9]{64}$',
                'description' => 'Подгруппа папки преподавателя. Сервер сверяет выбор с настройками и расписанием.',
            ],
            'category' => [
                'enum' => ['examples', 'materials', 'lectures'],
                'description' => 'По умолчанию lectures для lessonRef и materials для остальных.',
            ],
            'lessonRef' => [
                'type' => 'string',
                'maxLength' => 3000,
                'description' => 'libraryRef из расписания или UUID локальной пары. Предмет и группа определяются на сервере.',
            ],
            'meetingIds' => [
                'type' => 'array',
                'maxItems' => 30,
                'items' => ['type' => 'string', 'format' => 'uuid'],
            ],
        ],
    ],
    'SettingsInput' => [
        'type' => 'object',
        'required' => ['revision', 'preferences'],
        'properties' => [
            'revision' => ['type' => 'integer', 'minimum' => 0],
            'preferences' => [
                'type' => 'object',
                'properties' => [
                    'libraryGroupId' => [
                        'type' => 'string',
                        'description' => 'UUID выбранной группы или пустая строка для просмотра всех групп',
                    ],
                    'neon' => ['type' => 'boolean', 'default' => false],
                    'notifications' => [
                        'type' => 'object',
                        'properties' => ['pushDetails' => ['type' => 'boolean', 'default' => true]],
                    ],
                ],
            ],
        ],
    ],
    'TokenInput' => [
        'type' => 'object',
        'required' => ['name', 'scopes'],
        'properties' => [
            'name' => ['type' => 'string', 'maxLength' => 80],
            'scopes' => [
                'type' => 'array',
                'items' => [
                    'type' => 'string',
                    'enum' => array_values(array_diff(StudPulse\Security\Auth::SCOPES, ['headman:write'])),
                ],
            ],
            'days' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 90],
        ],
    ],
    'JournalSave' => [
        'type' => 'object',
        'required' => ['date', 'version', 'absent', 'teachers'],
        'if' => ['not' => ['required' => ['lessonId']]],
        'then' => ['required' => ['sheet', 'type', 'time']],
        'properties' => [
            'date' => $journalDate,
            'lessonId' => $barsLessonId,
            'version' => $ruzLessonId,
            'scheduledId' => $ruzLessonId,
            'sheet' => $barsLessonId,
            'time' => $barsLessonId,
            'type' => $barsLessonId,
            'status' => $barsLessonId,
            'theme' => ['type' => 'string', 'maxLength' => 200],
            'teachers' => [
                'type' => 'array', 'minItems' => 1, 'maxItems' => 8,
                'items' => [
                    'type' => 'object',
                    'required' => ['id'],
                    'properties' => [
                        'id' => ['type' => 'string', 'format' => 'uuid'],
                        'q' => ['type' => 'string'],
                    ],
                ],
            ],
            'absent' => ['type' => 'array', 'items' => $ruzLessonId],
        ],
    ],
    'JournalSync' => [
        'type' => 'object',
        'required' => ['date', 'scheduledId'],
        'description' => 'Без review возвращает предложение отметок. После проверки пользователем отправьте review с новым ключом идемпотентности.',
        'properties' => ['date' => $journalDate, 'scheduledId' => $ruzLessonId, 'review' => $ruzLessonId],
    ],
    'JournalDelete' => [
        'type' => 'object',
        'required' => ['date', 'lessonId'],
        'properties' => ['date' => $journalDate, 'lessonId' => $barsLessonId],
    ],
];
$widgetDescriptions = [
    '/widgets' => 'Личные виджеты аккаунта. Изменение требует браузерной сессии и revision.',
    '/widgets/access' => 'Один общий ключ Scriptable для аккаунта. Первый виджет создаёт его автоматически. В браузерной сессии POST с reveal=true выдаёт сохранённый ключ для установки. previousToken переносит действующий ключ со старого устройства.',
    '/widgets/preview' => 'Одноразовый пример данных для живого предпросмотра конструктора.',
    '/widgets/data/{id}' => 'Конфигурация и данные Scriptable. Интервалы проверки: 5 минут для писем и уведомлений, 30 минут для расписания, 60 минут для рейтинга. X-Widget-Data-Checked включает выборочную загрузку. Без этого заголовка ответ содержит полный снимок при истечении кратчайшего интервала. refreshAt задаёт ближайшее время проверки в Unix time. Статус 410 означает удалённую конфигурацию.',
    '/widgets/config/{id}' => 'Текущая декларативная конфигурация, если её revision отличается от переданной в заголовке X-Widget-Revision.',
    '/widgets/{id}' => 'Чтение и управление собственной конфигурацией. Для PATCH требуется актуальная revision.',
    '/widgets/{id}/duplicate' => 'Создать независимую копию конфигурации с новым ID.',
    '/widgets/{id}/background' => 'Приватная фотография владельца виджета. GET требует cookie сессии или bearer-ключ widgets:read; POST принимает сжатое изображение multipart/form-data.',
];
foreach ($widgetDescriptions as $widgetRoute => $description) {
    $path = '/api/v1' . $widgetRoute;
    foreach (['get', 'post', 'patch', 'delete'] as $verb) {
        if (isset($paths[$path][$verb])) {
            $paths[$path][$verb]['description'] = $description;
        }
    }
}
$widgetImagePath = '/api/v1/widgets/{id}/background';
if (isset($paths[$widgetImagePath]['post'])) {
    $paths[$widgetImagePath]['post']['requestBody'] = [
        'required' => true,
        'content' => [
            'multipart/form-data' => [
                'schema' => [
                    'type' => 'object',
                    'required' => ['file'],
                    'properties' => ['file' => ['type' => 'string', 'format' => 'binary']],
                ],
            ],
        ],
    ];
}
if (isset($paths[$widgetImagePath]['get'])) {
    $paths[$widgetImagePath]['get']['responses']['200'] = [
        'description' => 'Приватный файл, доступный только владельцу.',
        'content' => [
            'image/jpeg' => ['schema' => ['type' => 'string', 'format' => 'binary']],
            'image/png' => ['schema' => ['type' => 'string', 'format' => 'binary']],
            'image/webp' => ['schema' => ['type' => 'string', 'format' => 'binary']],
        ],
    ];
}
$widgetDesign = json_decode(
    file_get_contents(dirname(__DIR__) . '/config/widget-fields.json'),
    true,
    32,
    JSON_THROW_ON_ERROR
);
$widgetFields = [];
foreach ($widgetDesign['types'] as $type => $settings) {
    if (isset($settings['fields'])) {
        $widgetFields[$type] = [
            'type' => 'object',
            'additionalProperties' => false,
            'properties' => array_fill_keys(array_keys($settings['fields']), ['type' => 'boolean']),
        ];
    }
}
$widgetConfigSchema = [
    'type' => 'object',
    'required' => [
        'name',
        'type',
        'family',
        'theme',
        'colors',
        'fontSize',
        'fields',
        'blocks',
        'background',
    ],
    'additionalProperties' => false,
    'properties' => [
        'name' => ['type' => 'string', 'minLength' => 1, 'maxLength' => 80],
        'type' => ['type' => 'string', 'enum' => array_keys($widgetDesign['types'])],
        'family' => ['type' => 'string', 'enum' => array_keys($widgetDesign['families'])],
        'theme' => ['type' => 'string', 'enum' => ['system', 'light', 'dark']],
        'colors' => [
            'type' => 'object',
            'required' => array_keys($widgetDesign['colors']),
            'additionalProperties' => false,
            'properties' => array_fill_keys(
                array_keys($widgetDesign['colors']),
                ['type' => ['string', 'null'], 'pattern' => '^#[0-9a-fA-F]{6}$']
            ),
        ],
        'fontSize' => ['type' => 'integer', 'minimum' => 10, 'maximum' => 22],
        'fields' => ['type' => 'object', 'additionalProperties' => false, 'properties' => $widgetFields],
        'blocks' => [
            'type' => 'array',
            'uniqueItems' => true,
            'items' => ['type' => 'string', 'enum' => array_keys($widgetFields)],
        ],
        'background' => [
            'type' => ['object', 'null'],
            'properties' => [
                'version' => ['type' => 'string', 'format' => 'uuid'],
                'mime' => ['enum' => ['image/jpeg', 'image/png', 'image/webp']],
                'bytes' => ['type' => 'integer', 'minimum' => 1],
                'sha256' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
                'focusX' => ['type' => 'number', 'minimum' => 0, 'maximum' => 1],
                'focusY' => ['type' => 'number', 'minimum' => 0, 'maximum' => 1],
                'overlay' => ['type' => 'number', 'minimum' => 0, 'maximum' => 0.75],
                'overlayMode' => ['enum' => ['dark', 'light']],
            ],
            'additionalProperties' => false,
        ],
    ],
];
$widgetInputs = [
    '/api/v1/widgets' => [
        'post' => [
            'type' => 'object',
            'required' => ['config'],
            'properties' => ['config' => $widgetConfigSchema],
        ],
    ],
    '/api/v1/widgets/{id}' => [
        'patch' => [
            'type' => 'object',
            'required' => ['revision', 'config'],
            'properties' => [
                'revision' => ['type' => 'integer', 'minimum' => 1],
                'config' => $widgetConfigSchema,
            ],
        ],
    ],
    '/api/v1/widgets/preview' => [
        'post' => [
            'type' => 'object',
            'required' => ['config'],
            'properties' => ['config' => $widgetConfigSchema],
        ],
    ],
    '/api/v1/widgets/{id}/duplicate' => ['post' => ['type' => 'object', 'properties' => ['name' => ['type' => 'string', 'maxLength' => 80]]]],
    '/api/v1/widgets/access' => ['post' => ['type' => 'object', 'properties' => [
        'rotate' => ['type' => 'boolean'],
        'reveal' => ['type' => 'boolean'],
        'previousToken' => ['type' => 'string', 'maxLength' => 46],
    ]]],
];
foreach ($widgetInputs as $widgetPath => $operations) {
    foreach ($operations as $verb => $schema) {
        if (isset($paths[$widgetPath][$verb])) {
            $paths[$widgetPath][$verb]['requestBody'] = ['required' => true, 'content' => ['application/json' => ['schema' => $schema]]];
        }
    }
}
$widgetDataPath = '/api/v1/widgets/data/{id}';
if (isset($paths[$widgetDataPath]['get'])) {
    foreach (
        [
            'X-Widget-Revision' => ['type' => 'integer'],
            'X-Widget-Renderer' => ['type' => 'integer', 'enum' => [2]],
            'X-Widget-Data-Revision' => ['type' => 'string'],
            'X-Widget-Data-Fetched-At' => ['type' => 'integer', 'description' => 'Unix time of the last data check.'],
            'X-Widget-Data-Checked' => ['type' => 'string', 'description' => 'JSON containing the dataChecked Unix times by section. Send {} to request the first partial-mode snapshot.'],
        ] as $header => $schema
    ) {
        $paths[$widgetDataPath]['get']['parameters'][] = ['name' => $header, 'in' => 'header', 'schema' => $schema];
    }
}
$drawBookPath = '/api/v1/draw/books/{id}';
$drawBook = & $paths[$drawBookPath]['get'];
$drawBook['parameters'][] = ['name' => 'verify', 'in' => 'query', 'schema' => ['type' => 'string', 'const' => '1']];
$drawBook['responses']['200']['content']['application/json'] = ['schema' => ['$ref' => '#/components/schemas/Envelope']];
$drawBook['responses']['304'] = ['description' => 'Архив не изменился'];
$paths['/api/v1/draw/books']['get']['responses']['304'] = ['description' => 'Список версий не изменился'];
unset($drawBook);
$drawUpload = & $paths[$drawBookPath . '/upload']['post'];
$drawUpload['description'] = 'Создаёт возобновляемую загрузку архива Draw или PDF. Для purpose=pdf поле expected содержит SHA-256 сохранённого архива. reuseRanges=true разрешает копирование диапазонов версии expected для этой загрузки.';
$drawUpload['requestBody']['content']['application/json']['schema'] = [
    'type' => 'object',
    'required' => ['stamp', 'size', 'sha256'],
    'properties' => [
        'stamp' => ['type' => 'string', 'format' => 'uuid'],
        'expected' => ['type' => 'string'],
        'size' => ['type' => 'integer', 'minimum' => 1],
        'sha256' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
        'purpose' => ['type' => 'string', 'enum' => ['server', 'pdf']],
    ],
];
unset($drawUpload);
$drawChunk = & $paths['/api/v1/draw/uploads/{id}']['put'];
$drawChunk['description'] = 'Принимает не более 512 КиБ. Повтор части проверяется по диапазону и содержимому. При X-Draw-Source-Offset сервер берёт диапазон той же длины из подтверждённой версии expected и сверяет его SHA-256.';
$drawChunk['parameters'] = array_values(
    array_filter(
        $drawChunk['parameters'],
        static fn(array $parameter): bool => $parameter['name'] !== 'Idempotency-Key'
    )
);
$drawChunk['parameters'][] = [
    'name' => 'Content-Range',
    'in' => 'header',
    'required' => true,
    'schema' => ['type' => 'string'],
];
$drawChunk['parameters'][] = [
    'name' => 'X-Chunk-SHA256',
    'in' => 'header',
    'required' => true,
    'schema' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
];
$drawChunk['parameters'][] = [
    'name' => 'X-Draw-Source-Offset',
    'in' => 'header',
    'description' => 'Смещение в базовом архиве в байтах. Для копирования диапазона оставьте тело запроса пустым.',
    'schema' => ['type' => 'string', 'pattern' => '^(0|[1-9][0-9]{0,15})$'],
];
$drawChunk['requestBody'] = [
    'required' => false,
    'content' => ['application/octet-stream' => ['schema' => ['type' => 'string', 'format' => 'binary']]],
];
$drawChunk['responses']['410'] = ['description' => 'Истёк срок временной загрузки'];
unset($drawChunk);
$archiveFields = [
    'stamp' => ['type' => 'string', 'format' => 'uuid'],
    'expected' => ['type' => 'string'],
    'upload' => ['type' => 'string', 'format' => 'uuid'],
    'revision' => ['type' => 'integer', 'minimum' => 1],
    'purged' => ['type' => 'string', 'enum' => ['0', '1']],
];
foreach ([$drawBookPath, $drawBookPath . '/repair'] as $path) {
    $paths[$path]['post']['requestBody'] = [
        'required' => true,
        'content' => [
            'application/json' => ['schema' => ['type' => 'object', 'required' => ['stamp'], 'properties' => $archiveFields]],
            'multipart/form-data' => [
                'schema' => [
                    'type' => 'object',
                    'required' => ['stamp'],
                    'properties' => $archiveFields + ['file' => ['type' => 'string', 'format' => 'binary']],
                ],
            ],
        ],
    ];
}
$drawPdf = & $paths[$drawBookPath . '/pdf']['post'];
$drawPdf['description'] = 'Проверяет готовность временной загрузки PDF той же версии архива. pdfStaged подтверждает приём файла, pdfReady — структурную проверку планировщиком. Состояние копии в Google Drive возвращает GET /api/v1/draw/drive/backup.';
$drawPdf['requestBody'] = [
    'required' => true,
    'content' => [
        'application/json' => [
            'schema' => [
                'type' => 'object',
                'required' => ['stamp'],
                'properties' => [
                    'stamp' => ['type' => 'string', 'format' => 'uuid'],
                    'upload' => ['type' => 'string', 'format' => 'uuid'],
                ],
            ],
        ],
    ],
];
unset($drawPdf);
$backup = & $paths['/api/v1/draw/drive/backup']['post'];
$backup['description'] = 'Передаёт версии сохранённых тетрадей планировщику. Планировщик отправляет архив, затем PDF и Markdown-историю той же версии.';
$paths['/api/v1/draw/drive/backup']['get']['description'] = 'Состояние резервирования. archiveStamp подтверждает отдельный архив, completedStamp — архив, PDF и историю одной версии.';
$paths['/api/v1/draw/drive/index']['get']['description'] = 'Индекс архивов Google Drive. archiveInPlace указывает на папку тетради внутри Draw, historyConfirmed подтверждает полный комплект текущей версии.';
$paths['/api/v1/draw/drive/content']['get']['parameters'][] = [
    'name' => 'file',
    'in' => 'query',
    'description' => 'fileId из индекса Draw. Определяет точную копию для восстановления.',
    'schema' => ['type' => 'string', 'pattern' => '^[A-Za-z0-9_-]{1,160}$'],
];
$backup['requestBody']['content']['application/json']['schema'] = [
    'type' => 'object',
    'required' => ['items'],
    'properties' => [
        'manual' => ['type' => 'boolean'],
        'account' => ['type' => 'string', 'pattern' => '^[a-f0-9]{64}$'],
        'items' => [
            'type' => 'array',
            'maxItems' => 100,
            'items' => [
                'type' => 'object',
                'required' => ['book', 'stamp'],
                'properties' => [
                    'book' => ['type' => 'string', 'format' => 'uuid'],
                    'stamp' => ['type' => 'string', 'format' => 'uuid'],
                    'expected' => ['type' => 'string', 'pattern' => '^[0-9]{0,24}$'],
                    'refresh' => ['type' => 'boolean'],
                ],
            ],
        ],
    ],
];
unset($backup, $archiveFields);
$mailboxSchema = [
    'type' => 'string',
    'pattern' => '^[a-f0-9]{64}$',
    'description' => 'Непрозрачный идентификатор ящика из GET /api/v1/mail.',
];
$paths['/api/v1/mail']['get']['responses']['200']['content']['application/json']['schema'] = [
    'allOf' => [
        ['$ref' => '#/components/schemas/Envelope'],
        [
            'type' => 'object',
            'properties' => [
                'data' => [
                    'type' => 'object',
                    'required' => ['available', 'connected', 'mailbox'],
                    'properties' => [
                        'available' => ['type' => 'boolean'],
                        'connected' => ['type' => 'boolean'],
                        'mailbox' => [
                            'type' => ['string', 'null'],
                            'pattern' => $mailboxSchema['pattern'],
                            'description' => 'Идентификатор ящика текущего подключения или null при отсутствии подключения.',
                        ],
                    ],
                ],
            ],
        ],
    ],
];
foreach (['/inbox', '/drafts', '/drafts/{id}'] as $path) {
    $paths['/api/v1/mail' . $path]['get']['parameters'][] = ['name' => 'mailbox', 'in' => 'query', 'schema' => $mailboxSchema];
}
foreach (
    [
        '/sync' => ['post'],
        '/drafts/{id}' => ['post', 'delete'],
        '/send' => ['post'],
        '/message/flags' => ['patch'],
        '/message/visibility' => ['patch'],
    ] as $path => $methods
) {
    foreach ($methods as $method) {
        $content = & $paths['/api/v1/mail' . $path][$method]['requestBody']['content'];
        foreach (array_keys($content) as $type) {
            $content[$type]['schema']['properties']['mailbox'] = $mailboxSchema;
        }
        unset($content);
    }
}
// Дополнительные представления не изменяют исходный контракт без параметров.
foreach ([
    'privacy/export' => ['download' => ['1']],
    'grades' => ['view' => ['cards'], 'fresh' => ['1']],
    'rating' => ['view' => ['cards'], 'fresh' => ['1']],
    'attendance' => ['view' => ['cards'], 'fresh' => ['1']],
    'settings' => ['view' => ['account'], 'preferences' => ['0', '1']],
    'homework' => ['view' => ['cards', 'offline']],
    'library' => ['view' => ['cards', 'picker', 'directory'], 'mine' => ['1']],
    'notifications' => ['counts' => ['1'], 'journal' => ['1']],
    'session' => ['journal' => ['defer']],
    'notifications/unread' => ['journal' => ['1']],
    'market/listings' => ['favorites' => ['1']],
    'market/home' => ['include' => ['catalog'], 'categories' => ['0', '1']],
    'mail/inbox' => ['scan' => ['1'], 'after' => null],
] as $route => $fields) {
    $operation = & $paths['/api/v1/' . $route]['get'];
    foreach ($fields as $name => $values) {
        if (in_array($name, array_column($operation['parameters'] ?? [], 'name'), true)) continue;
        $operation['parameters'][] = [
            'in' => 'query', 'name' => $name,
            ...($name === 'fresh' ? ['description' => 'Запрашивает актуальные данные у БАРС. Ограничение для каждого ресурса — один запрос за 30 секунд. При временной недоступности возможен ответ со старым снимком и details.stale.'] : []),
            'schema' => $values ? ['type' => 'string', 'enum' => $values] : ['type' => 'string', 'maxLength' => 48],
        ];
    }
    unset($operation);
}
$paths['/api/v1/homework']['get']['parameters'][] = [
    'in' => 'query', 'name' => 'q', 'schema' => ['type' => 'string', 'maxLength' => 100],
];
foreach ($paths['/api/v1/market/listings']['get']['parameters'] as $filter) {
    if ($filter['in'] === 'query') $paths['/api/v1/market/home']['get']['parameters'][] = $filter;
}
$gradesSchema = [
    'type' => 'object', 'required' => ['items', 'source', 'observedAt'],
    'properties' => [
        'items' => ['type' => 'array', 'items' => ['type' => 'object']],
        'source' => ['type' => 'string'],
        'observedAt' => ['type' => ['string', 'null']],
        'details' => ['type' => 'object'],
    ],
];
foreach ([
    'grades' => $gradesSchema,
    'grades/auto' => [
        'type' => 'object', 'required' => ['confirmed', 'decision', 'actualStatus'],
        'properties' => [
            'confirmed' => ['type' => 'boolean'], 'decision' => ['enum' => ['accept', 'decline']],
            'actualStatus' => ['enum' => ['accepted', 'declined']],
            'grades' => $gradesSchema,
        ],
    ],
    'session' => [
        'type' => 'object', 'required' => ['user', 'csrf'],
        'properties' => [
            'user' => ['type' => ['object', 'null']],
            'csrf' => ['type' => ['string', 'null']],
            'settings' => ['type' => 'object'],
        ],
    ],
    'sync/refresh' => [
        'type' => 'object', 'required' => ['status', 'message'],
        'properties' => [
            'status' => ['type' => 'string', 'enum' => ['connected', 'stale', 'BLOCKED_EXTERNAL']],
            'message' => ['type' => 'string'],
            'grades' => $gradesSchema,
        ],
    ],
] as $route => $dataSchema) {
    $method = in_array($route, ['sync/refresh', 'grades/auto'], true) ? 'post' : 'get';
    $paths['/api/v1/' . $route][$method]['responses']['200']['content']['application/json']['schema'] = [
        'allOf' => [
            ['$ref' => '#/components/schemas/Envelope'],
            ['type' => 'object', 'properties' => ['data' => $dataSchema]],
        ],
    ];
}
$export = & $paths['/api/v1/privacy/export']['get'];
$export['description'] = 'При download=1 возвращается файл JSON с данными текущего пользователя без оболочки ответа.';
$export['responses']['200']['content']['application/json']['schema'] = [
    'oneOf' => [
        ['$ref' => '#/components/schemas/Envelope'],
        ['type' => 'object', 'required' => ['format', 'version', 'exportedAt'],
         'properties' => ['format' => ['const' => 'studpulse-personal-export'], 'version' => ['const' => 1]]],
    ],
];
unset($export);
$paths['/api/v1/mail/inbox']['get']['description'] = 'Поиск по заголовкам ограничен 400 письмами за запрос. Параметр scan=1 поддерживается для совместимости. Передайте nextScan как after для продолжения с теми же фильтрами, в том числе после пустой порции.';
$paths['/api/v1/notifications']['get']['description'] = 'Ответ содержит categories и destination. Для расписания и журнала ссылка передаёт московскую дату, если она известна. При counts=1 поле unread содержит счётчики и последние уведомления.';
$paths['/api/v1/market/home']['get']['description'] = 'При include=catalog возвращает также catalog с фильтрами и пагинацией /market/listings. При categories=0 справочник не включается.';
$paths['/api/v1/sync/refresh']['post']['requestBody']['content']['application/json']['schema'] = [
    'type' => 'object', 'properties' => ['view' => ['type' => 'string', 'enum' => ['cards']]],
];
$paths['/api/v1/sync/refresh']['post']['description'] = 'При view=cards успешное обновление возвращает grades. Повторная квитанция может не содержать ведомость.';
$paths['/api/v1/mail/sync']['post']['requestBody']['content']['application/json']['schema']['properties'] += [
    'automatic' => ['type' => 'boolean'], 'checked' => ['type' => ['string', 'null']],
];
echo json_encode(
    [
        'openapi' => '3.1.0',
        'info' => [
            'title' => 'StudPulse API',
            'version' => '134',
            'description' => 'StudPulse API. Вход, двухфакторная аутентификация, профили студентов и оценки БАРС. '
                . 'Сервер проверяет личные и групповые права. Draw сохраняет изменения в IndexedDB и синхронизирует их при восстановлении связи. '
                . 'Первый экспорт PDF возможен офлайн после фонового кеширования ресурсов Draw. '
                . 'Для отправки резервных копий в Google Drive нужны сеть и подключённый аккаунт.',
        ],
        'servers' => [['url' => '/']],
        'paths' => $paths,
        'components' => [
            'securitySchemes' => [
                'cookieAuth' => ['type' => 'apiKey', 'in' => 'cookie', 'name' => 'sp_session'],
                'bearerAuth' => ['type' => 'http', 'scheme' => 'bearer'],
            ],
            'schemas' => $schemas,
        ],
    ],
    JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR
);
