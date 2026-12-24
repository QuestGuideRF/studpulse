<?php
declare(strict_types=1);

// The NTB browser contract is separate from bearer-token operations.
(static function (array &$paths, array &$schemas, array $errors): void {
    $str = ['type' => 'string'];
    $flag = ['type' => 'boolean'];
    $num = ['type' => ['integer', 'null'], 'minimum' => 0];
    $maybe = ['type' => ['string', 'null']];
    $id = $str + ['pattern' => '^[1-9][0-9]{0,11}$'];
    $obj = static fn(array $p, array $required = []) => ['type' => 'object', 'properties' => $p, 'required' => $required];
    $list = static fn(array $items) => ['type' => 'array', 'items' => $items];
    $enum = static fn(string ...$values) => ['type' => 'string', 'enum' => $values];
    $ref = static fn(string $name) => ['$ref' => '#/components/schemas/Ntb' . $name];
    $schemas['NtbBook'] = $obj([
        'id' => $id, 'title' => $str, 'author' => $str, 'year' => $str, 'type' => $str, 'publisher' => $str,
        'isbn' => $str, 'shelf' => $str, 'doc' => $maybe, 'linked' => $flag, 'total' => $num, 'available' => $num,
        'checkedAt' => $str, 'stale' => $flag,
    ], ['id', 'title']);
    $marks = $obj(['page' => $num, 'marks' => ['type' => ['object', 'array'], 'additionalProperties' => $str]]);
    $schemas['NtbSelection'] = $obj($marks['properties'] + [
        'id' => $id, 'title' => $str, 'author' => $str, 'year' => $str, 'doc' => $maybe,
        'previousDocs' => ['type' => ['object', 'array'], 'additionalProperties' => $marks],
        'unavailable' => $flag, 'revision' => $str,
    ], ['id']);
    $schemas['NtbStock'] = $obj([
        'branch' => $str, 'fund' => $str, 'department' => $num, 'total' => $num, 'reserve' => $num, 'issue' => $num,
        'order' => ['anyOf' => [['type' => 'null'], $obj(['branch' => $str, 'fund' => $str])]],
    ]);
    $schemas['NtbEvent'] = $obj([
        'kind' => $enum('currentLoan', 'currentOrder', 'pastLoan', 'pastOrder'), 'id' => $maybe,
        'source' => $str, 'title' => $str, 'author' => $str, 'status' => $str, 'place' => $str,
        'issuedAt' => $maybe, 'returnedAt' => $maybe, 'dueAt' => $maybe, 'days' => ['type' => ['integer', 'null']],
        'dates' => ['type' => ['object', 'array'], 'additionalProperties' => $str],
    ], ['kind', 'title']);
    $schemas['NtbSection'] = $obj([
        'state' => $enum('ok', 'empty', 'partial', 'unavailable', 'format'),
        'items' => $list($ref('Event')), 'skipped' => $num,
    ], ['state', 'items']);
    $schemas['NtbStatus'] = $obj([
        'state' => $enum('login', 'connected', 'disabled', 'bars_required'), 'csrf' => $str, 'revision' => $maybe,
        'hasSavedTicket' => $flag, 'canSave' => $flag, 'generation' => $maybe, 'canResume' => $flag, 'canAutoResume' => $flag,
        'needsDisconnect' => $flag, 'requiresPassword' => $flag, 'remindersAllowed' => $flag,
    ], ['state', 'csrf']);
    $events = ['anyOf' => [$list($ref('Event')), ['type' => 'null']]];
    $schemas['NtbSnapshot'] = $obj([
        'state' => $enum('connected'), 'generation' => $str, 'observedAt' => $str, 'today' => $str,
        'sections' => $obj(['loans' => $ref('Section'), 'orders' => $ref('Section')]),
        'loans' => $events, 'orders' => $events, 'history' => ['type' => ['object', 'null']],
        'hasSavedTicket' => $flag, 'debt' => $maybe, 'reminders' => $flag,
    ], ['generation']);
    $schemas['NtbQuery'] = $obj([
        'conditions' => $list($obj(['field' => $str, 'value' => $str + ['maxLength' => 180],
            'oper' => $enum('AND', 'OR', 'NOT')], ['value', 'field'])) + ['minItems' => 1, 'maxItems' => 5],
        'electronic' => $flag, 'type' => $str, 'branch' => $str, 'start' => $str, 'end' => $str,
    ], ['conditions']);
    $schemas['NtbChange'] = $obj([
        'id' => $id, 'action' => $enum('save', 'remove', 'document', 'mark', 'position', 'unmark'),
        'view' => $enum('record'), 'revision' => $maybe, 'title' => $str, 'author' => $str,
        'doc' => $maybe, 'year' => $str, 'page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 99999],
        'label' => $str + ['maxLength' => 80],
    ], ['id', 'action']) + ['dependentRequired' => ['view' => ['revision']]];
    $switch = $enum('1');
    $schemas['NtbForm'] = $obj([
        'action' => $enum('connect', 'resume', 'replace', 'disconnect', 'forget'),
        'csrf' => $str, 'revision' => $str, 'ticket' => $str + ['writeOnly' => true],
        'opacPassword' => $str + ['writeOnly' => true, 'format' => 'password'],
        'confirmReplace' => $switch, 'confirmForget' => $switch, 'automatic' => $switch,
        'remember' => $switch, 'reminders' => $switch,
    ], ['csrf']);
    $bookList = $list($ref('Book'));
    $stocks = $list($ref('Stock'));
    $saved = $list($ref('Selection'));
    $routes = [
        ['options', 'get', 'Поля, типы и фонды поиска', [], $obj(['fields' => ['type' => 'object'],
            'types' => ['type' => 'object'], 'branches' => ['type' => 'object']])],
        ['search', 'post', 'Поиск без записи. Без view возвращается массив.', ['view' => $enum('summary')],
            ['anyOf' => [$bookList, $obj(['items' => $bookList, 'state' => $enum('ok','partial','empty'),
                'skipped' => $num, 'unsupportedSources' => $num, 'conflicts' => $num, 'limited' => $flag])]]],
        ['book', 'get', 'Карточка. metadata исключает остатки по фондам.', ['id' => $id, 'view' => $enum('metadata')], $ref('Book')],
        ['copies', 'get', 'Наличие. Перед заказом обязателен fresh=1.', ['id' => $id, 'view' => $enum('stock'), 'fresh' => $switch],
            ['anyOf' => [$stocks, $obj(['items' => $stocks, 'checkedAt' => $str, 'stale' => $flag])]]],
        ['info', 'get', 'Отделы и расписание по Москве', ['part' => $enum('units','hours')], $obj([
            'units' => $list($obj(['id' => $num, 'name' => $str, 'phone' => $str, 'hours' => $str,
                'open' => ['type' => ['boolean', 'null']]])), 'time' => $str, 'statuses' => ['type' => 'object'],
            'checkedAt' => $str, 'exception' => $maybe, 'stale' => $flag, 'partial' => $flag])],
        ['selections', 'get', 'Свои книги или одна запись по id', ['view' => $enum('list'), 'id' => $id],
            ['anyOf' => [$saved, $obj(['items' => $saved, 'partial' => $flag], ['items']),
                $obj(['book' => ['anyOf' => [$ref('Selection'), ['type' => 'null']]]], ['book'])]]],
        ['selections', 'post', 'Изменение с проверкой ревизии для view=record', [], $obj([
            'saved' => $flag, 'id' => $id, 'action' => $str, 'removed' => $flag, 'revision' => $maybe])],
        ['connection', 'get', 'Состояние без входа в OPAC', [], $ref('Status')],
        ['reader', 'get', 'Текущие выдачи и заказы. Без part включается архив.', ['part' => $enum('current')],
            ['anyOf' => [$ref('Snapshot'), $ref('Status')]]],
        ['history', 'get', 'Архив после проверки владельца. Сверяйте generation.', ['view' => $enum('events')], $ref('Snapshot')],
        ['connect', 'post', 'Управление билетом. Замена и удаление требуют недавнего входа и подтверждения.',
            [], $obj(['connected' => $flag, 'generation' => $str, 'current' => $ref('Snapshot')])],
    ];
    foreach ($routes as [$resource, $method, $summary, $query, $data]) {
        $form = $resource === 'connect';
        $path = ($form ? '' : '/api/v1') . '/ntb/' . $resource;
        $params = [];
        foreach ($query as $name => $schema) {
            $params[] = ['name' => $name, 'in' => 'query', 'schema' => $schema,
                'required' => $name === 'id' && $resource !== 'selections'];
        }
        $headers = $form ? [] : ['X-NTB-Owner'];
        if ($method === 'post') {
            $headers[] = 'Origin';
            if (!$form) $headers[] = 'X-CSRF-Token';
            if ($resource === 'selections') $headers[] = 'Idempotency-Key';
        }
        foreach ($headers as $name) {
            $params[] = ['name' => $name, 'in' => 'header', 'required' => true, 'schema' => $str];
        }
        $op = ['tags' => ['НТБ МЭИ'], 'summary' => $summary, 'security' => [['cookieAuth' => []]], 'parameters' => $params,
            'responses' => ['200' => ['description' => 'Успех', 'content' => ['application/json' => ['schema' =>
                $obj(['data' => $data, 'error' => ['type' => 'null'], 'meta' => $obj(['correlationId' => $str])])]]]]];
        if ($method === 'post') {
            $mime = $form ? 'application/x-www-form-urlencoded' : 'application/json';
            $op['requestBody'] = ['required' => true, 'content' => [$mime => ['schema' =>
                $ref($form ? 'Form' : ($resource === 'search' ? 'Query' : 'Change'))]]];
        }
        if ($form) $op['responses']['303'] = ['description' => 'Переход в библиотеку после отправки HTML-формы'];
        foreach ($errors as $code => $description) {
            if (in_array($code, [400, 401, 403, 409, 422, 429, 502, 503], true)) {
                $op['responses'][$code] = ['description' => $description, 'content' => ['application/json' =>
                    ['schema' => ['$ref' => '#/components/schemas/Envelope']]]];
            }
        }
        $op['description'] = 'Только сессия браузера. Ошибки NTB_OWNER, NTB_LOGIN, NTB_READER_MISMATCH, NTB_FORMAT, '
            . 'NTB_TIMEOUT, NTB_SOURCE, NTB_SCHEMA, NTB_SELECTION_CHANGED, NTB_CONNECTION_CHANGED. Для 429 учитывайте details.scope и retryAfter.';
        $paths[$path][$method] = $op;
    }
    $paths['/ntb/connect']['get'] = ['summary' => 'Страница управления билетом', 'security' => [['cookieAuth' => []]],
        'parameters' => [['name' => 'action', 'in' => 'query', 'schema' => $enum('replace')]],
        'responses' => ['200' => ['description' => 'HTML-форма с CSRF и версией состояния']]];
})($paths, $schemas, $errors);
