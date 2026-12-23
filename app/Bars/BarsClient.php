<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Http\ApiError;
/**
 * HTTP-клиент БАРС. Ведёт cookie-сессию, обрабатывает вход и получает данные в формате, который отдаёт
 * университетская система.
 */
final class BarsClient
{
    private const ORIGIN = 'https://bars.mpei.ru';
    private const STUDENTS = '/bars_web/ST/Student/ListStudent';
    private \CurlHandle $curl;
    public function __construct(array $cookies = [], private ?float $deadline = null)
    {
        if (!extension_loaded('curl') || !extension_loaded('dom')) {
            throw new ApiError(503, 'BARS_CONFIGURATION', 'На сервере нужны расширения PHP curl и dom.');
        }
        $this->curl = curl_init();
        curl_setopt_array(
            $this->curl,
            [
                CURLOPT_COOKIEFILE => '',
                CURLOPT_RETURNTRANSFER => false,
                CURLOPT_CONNECTTIMEOUT => 10,
                CURLOPT_TIMEOUT => 25,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_USERAGENT => 'StudPulse/1.0',
                CURLOPT_ENCODING => '',
            ]
        );
        foreach ($cookies as $cookie) {
            if (is_string($cookie) && strlen($cookie) < 8192) {
                curl_setopt($this->curl, CURLOPT_COOKIELIST, $cookie);
            }
        }
    }
    public function cookies(): array
    {
        return curl_getinfo($this->curl, CURLINFO_COOKIELIST) ?: [];
    }
    /**
     * Начинает вход и сохраняет состояние, необходимое для следующих шагов БАРС, включая подтверждение
     * через внешний способ входа.
     */
    public function login(string $login, #[\SensitiveParameter] string $password): array
    {
        $response = $this->request('/bars_web/', ['Account' => $login, 'Password' => $password, 'RememberMe' => true]);
        $state = BarsHtml::authState($response['html']);
        if ($state['stage'] === 'password') {
            throw new ApiError(401, 'BARS_CREDENTIALS', 'Проверьте логин и пароль МЭИ.');
        }
        return $this->resolveLogin($response, $state);
    }
    private function resolveLogin(array $response, array $state): array
    {
        if ($state['stage'] === 'two_factor') {
            return $this->challenge($state);
        }
        if ($state['stage'] === 'profiles') {
            return ['stage' => 'profiles', 'profiles' => BarsHtml::profiles($response['html'])];
        }
        return $this->profileList(true);
    }
    private function challenge(array $state): array
    {
        if ($state['provider'] !== null) {
            return $state;
        }
        $page = $this->request('/bars_web/');
        $full = BarsHtml::authState($page['html']);
        if ($full['stage'] === 'two_factor' && $full['provider'] !== null) {
            return $full;
        }
        return $state;
    }
    public function sendCode(string $provider): string
    {
        if (!in_array($provider, ['1', '2', '3'], true)) {
            throw new ApiError(422, 'BARS_PROVIDER', 'Неизвестный способ получения кода.');
        }
        $response = $this->request('/bars_web/Auth/JSON_SendAF2_Code?tid=' . rawurlencode($provider) . '&_=' . (int) (microtime(true) * 1000));
        $data = json_decode($response['html'], true);
        $success = is_array($data) && (array_change_key_case($data, CASE_LOWER)['success'] ?? null) === true;
        if (!$success) {
            throw new ApiError(
                502,
                'BARS_CODE_SEND',
                'БАРС не подтвердил отправку кода. Повторите попытку через 30 секунд.'
            );
        }
        $lower = array_change_key_case($data, CASE_LOWER);
        $actual = $lower['tid'] ?? $lower['providerid'] ?? $provider;
        return is_scalar($actual) && in_array((string) $actual, ['1', '2', '3'], true) ? (string) $actual : $provider;
    }
    public function submitCode(string $login, #[\SensitiveParameter] string $code): array
    {
        $response = $this->request(
            '/bars_web/Auth/LoginCode',
            ['Account' => $login, 'AF2_Code' => $code, 'RememberMe' => true]
        );
        if (mb_stripos($response['html'], 'Некорректный код подтверждения') !== false) {
            throw new ApiError(422, 'BARS_CODE_INVALID', 'Неверный код подтверждения.');
        }
        $state = BarsHtml::authState($response['html']);
        if ($state['stage'] === 'password') {
            throw new ApiError(410, 'BARS_LOGIN_EXPIRED', 'Время входа истекло. Введите логин и пароль ещё раз.');
        }
        if (mb_stripos($response['html'], 'запрещён') !== false) {
            throw new ApiError(403, 'BARS_ACCESS_DENIED', 'БАРС отклонил вход.');
        }
        $result = $this->resolveLogin($response, $state);
        if ($result['stage'] === 'two_factor') {
            throw new ApiError(
                422,
                'BARS_CODE_INVALID',
                'БАРС пока не подтвердил код. Проверьте код или запросите новый.'
            );
        }
        return $result['profiles'];
    }
    public function profiles(): array
    {
        return $this->profileList(false)['profiles'];
    }
    /** Повторяем только чтение списка после промежуточного меню, никогда не POST входа. */
    private function profileList(bool $login): array
    {
        $retried = false;
        do {
            $response = $this->request(self::STUDENTS, timeout: $retried ? 6 : 30);
            $xpath = BarsHtml::document($response['html']);
            $stage = BarsHtml::authState($response['html'], $xpath);
            if ($stage['stage'] === 'two_factor' || $stage['stage'] === 'password') {
                if (!$login) {
                    throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Подтвердите вход в БАРС заново.');
                }
                if ($stage['stage'] === 'two_factor') {
                    return $this->challenge($stage);
                }
                throw new ApiError(
                    401,
                    'BARS_SESSION_NOT_ESTABLISHED',
                    'БАРС вернул страницу логина после проверки пароля. Университетская сессия не создана.'
                );
            }
            $path = rtrim((string) parse_url($response['url'], PHP_URL_PATH), '/');
            $page = match (strtolower($path)) {
                strtolower(self::STUDENTS) => 'students',
                '/bars_web/auth/menu' => 'menu',
                '/bars_web' => 'home',
                default => 'other',
            };
            if ($stage['stage'] === 'profiles' || $page === 'students') {
                try {
                    return ['stage' => 'profiles', 'profiles' => BarsHtml::profiles($xpath)];
                } catch (ApiError $error) {
                    if ($error->errorCode !== 'BARS_PROFILE_FORMAT') {
                        throw $error;
                    }
                }
            }
            $menuLink = $xpath->query('//a[starts-with(@href,"' . self::STUDENTS . '")]')->length > 0;
            if ($retried || ($page !== 'menu' && !$menuLink)) {
                break;
            }
            $retried = true;
        } while (true);
        throw new ApiError(
            502,
            $login ? 'BARS_AUTH_FORMAT' : 'BARS_PROFILE_FORMAT',
            $page === 'menu' ? 'БАРС открыл меню вместо списка студентов. Проверьте раздел «Студенты» в БАРС и повторите вход.'
                : 'Не удалось прочитать список студентов БАРС. Повторите вход позже.',
            logContext: [
                'phase' => $login ? 'login' : 'profile_check',
                'page' => $page,
                'bytes' => strlen($response['html']),
                'tables' => $xpath->query('//table')->length,
                'profileTable' => $stage['stage'] === 'profiles',
                'menuLink' => $menuLink,
                'retried' => $retried,
            ],
        );
    }
    public function registerAttendanceQr(#[\SensitiveParameter] array $link): array
    {
        $response = $this->request($link['path'], timeout: 8);
        $confirmation = BarsQr::confirmation($response['html'], $link['id']);
        if (
            $confirmation === null
            || strcasecmp((string) parse_url($response['url'], PHP_URL_PATH), BarsQr::PATH) !== 0
        ) {
            throw new ApiError(
                502,
                'BARS_QR_UNCONFIRMED',
                'БАРС не подтвердил участие. Проверьте раздел «QR-регистрации» в профиле БАРС.'
            );
        }
        return $confirmation;
    }
    public function gradebook(
        string $studentId,
        ?array &$forms = null,
        ?string $priority = null,
        array $recheck = [],
    ): array
    {
        $xpath = $this->studyPage($studentId);
        $result = BarsHtml::gradebook($xpath, $studentId, $sheets, $recheck);
        $result['links'] = BarsSections::links($xpath, $studentId);
        $forms = [];
        // При записи сначала проверяем только выбранную ведомость. Сбой дополнительного
        // чтения не должен лишать студента оценок по другим предметам.
        $until = min($this->deadline ?? INF, microtime(true) + 6);
        foreach ($result['subjects'] as &$subject) {
            $course = $subject['id'];
            if (!isset($sheets[$course]) || $priority !== null && $priority !== $course) {
                continue;
            }
            $remaining = (int) ($until - microtime(true));
            if ($remaining < 1) {
                break;
            }
            try {
                $form = $this->examModal($studentId, $course, $sheets[$course], min(4, $remaining));
            } catch (ApiError $error) {
                if ($priority === $course && $error->status === 429) {
                    throw $error;
                }
                break;
            }
            if ($form && (!isset($form['fields']) || $subject['exam_auto']['status'] === 'notice')) {
                $subject['exam_auto'] = $form['public'];
                if (isset($form['fields'])) {
                    $forms[$course] = $form;
                }
            }
        }
        unset($subject);
        return $result;
    }
    public function examModal(string $studentId, string $course, string $sheet, int $timeout = 5): ?array
    {
        $path = BarsExamAuto::path($sheet);
        $response = $this->request($path, timeout: $timeout, referer: self::studyPath($studentId));
        if ($response['url'] !== self::ORIGIN . $path) {
            return null;
        }
        return BarsExamAuto::modal(BarsHtml::document($response['html']), $course, $sheet);
    }
    public function submitExamAuto(string $studentId, #[\SensitiveParameter] array $form, string $decision): void
    {
        $this->request(
            BarsExamAuto::path($form['sheet']), BarsExamAuto::submission($form, $decision),
            timeout: 8, referer: self::studyPath($studentId), nativeForm: true
        );
    }
    public function navigation(string $studentId): array
    {
        $xpath = $this->studyPage($studentId);
        return [
            'links' => BarsSections::links($xpath, $studentId),
            'profile' => BarsHtml::profileFields($xpath),
        ];
    }
    private function studyPage(string $studentId): \DOMXPath
    {
        return $this->studentPage(self::studyPath($studentId), $studentId);
    }
    private static function studyPath(string $studentId): string
    {
        return '/bars_web/ST_Study/Main/Main?studentID=' . rawurlencode($studentId);
    }
    public function section(string $path, string $studentId, bool $gradeHints = false): array
    {
        $xpath = $this->studentPage($path, $studentId);
        return [
            'blocks' => BarsSections::blocks($xpath, $gradeHints),
            'links' => BarsSections::links($xpath, $studentId),
            'ratings' => BarsHtml::ratings($xpath),
            'semester' => BarsHtml::semester($xpath),
        ];
    }
    public function journalAccess(string $code, string $login, array $period): array
    {
        try {
            $group = BarsJournal::group($this->journalPage(BarsJournal::GROUPS), $code);
            if ($group === null) {
                return [];
            }
            $query = '?sgID=' . rawurlencode($group);
            $groupPage = $this->journalPage(BarsJournal::GROUP . $query);
            $headman = BarsJournal::headmanName($groupPage, $code);
            if ($headman !== '') {
                BarsJournal::rememberHeadman($code, $period, $headman);
            }
            $role = BarsJournal::responsibleRole($groupPage, $login, $code);
            if ($role === null) {
                return [];
            }
            $list = $this->journalPage(BarsJournal::JOURNALS . $query);
            $journals = [
                'autumn' => BarsJournal::term($list, $period['academic_year'], 'autumn'),
                'spring' => BarsJournal::term($list, $period['academic_year'], 'spring'),
            ];
            $journal = $journals[$period['season']];
            if ($journal === null) {
                return [];
            }
            $path = BarsJournal::JOURNAL . '?tjID=' . rawurlencode($journal);
            $page = $this->journalPage($path);
            if (!$page->query('//*[@id="Lessons"] | //a[@href="#Lessons" or substring(@href, string-length(@href) - 7) = "#Lessons"]')->length) {
                return [];
            }
            return [
                'role' => $role,
                'code' => $code,
                'externalGroup' => $group,
                'period' => $period,
                'journals' => $journals,
                'url' => self::ORIGIN . $path . '#Lessons',
            ];
        } catch (ApiError $error) {
            if (
                $error->errorCode === 'BARS_JOURNAL_ACCESS'
                || in_array($error->details['upstreamStatus'] ?? 0, [403, 404], true)
            ) {
                return [];
            }
            throw $error;
        }
    }
    public function journalRoster(string $group, bool $includeExternalId = false): array
    {
        return BarsJournal::roster(
            $this->journalPage(BarsJournal::STUDENTS . '?sgID=' . rawurlencode($group)),
            $group,
            $includeExternalId
        );
    }
    public function groupGradeReport(array $scope, array $roster, ?array &$snapshot = null): ?array
    {
        $page = BarsGroupGradeReport::PATH . '?sgName=' . rawurlencode($scope['canonical_code']);
        $snapshot = $this->fetchGroupReport(
            $page,
            $scope,
            static fn(string $body): ?array => BarsGroupGradeReport::parseSnapshot($body, $roster),
            preferComplete: true
        );
        return $snapshot['scores'] ?? null;
    }
    public function groupAttendanceReport(array $scope, array $roster): ?array
    {
        return $this->fetchGroupReport(
            BarsGroupAttendanceReport::PATH,
            $scope,
            static fn(string $body): ?array => BarsGroupAttendanceReport::summaries(
                BarsGroupGradeReport::reportRows($body), $roster, $scope['canonical_code']
            )
        );
    }
    /**
     * Подбирает форму ведомости для проверенной группы и передаёт её ответ парсеру конкретного типа
     * отчёта.
     */
    private function fetchGroupReport(string $pagePath, array $scope, callable $parse, bool $preferComplete = false): ?array
    {
        $group = $scope['canonical_code'];
        $reportPage = (string) parse_url($pagePath, PHP_URL_PATH);
        [$action, $fields] = BarsGroupGradeReport::form($this->journalPage($pagePath), $scope, $reportPage);
        $response = $this->request(
            $action,
            $fields,
            timeout: 10,
            referer: $action,
            multipart: true,
            reportGroup: $group,
            reportPage: $reportPage
        );
        $body = $response['html'];
        $json = json_decode(ltrim($body, "\xEF\xBB\xBF \t\r\n"), true, 16);
        $next = null;
        if (is_array($json) || is_string($json)) {
            $next = BarsGroupGradeReport::responseDownload($json, $group, $reportPage);
            $body = is_array($json) && is_string($json['html'] ?? null) ? $json['html'] : '';
        }
        if ($next === null && $body !== '' && !str_starts_with($body, "PK\x03\x04")) {
            $next = BarsGroupGradeReport::downloadLink(BarsHtml::document($body), $group, $reportPage);
        }
        $downloaded = null;
        if ($next !== null) {
            try {
                $download = $this->request(
                    $next,
                    timeout: 8,
                    referer: $action,
                    reportGroup: $group,
                    reportPage: $reportPage
                );
                $downloaded = $parse($download['html']);
                if ($downloaded !== null && (!$preferComplete || empty($downloaded['incomplete']))) {
                    return $downloaded;
                }
            } catch (ApiError $error) {
                if ($error->errorCode === 'BARS_LOGIN_REQUIRED' || $body === '') {
                    throw $error;
                }
            }
        }
        $inline = $body === '' ? null : $parse($body);
        return $downloaded !== null && ($inline === null || !empty($inline['incomplete'])) ? $downloaded : $inline;
    }
    public function journalPage(string $path, ?string $referer = null): \DOMXPath
    {
        $response = $this->request($path, timeout: 8, referer: $referer);
        $html = $response['html'];
        $page = BarsHtml::document($html);
        $auth = BarsHtml::authState($html, $page);
        parse_str((string) parse_url($path, PHP_URL_QUERY), $expected);
        parse_str((string) parse_url($response['url'], PHP_URL_QUERY), $actual);
        $actual = array_change_key_case($actual);
        $expected = array_change_key_case($expected);
        $matches = array_intersect_key($actual, $expected) == $expected;
        if ($auth['stage'] === 'password' || $auth['stage'] === 'two_factor' && !empty($auth['codeInput'])) {
            throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Сессия БАРС истекла. Войдите заново.');
        }
        if (
            strcasecmp(
                rtrim((string) parse_url($response['url'], PHP_URL_PATH), '/'),
                (string) parse_url($path, PHP_URL_PATH)
            ) !== 0
            || !$matches
        ) {
            throw new ApiError(403, 'BARS_JOURNAL_ACCESS', 'БАРС не открыл журнал для этой сессии.');
        }
        return $page;
    }
    public function journalJson(string $path, string $referer): array
    {
        $response = $this->request($path, timeout: 8, referer: $referer);
        $data = json_decode(ltrim($response['html'], "\xEF\xBB\xBF \t\r\n"), true);
        if (!is_array($data) || $response['url'] !== self::ORIGIN . $path) {
            $auth = BarsHtml::authState($response['html']);
            if ($auth['stage'] === 'password' || $auth['stage'] === 'two_factor' && !empty($auth['codeInput'])) {
                throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Сессия БАРС истекла. Войдите заново.');
            }
            BarsLesson::invalid();
        }
        return $data;
    }
    /**
     * Отправляет форму журнала с реквизитами, выданными БАРС для текущего занятия. Параметр $deleting
     * задаёт режим удаления.
     */
    public function submitJournalLesson(string $path, string $referer, string $journal, array $fields, bool $deleting = false): void
    {
        $unconfirmed = $deleting ? new ApiError(
            502,
            'BARS_DELETE_UNCONFIRMED',
            'БАРС не подтвердил удаление. Обновите журнал и проверьте пару.'
        ) : new ApiError(
            502,
            'BARS_WRITE_UNCONFIRMED',
            'БАРС не подтвердил сохранение. Обновите журнал и проверьте пару перед повтором.'
        );
        try {
            $response = $this->request($path, $fields, timeout: $deleting ? 10 : 15, referer: $referer, multipart: true);
        } catch (ApiError $error) {
            if (in_array($error->details['upstreamStatus'] ?? 0, [401, 403], true)) {
                throw new ApiError(
                    403,
                    'BARS_JOURNAL_ACCESS',
                    'БАРС отклонил доступ к записи. Проверьте права и войдите заново.'
                );
            }
            throw $unconfirmed;
        }
        $data = json_decode(ltrim($response['html'], "\xEF\xBB\xBF \t\r\n"), true);
        if (($data['success'] ?? null) === false) {
            throw new ApiError(
                422,
                'BARS_LESSON_REJECTED',
                $deleting ? 'БАРС отклонил удаление пары.' : 'БАРС отклонил сохранение. Проверьте данные пары и статус согласования.'
            );
        }
        $url = is_string($data['url'] ?? null) ? parse_url($data['url']) : false;
        $query = [];
        if ($url) {
            parse_str($url['query'] ?? '', $query);
            $query = array_change_key_case($query, CASE_LOWER);
        }
        if (
            ($data['success'] ?? null) !== true
            || !$url
            || strcasecmp($url['path'] ?? '', BarsLesson::LIST) !== 0
            || ($url['scheme'] ?? 'https') !== 'https'
            || strcasecmp($url['host'] ?? 'bars.mpei.ru', 'bars.mpei.ru') !== 0
            || ($url['port'] ?? 443) !== 443
            || isset($url['user'])
            || isset($url['pass'])
            || ($query['tjid'] ?? '') !== $journal
        ) {
            throw $unconfirmed;
        }
    }
    private function studentPage(string $href, string $studentId): \DOMXPath
    {
        $path = BarsSections::path($href, $studentId);
        if ($path === null) {
            throw new ApiError(403, 'BARS_SECTION_SCOPE', 'БАРС не предоставил ссылку для открытого профиля.');
        }
        $response = $this->request($path, null, $studentId);
        $xpath = BarsHtml::document($response['html']);
        $auth = BarsHtml::authState($response['html'], $xpath);
        if (
            $auth['stage'] === 'password'
            || $auth['stage'] === 'two_factor' && (!empty($auth['codeInput']) || BarsSections::path($response['url'], $studentId) === null)
        ) {
            throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Сессия БАРС истекла. Войдите заново.');
        }
        return $xpath;
    }
    /**
     * Выполняет запрос в пределах бюджета времени и проверяет адрес каждого перенаправления. Cookie
     * остаются в сессии БАРС, а ограничения внешнего сервиса передаются как штатные ошибки API.
     */
    private function request(
        string $path,
        ?array $body = null,
        ?string $studentId = null,
        int $timeout = 30,
        ?string $referer = null,
        bool $multipart = false,
        ?string $reportGroup = null,
        string $reportPage = BarsGroupGradeReport::PATH,
        bool $nativeForm = false,
    ): array {
        $url = self::ORIGIN . $path;
        $deadline = min(microtime(true) + $timeout, $this->deadline ?? INF);
        $contentType = 'application/json';
        $payload = null;
        if ($body !== null && $multipart) {
            $boundary = 'StudPulse' . bin2hex(random_bytes(18));
            $contentType = 'multipart/form-data; boundary=' . $boundary;
            $payload = '';
            foreach ($body as $name => $values) {
                foreach ((array) $values as $value) {
                    $payload .= "--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n";
                }
            }
            $payload .= "--$boundary--\r\n";
        } elseif ($body !== null && $nativeForm) {
            $contentType = 'application/x-www-form-urlencoded';
            $payload = http_build_query($body, '', '&', PHP_QUERY_RFC1738);
        } elseif ($body !== null) {
            $payload = json_encode($body, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        }
        for ($redirectCount = 0; $redirectCount < 6; ++$redirectCount) {
            $remaining = (int) (($deadline - microtime(true)) * 1000);
            if ($remaining <= 0) {
                throw new ApiError(502, 'BARS_UNREACHABLE', 'Не удалось подключиться к БАРС. Попробуйте позже.');
            }
            $parts = parse_url($url);
            if (
                $reportGroup !== null
                && BarsGroupGradeReport::reportPath($url, $reportGroup, $reportPage) === null
            ) {
                if (preg_match('~^/bars_web(?:/?|/Auth/(?:Login|LoginCode)/?)$~iD', $parts['path'] ?? '')) {
                    throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Сессия БАРС истекла. Войдите заново.');
                }
                throw new ApiError(502, 'BARS_GROUP_REPORT_ACCESS', 'БАРС перенаправил за пределы отчёта группы.');
            }
            if (
                ($parts['scheme'] ?? '') !== 'https'
                || strtolower($parts['host'] ?? '') !== 'bars.mpei.ru'
                || isset($parts['user'])
                || isset($parts['pass'])
                || isset($parts['port']) && $parts['port'] !== 443
            ) {
                throw new ApiError(502, 'BARS_REDIRECT', 'БАРС вернул неподдерживаемое перенаправление.');
            }
            if ($studentId !== null) {
                $ownedPath = BarsSections::path($url, $studentId);
                if ($ownedPath !== null) {
                    $url = self::ORIGIN . $ownedPath;
                } elseif (!preg_match('~^/bars_web(?:/?|/Auth/(?:Login|LoginCode)/?)$~iD', $parts['path'] ?? '')) {
                    throw new ApiError(
                        502,
                        'BARS_SECTION_SCOPE',
                        'БАРС перенаправил на страницу вне открытого профиля.'
                    );
                }
            }
            $html = '';
            $location = '';
            $retryAfter = '';
            curl_setopt_array(
                $this->curl,
                [
                    CURLOPT_URL => $url,
                    CURLOPT_TIMEOUT_MS => $remaining,
                    CURLOPT_HTTPHEADER => [
                        $reportGroup === null ? 'Accept: text/html, application/json' : 'Accept: text/html, application/json, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        'Accept-Language: ru',
                        'Referer: ' . self::ORIGIN . ($referer ?? '/bars_web/'),
                        ...$referer !== null ? ['X-Requested-With: XMLHttpRequest', 'Cache-Control: no-cache'] : [],
                        ...$body !== null ? ['Content-Type: ' . $contentType, 'Origin: ' . self::ORIGIN] : [],
                    ],
                    CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$html): int {
                        if (strlen($html) + strlen($chunk) > 4194304) {
                            return 0;
                        }
                        $html .= $chunk;
                        return strlen($chunk);
                    },
                    CURLOPT_HEADERFUNCTION => static function ($ch, string $line) use (&$location, &$retryAfter): int {
                        if (str_starts_with(strtolower($line), 'location:')) {
                            $location = trim(substr($line, 9));
                        } elseif (str_starts_with(strtolower($line), 'retry-after:')) {
                            $retryAfter = trim(substr($line, 12));
                        }
                        return strlen($line);
                    },
                ]
            );
            if ($body !== null) {
                curl_setopt($this->curl, CURLOPT_POST, true);
                curl_setopt($this->curl, CURLOPT_POSTFIELDS, $payload);
            } else {
                curl_setopt($this->curl, CURLOPT_HTTPGET, true);
            }
            if (curl_exec($this->curl) === false) {
                throw new ApiError(502, 'BARS_UNREACHABLE', 'Не удалось подключиться к БАРС. Попробуйте позже.');
            }
            $status = curl_getinfo($this->curl, CURLINFO_RESPONSE_CODE);
            if (
                in_array(
                    $status,
                    [
                        301,
                        302,
                        303,
                        307,
                        308,
                    ],
                    true
                )
                && $location !== ''
            ) {
                if ($body !== null && ($nativeForm || $multipart || in_array($status, [307, 308], true))) {
                    throw new ApiError(502, 'BARS_REDIRECT', 'БАРС изменил адрес формы входа.');
                }
                $url = str_starts_with($location, '//') ? 'https:' . $location : (str_starts_with($location, '/') ? self::ORIGIN . $location : (str_starts_with($location, 'https://') ? $location : preg_replace('~/[^/]*$~', '/', $url) . $location));
                $body = null;
                continue;
            }
            if ($status === 429) {
                $seconds = ctype_digit($retryAfter) ? (int) $retryAfter : max(0, (strtotime($retryAfter) ?: 0) - time());
                throw new ApiError(
                    429,
                    'BARS_RATE_LIMIT',
                    'БАРС временно ограничил число запросов.',
                    ['retryAfter' => $retryAfter === '' ? 60 : max(1, $seconds)]
                );
            }
            if ($status < 200 || $status >= 300) {
                throw new ApiError(
                    502,
                    'BARS_HTTP_ERROR',
                    'БАРС временно недоступен (HTTP ' . $status . ').',
                    ['upstreamStatus' => $status]
                );
            }
            return ['html' => $html, 'url' => $url];
        }
        throw new ApiError(502, 'BARS_REDIRECT', 'Слишком много перенаправлений БАРС.');
    }
}
