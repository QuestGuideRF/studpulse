<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Config;
use StudPulse\Database\{DB, JournalLease};
use StudPulse\Domain\{ControlAssessments, GroupRating};
use StudPulse\Http\{ApiError, Idempotency};
use StudPulse\Integrations\MpeiSchedule;
use StudPulse\Integrations\ScheduleSubgroups;
use StudPulse\Security\{Auth, Crypto};
/**
 * Реализует контракт учебного провайдера поверх официальных БАРС и РУЗ. Управляет состоянием сессии и
 * учебным кэшем.
 */
final class BarsOfficialAdapter extends UnavailableAdapter
{
    private const SUMMARY_CACHE = 'section:v2:summary';
    public function __construct(private Auth $auth, private ?float $deadline = null)
    {
    }
    public function capabilities(): array
    {
        $map = parent::capabilities();
        foreach ($map as &$capability) {
            $capability = [
                'status' => CapabilityStatus::Unsupported->value,
                'reason' => 'Этот раздел ещё не подключён.',
            ];
        }
        unset($capability);
        foreach (
            [
                'identifyCurrentUser',
                'getCurrentStudentProfile',
                'getMyGroup',
                'getMySchedule',
                'getSubjects',
                'getGradesAndAssessments',
                'decideExamAuto',
                'getRating',
                'getAttendance',
                'verifyAttendanceQr',
            ] as $method
        ) {
            $map[$method] = ['status' => CapabilityStatus::Supported->value];
        }
        return $map;
    }
    protected function blocked(): never
    {
        throw new ApiError(503, 'BLOCKED_EXTERNAL', 'Этот раздел БАРС ещё не подключён.');
    }
    /**
     * Получает серверную запись подключения и открывает её зашифрованное состояние для текущей сессии.
     */
    private function credential(bool $includeCache = false): array
    {
        $cache = $includeCache ? ', IF(c.study_cache_expires_at>UTC_TIMESTAMP(6),c.study_cache_ciphertext,NULL) AS study_cache_ciphertext' : '';
        $row = DB::one(
            "SELECT c.id,c.ciphertext,p.id AS connection $cache FROM provider_credentials c JOIN provider_connections p ON p.id=c.connection_id WHERE p.user_id=? AND p.provider='bars' AND p.connection_status='connected' AND c.expires_at>UTC_TIMESTAMP(6)",
            [$this->auth->user['id']]
        );
        if (!$row) {
            throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Для получения данных БАРС войдите заново.');
        }
        try {
            $ciphertext = $row['ciphertext'];
            $state = str_contains($ciphertext, '.')
                ? json_decode(Crypto::decrypt($ciphertext), true, 32, JSON_THROW_ON_ERROR)
                : null;
        } catch (\RuntimeException | \JsonException | \SodiumException $error) {
            error_log('StudPulse BARS connection state: ' . get_class($error));
            $state = null;
        }
        if (!is_array($state) || !is_array($state['cookies'] ?? null) || !is_array($state['profile'] ?? null)) {
            throw new ApiError(401, 'BARS_LOGIN_REQUIRED', 'Для получения данных БАРС войдите заново.');
        }
        return [$row, $state];
    }
    public function identifyCurrentUser(): ProviderResult
    {
        [, $data] = $this->credential();
        return new ProviderResult(
            [['id' => $data['profile']['id'], 'name' => $data['profile']['name']]],
            'БАРС МЭИ',
            $data['verifiedAt'] ?? null
        );
    }
    public function watchStatus(): ProviderResult
    {
        // Профиль и навигация должны относиться к одной и той же сессии.
        $entry = $this->read('navigation', $this->loadNavigation(...), profile: $profile);
        $profile = array_replace($profile, $entry['value']['profile'] ?? []);
        return $this->result($entry, [$profile]);
    }
    public function getCurrentStudentProfile(): ProviderResult
    {
        [$credential, $data] = $this->credential(true);
        if (!isset($data['navigation'])) {
            $this->sections();
            [$credential, $data] = $this->credential(true);
        }
        $data['studyCache'] = $this->studyCache($credential, $data);
        $profile = $data['profile'];
        if (
            !empty($profile['course'])
            && preg_match(
                '/^(?:обучается|отчислен|зачислен|выпускник|академический отпуск)/ui',
                $profile['course']
            )
        ) {
            $profile['institute'] ??= $profile['status'] ?? null;
            $profile['status'] = $profile['course'];
            unset($profile['course']);
        }
        $details = array_replace(
            $data['studyCache']['navigation']['value']['profile'] ?? [],
            $data['studyCache']['grades']['value']['profile'] ?? []
        );
        return new ProviderResult([array_replace($profile, $details)], 'БАРС МЭИ', $data['verifiedAt'] ?? null);
    }
    public function getMyGroup(): ProviderResult
    {
        [, $data] = $this->credential();
        return new ProviderResult([['code' => $data['profile']['group']]], 'БАРС МЭИ', $data['verifiedAt'] ?? null);
    }
    public function scheduleGroup(): string
    {
        // Как в /schedule, при наличии активного членства используем его группу.
        return ($this->auth->membership['canonical_code'] ?? '')
            ?: ($this->auth->publicUser()['universityProfile']['group'] ?? '');
    }
    public function getMySchedule(string $from, string $to, bool $all = false): ProviderResult
    {
        $result = MpeiSchedule::forGroup($this->scheduleGroup(), $from, $to);
        if ($all) {
            return $result;
        }
        return ScheduleSubgroups::forUser($result, $this->auth->user['id']);
    }
    public function getGradesAndAssessments(string $term, bool $force = false, bool $calendar = true): ProviderResult
    {
        return $this->gradesResult($this->gradebook($force, completeControls: true), $calendar);
    }
    /** Проверка, одна отправка и контрольное чтение под общей блокировкой сессии БАРС. */
    public function decideExamAuto(string $course, string $offer, string $decision): ProviderResult
    {
        $this->gradebookCaptured = false;
        $this->gradebookSummary = null;
        $status = null;
        $entry = $this->read('grades', function (BarsClient $client, array &$state) use ($course, $offer, $decision, &$status): array {
            $student = $state['profile']['id'] ?? '';
            if ($student === '' || $student !== ($this->auth->user['external_subject'] ?? null)) {
                throw new ApiError(403, 'BARS_PROFILE_SCOPE', 'Подключите собственный профиль БАРС.');
            }
            $before = $client->gradebook($student, $forms, $course);
            $auto = self::courseAuto($before, $course);
            unset($state['studyCache']['section:v2:rating-study']);
            if (in_array($auto['status'] ?? '', ['accepted', 'declined'], true)) {
                $status = $auto['status'];
                return $this->loadGradebook($client, $state, true, true, $before);
            }
            if (($auto['status'] ?? '') !== 'available' || !isset($forms[$course]) || !hash_equals($auto['offer'], $offer)) {
                throw new ApiError(409, 'BARS_AUTO_CHANGED', 'Предложение изменилось. Обновите ведомость.');
            }
            // Ключ браузера может отличаться во второй вкладке. Резервируем саму ведомость
            // до сетевого вызова, чтобы даже обрыв процесса не привёл к повторной записи.
            $user = $this->auth->user['id'];
            if (!Idempotency::reserveExamAuto($user, $auto['ref'], $offer)) {
                throw new ApiError(409, 'BARS_AUTO_UNKNOWN', 'Запрос уже отправлен. Проверьте ведомость БАРС.');
            }
            try {
                $client->submitExamAuto($student, $forms[$course], $decision);
            } catch (ApiError $error) {
                if ($error->errorCode === 'BARS_RATE_LIMIT') {
                    Idempotency::releaseExamAuto($user, $auto['ref'], $offer);
                    throw $error;
                }
                if (in_array($error->details['upstreamStatus'] ?? null, [400, 403, 422], true)) {
                    Idempotency::releaseExamAuto($user, $auto['ref'], $offer);
                    throw new ApiError(422, 'BARS_AUTO_REJECTED', 'БАРС отклонил действие. Решение не записано.');
                }
                // При тайм-ауте или перенаправлении только проверяем ведомость.
            }
            try {
                $after = $client->gradebook($student, priority: $course, recheck: [$auto['ref'] => true]);
            } catch (ApiError $error) {
                if ($error->status !== 429) {
                    throw $error;
                }
                throw new ApiError(502, 'BARS_AUTO_UNKNOWN',
                    'Запрос отправлен, но БАРС ограничил контрольное чтение. Проверьте ведомость позже.', $error->details);
            }
            $actual = self::courseAuto($after, $course);
            if (($actual['ref'] ?? null) === $auto['ref'] && in_array($actual['status'], ['accepted', 'declined'], true)) {
                $status = $actual['status'];
            }
            return $this->loadGradebook($client, $state, true, true, $after);
        }, force: true, mutation: true);
        $this->gradebookEntry = $entry;
        $this->gradebookForced = true;
        $grades = $this->gradesResult($entry, true);
        if ($status === null) {
            throw new ApiError(502, 'BARS_AUTO_UNKNOWN', 'БАРС не подтвердил выбранное решение. Проверьте ведомость.');
        }
        return $grades;
    }
    private static function courseAuto(array $grades, string $course): ?array
    {
        $matches = array_filter($grades['subjects'], static fn(array $subject): bool => $subject['id'] === $course);
        return count($matches) === 1 ? reset($matches)['exam_auto'] ?? null : null;
    }
    private function gradesResult(array $entry, bool $calendar): ProviderResult
    {
        $grades = $entry['value'] ?? null;
        if (!is_array($grades) || !is_array($grades['items'] ?? null)) {
            throw new ApiError(
                502,
                'BARS_MARKS_FORMAT',
                'Не удалось прочитать ведомость БАРС: неверный формат оценок.'
            );
        }
        $details = ['subjects' => $grades['subjects'] ?? [], 'semester' => $grades['semester'] ?? null, 'group' => $grades['reportGroup'] ?? null];
        if ($calendar) {
            foreach (Idempotency::pendingExamAutos($this->auth->user['id'], $details['subjects']) as $index) {
                $details['subjects'][$index]['exam_auto']['status'] = 'unknown';
                unset($details['subjects'][$index]['exam_auto']['offer']);
            }
        }
        $reused = !empty($entry['reused']);
        $captured = null;
        if (!$calendar && ($reused || !empty($entry['stale']))) {
            $metadata = $this->result($entry, [], $details);
            if (!empty($entry['stale']) || $this->gradebookCaptured) {
                return $metadata;
            }
            $captured = $this->capturedGradebook($this->auth->user['id'], $entry['at'], $metadata);
            if ($captured === [true, true]) {
                return $metadata;
            }
        }
        $result = $this->result(
            $entry,
            BarsHtml::gradeItems($grades['items']),
            $details
        );
        $user = $this->auth->user['id'];
        if (!empty($entry['stale']) || $this->gradebookCaptured) {
            return ControlAssessments::withCalendar($result, $user);
        }
        [$ratingCurrent, $historyCurrent] = $captured ?? ($reused ? $this->capturedGradebook($user, $entry['at'], $result) : [false, false]);
        $scope = null;
        if (!$ratingCurrent) {
            try {
                $scope = GroupRating::capture(
                    $user,
                    $result,
                    fn(): bool => isset($entry['fetchedAt'])
                        && ($this->cachedEntry('grades')['fetchedAt'] ?? null) === $entry['fetchedAt']
                );
            } catch (\Throwable $error) {
                error_log('StudPulse BARS group rating snapshot: ' . get_class($error) . ' (' . $error->getCode() . ')');
            }
        }
        try {
            if (!$historyCurrent) {
                RatingHistory::capture($user, $result, $scope, $this->gradebookSummary);
            }
            if (!$reused && !empty($grades['ratings']) && is_array($grades['ratings']) && is_string($grades['semester'] ?? null)) {
                $rating = BarsStatistics::rating($this->result($entry, $grades['ratings'], ['semester' => $grades['semester']]));
                if ($rating['semester'] !== '') {
                    RatingHistory::recordPoints($user, $result, $rating);
                }
            }
        } catch (\Throwable $error) {
            error_log('StudPulse BARS grade history snapshot: ' . get_class($error) . ' (' . $error->getCode() . ')');
        }
        $this->gradebookCaptured = true;
        return $calendar ? ControlAssessments::withCalendar($result, $user, $scope) : $result;
    }
    private function capturedGradebook(string $user, int $at, ProviderResult $result): array
    {
        try {
            $row = DB::one(
                "SELECT p.observed_at AS rating_at,p.group_id,p.term_id,g.canonical_code,t.academic_year,t.season,
                    w.observed_state->>'$.observedAt' AS history_at,w.observed_state->>'$.context' AS history_term,
                    w.observed_state->>'$.group' AS history_group
                FROM users u LEFT JOIN group_rating_profiles p ON p.user_id=u.id
                LEFT JOIN academic_groups g ON g.id=p.group_id AND g.archived_at IS NULL
                LEFT JOIN terms t ON t.id=p.term_id AND t.archived_at IS NULL
                LEFT JOIN bars_academic_watch w ON w.user_id=u.id AND w.resource=?
                WHERE u.id=?",
                [RatingHistory::RESOURCE, $user]
            );
        } catch (\PDOException) {
            return [false, false];
        }
        $group = BarsGroupCode::key($result->details['group'] ?? '');
        $semester = $result->details['semester'] ?? null;
        $member = $this->auth->membership;
        $historyAt = !empty($row['history_at']) ? strtotime($row['history_at']) : false;
        $seen = $historyAt !== false && ($historyAt > $at || $historyAt === $at
            && new \DateTimeImmutable($row['history_at']) >= $result->observedTime());
        $ratingCurrent = $group !== '' && !empty($row['rating_at']) && $row['rating_at'] >= gmdate('Y-m-d H:i:s', $at)
            && ($historyAt !== $at || $seen)
            && BarsGroupCode::key($row['canonical_code'] ?? '') === $group && GroupRating::matchesTerm($row, $semester)
            && (!$member || $member['group_id'] === $row['group_id'] && $member['term_id'] === $row['term_id']);
        $historyCurrent = $seen
            && BarsGroupCode::key($row['history_group'] ?? '') === $group
            && BarsStatistics::semesterKey($row['history_term'] ?? '') === BarsStatistics::semesterKey($semester);
        return [$ratingCurrent, $historyCurrent];
    }
    public function getSubjects(string $term): ProviderResult
    {
        $entry = $this->gradebook();
        $value = $entry['value'];
        $titles = array_column($value['subjects'] ?? [], 'title') ?: array_column($value['items'], 'subject_title');
        return $this->result(
            $entry,
            array_map(
                static fn(string $title): array => ['title' => $title],
                array_values(array_unique($titles))
            )
        );
    }
    public function getRating(string $term, bool $force = false): ProviderResult
    {
        try {
            return $this->section('rating-study', $force);
        } catch (ApiError $error) {
            if ($error->errorCode !== 'BARS_SECTION_UNAVAILABLE') {
                throw $error;
            }
        }
        $entry = $this->gradebook($force);
        $ratings = $entry['value']['ratings'] ?? [];
        return $this->result(
            $entry,
            is_array($ratings) ? $ratings : [],
            ['semester' => $entry['value']['semester'] ?? null]
        );
    }
    public function getAttendance(string $term, bool $force = false): ProviderResult
    {
        $failure = null;
        try {
            $result = $this->section('attendance', $force);
        } catch (ApiError $error) {
            if ($error->status === 401) {
                throw $error;
            }
            $failure = $error;
            $result = new ProviderResult([], 'БАРС МЭИ', null);
        }
        $blocks = $result->details['blocks'] ?? [];
        $observed = $result->observedAt;
        $stale = $result->details['stale'] ?? false;
        $parsed = BarsStatistics::attendance($blocks);
        if (!$parsed['summaryFromTotals']) {
            try {
                $summary = $this->section('summary', $force);
                $attendance = BarsSections::attendanceBlocks($summary->details['blocks'] ?? []);
                $detailTerm = BarsStatistics::semesterKey($result->details['semester'] ?? null);
                $totalTerm = BarsStatistics::semesterKey($summary->details['semester'] ?? null);
                if ($attendance && $attendance !== $blocks && (!$detailTerm || !$totalTerm || $detailTerm === $totalTerm)) {
                    $blocks = [...$attendance, ...$blocks];
                    $parsed = BarsStatistics::attendance($blocks);
                    $observed ??= $summary->observedAt;
                    $stale = $stale || !empty($summary->details['stale']);
                }
            } catch (ApiError $error) {
                if ($error->status === 401) {
                    throw $error;
                }
                $failure ??= $error;
            }
        }
        if (
            !$parsed['summaryAvailable']
            && !array_filter($blocks, static fn(array $block): bool => $block['kind'] === 'table')
            && $failure
            && !in_array($failure->errorCode, ['BARS_SECTION_UNAVAILABLE', 'BARS_ATTENDANCE_FORMAT'], true)
        ) {
            throw $failure;
        }
        $attendance = new ProviderResult(
            $result->items,
            $result->source,
            $observed,
            [
                ...$result->details,
                'blocks' => $blocks,
                'attendance' => $parsed,
                'stale' => $stale,
            ]
        );
        GroupRating::captureAttendance($this->auth->user['id'], $attendance);
        return $attendance;
    }
    public function verifiedMembershipGroup(): string
    {
        $id = $this->auth->user['external_subject'] ?? '';
        $entry = $this->read(
            'membership:group',
            static function (BarsClient $client, array &$state) use ($id): string {
                if ($id === '' || ($state['profile']['id'] ?? null) !== $id) {
                    return '';
                }
                foreach ($client->profiles() as $profile) {
                    if ($profile['id'] !== $id) {
                        continue;
                    }
                    $code = BarsGroupCode::from($profile['group'] ?? '');
                    if ($code === '') {
                        $details = $client->navigation($id);
                        $code = BarsGroupCode::from($details['profile']['group'] ?? '');
                    }
                    if ($code !== '') {
                        $state['profile']['group'] = $code;
                    }
                    return $code;
                }
                return '';
            }
        );
        return !empty($entry['stale']) ? '' : $entry['value'];
    }
    /**
     * Определяет группу и период журнала, опираясь на подтверждённый доступ в БАРС. Возвращает сведения
     * для операций журнала или отсутствие доступа.
     */
    public function verifiedJournal(): ?array
    {
        $period = BarsJournal::currentPeriod();
        $key = 'journal:access:v2:' . $period['academic_year'] . ':' . $period['season'];
        $entry = $this->read(
            $key,
            function (BarsClient $client, array $state) use ($period): array {
                if (($state['profile']['id'] ?? null) !== ($this->auth->user['external_subject'] ?? '')) {
                    return [];
                }
                $code = trim($state['profile']['group'] ?? '');
                $account = DB::one(
                    'SELECT login FROM bars_accounts WHERE user_id=? AND login_key=?',
                    [$this->auth->user['id'], $state['loginKey'] ?? '']
                );
                $login = $account['login'] ?? '';
                if (
                    !preg_match('/^[\p{L}\p{N} .\-‐‑–—]{2,40}$/uD', $code)
                    || !preg_match('/^[a-zA-Z0-9._-]{1,100}$/D', $login)
                ) {
                    return [];
                }
                return $client->journalAccess($code, $login, $period);
            }
        );
        return $entry['value'] ?: null;
    }
    public function headmanJournal(): array
    {
        $membership = $this->auth->journal();
        return $this->read(
            'journal:roster:' . $membership['externalGroup'],
            static function (BarsClient $client) use ($membership): array {
                return [
                    'url' => $membership['url'],
                    'items' => $client->journalRoster($membership['externalGroup']),
                ];
            }
        )['value'];
    }
    public function sections(): ProviderResult
    {
        [, $state] = $this->credential();
        if (!isset($state['navigation'])) {
            try {
                $entry = $this->read('navigation', $this->loadNavigation(...));
                return $this->result(
                    $entry,
                    BarsSections::catalog($this->sectionLinks($state, $entry['value']['links']))
                );
            } catch (ApiError $error) {
                if ($error->status < 500) {
                    throw $error;
                }
            }
        }
        return new ProviderResult(
            BarsSections::catalog($this->sectionLinks($state, $state['navigation'] ?? [])),
            'БАРС МЭИ',
            null,
            ['navigationReady' => isset($state['navigation'])]
        );
    }
    private function sectionLinks(array $state, array $links): array
    {
        $links['additional'] = '/bars_web/ST_AdEd/AdEdProgram/ListAdEdProgram?studentID=' . rawurlencode($state['profile']['id']);
        if (!empty($state['loginKey'])) {
            $links['surveys'] = true;
        }
        return $links;
    }
    public function section(string $id, bool $force = false): ProviderResult
    {
        if ($id === 'grades') {
            return $this->getGradesAndAssessments('', $force);
        }
        if ($id === 'profile') {
            return $this->getCurrentStudentProfile();
        }
        if ($id === 'surveys') {
            [, $state] = $this->credential();
            $account = DB::one(
                'SELECT login FROM bars_accounts WHERE user_id=? AND login_key=?',
                [$this->auth->user['id'], $state['loginKey'] ?? '']
            );
            $login = $account['login'] ?? '';
            if (!preg_match('/^[a-zA-Z0-9._-]{1,100}$/D', $login)) {
                throw new ApiError(
                    404,
                    'BARS_SECTION_UNAVAILABLE',
                    'Для анкетирования нужен логин из профиля БАРС.'
                );
            }
            $url = 'https://bars.mpei.ru/bars_web/US_Q/QuestionnaireAnswer/ListQuestionnaireAnswer?ac='
                . rawurlencode('public\\' . $login);
            return new ProviderResult([], 'БАРС МЭИ', null, ['externalUrl' => $url]);
        }
        $entry = $this->read(
            $id === 'summary' ? self::SUMMARY_CACHE : 'section:v2:' . $id,
            function (BarsClient $client, array &$state) use ($id, $force): array {
                if (
                    !isset($state['navigation'])
                    || $force && in_array($id, ['attendance', 'summary'], true) && !isset($state['navigation'][$id]) && !isset($state['navigation']['summary'])
                ) {
                    $state['studyCache']['navigation'] = ['at' => time(), 'value' => $this->loadNavigation($client, $state)];
                }
                $links = $state['navigation'];
                $path = $this->sectionLinks($state, $links)[$id] ?? null;
                $summary = $id === 'attendance' && $path === null;
                if ($summary) {
                    $path = $links['summary'] ?? null;
                }
                if ($path === null) {
                    if ($id === 'events') {
                        $items = array_values(
                            array_filter(
                                BarsSections::catalog($links),
                                static fn(array $item): bool => $item['available'] && in_array(
                                    $item['id'],
                                    ['record-book', 'orders', 'scholarships', 'thanks'],
                                    true
                                )
                            )
                        );
                        return ['blocks' => [], 'sections' => $items];
                    }
                    throw new ApiError(
                        404,
                        'BARS_SECTION_UNAVAILABLE',
                        'В меню открытого профиля БАРС нет ссылки на эту вкладку.'
                    );
                }
                if ($id === 'summary') {
                    return $this->loadSummary($client, $state, $path, $state['studyCache']['grades']['value']['semester'] ?? null);
                }
                $page = $client->section($path, $state['profile']['id']);
                $state['navigation'] = array_replace($links, $page['links']);
                $blocks = $summary ? BarsSections::attendanceBlocks($page['blocks']) : $page['blocks'];
                if ($summary && !$blocks) {
                    throw new ApiError(
                        502,
                        'BARS_ATTENDANCE_FORMAT',
                        'В сводке БАРС не удалось прочитать таблицу посещаемости.'
                    );
                }
                return [
                    'blocks' => $blocks,
                    'ratings' => str_starts_with($id, 'rating-') ? $page['ratings'] ?? [] : [],
                    'semester' => $page['semester'] ?? null,
                ];
            },
            $force
        );
        $value = $entry['value'] ?? null;
        if (!is_array($value) || !is_array($value['blocks'] ?? null)) {
            throw new ApiError(
                502,
                'BARS_SECTION_FORMAT',
                'Не удалось прочитать раздел БАРС: неверный формат данных.'
            );
        }
        $details = ['blocks' => $value['blocks']];
        if ($id === 'summary') {
            $details['group'] = $value['reportGroup'] ?? null;
        }
        if (isset($value['semester'])) {
            $details['semester'] = $value['semester'];
        }
        if (isset($value['sections'])) {
            $details['sections'] = $value['sections'];
        }
        $result = $this->result($entry, is_array($value['ratings'] ?? null) ? $value['ratings'] : [], $details);
        if ($id === 'summary' && empty($entry['stale']) && empty($entry['reused'])) {
            $summary = $this->controlSummary($entry, $this->gradebookEntry['value'] ?? []);
            try {
                ControlAssessments::capture($this->auth->user['id'], $summary, $summary->items);
            } catch (\Throwable $error) {
                error_log('StudPulse BARS summary KM: ' . get_class($error) . ' (' . $error->getCode() . ')');
            }
        }
        return $id === 'summary' ? ControlAssessments::withCalendar($result, $this->auth->user['id']) : $result;
    }
    private ?array $gradebookEntry = null;
    private ?ProviderResult $gradebookSummary = null;
    private bool $gradebookForced = false;
    private bool $gradebookCaptured = false;
    private function gradebook(bool $force = false, bool $completeControls = false): array
    {
        if ($this->gradebookEntry !== null && (!$force || $this->gradebookForced)) {
            return [...$this->gradebookEntry, 'reused' => true];
        }
        $this->gradebookSummary = null;
        $this->gradebookCaptured = false;
        $this->gradebookEntry = $this->read(
            'grades',
            fn(BarsClient $client, array &$state): array => $this->loadGradebook($client, $state, $completeControls, $force),
            $force
        );
        $this->gradebookForced = $force;
        return $this->gradebookEntry;
    }
    private function loadNavigation(BarsClient $client, array &$state): array
    {
        $navigation = $client->navigation($state['profile']['id']);
        $state['navigation'] = $navigation['links'];
        return $navigation;
    }
    private function loadGradebook(BarsClient $client, array &$state, bool $completeControls, bool $force, ?array $grades = null): array
    {
        if ($grades === null) {
            // После отказа ссылка ПА может остаться пустой. Старый снимок лишь подсказывает,
            // какие формы перечитать. Подтверждение всегда берём из текущего ответа БАРС.
            $recheck = [];
            $previous = $state['studyCache']['grades']['value']['subjects'] ?? [];
            foreach (Idempotency::pendingExamAutos($this->auth->user['id'], $previous) as $refIndex) {
                $recheck[$previous[$refIndex]['exam_auto']['ref']] = true;
            }
            foreach ($previous as $subject) {
                $auto = $subject['exam_auto'] ?? null;
                if (isset($auto['ref']) && in_array($auto['status'], ['accepted', 'declined', 'unknown'], true)) {
                    $recheck[$auto['ref']] = true;
                }
            }
            $grades = $client->gradebook($state['profile']['id'], recheck: $recheck);
        }
        // Сводка может содержать прежние результаты даже в том же семестре.
        if ($force) {
            unset($state['studyCache'][self::SUMMARY_CACHE]);
        }
        $state['navigation'] = array_replace($state['navigation'] ?? [], $grades['links']);
        $grades['reportGroup'] = $state['profile']['group'] ?? null;
        unset($grades['links']);
        $path = $completeControls ? ($this->sectionLinks($state, $state['navigation'])['summary'] ?? null) : null;
        if (!$path) {
            return $grades;
        }
        foreach ($grades['items'] as $item) {
            if ($item['kind'] !== 'assessment' || isset($item['week']) || isset($item['week_start'], $item['week_end'])
                || !empty($item['control_event']['day'])
                || !isset($item['control_event']['number']) && BarsHtml::controlNumber($item['assessment_title'], numberedAssessment: true) === null) {
                continue;
            }
            try {
                $summary = $state['studyCache'][self::SUMMARY_CACHE] ?? null;
                if (!$summary || time() - $summary['at'] >= 120 || BarsStatistics::semesterKey($summary['value']['semester'] ?? null) !== BarsStatistics::semesterKey($grades['semester'])) {
                    $summary = $state['studyCache'][self::SUMMARY_CACHE] = [
                        'at' => time(), 'value' => $this->loadSummary($client, $state, $path, $grades['semester']),
                    ];
                }
                $this->gradebookSummary = $this->controlSummary($summary, $grades);
            } catch (ApiError) {
                // Ведомость уже получена, сводка только дополняет её.
            }
            break;
        }
        return $grades;
    }
    private function loadSummary(BarsClient $client, array &$state, string $path, ?string $semester): array
    {
        $page = $client->section($path, $state['profile']['id'], true);
        $state['navigation'] = array_replace($state['navigation'], $page['links']);
        return [
            'blocks' => $page['blocks'],
            'semester' => $page['semester'] ?? $semester,
            'reportGroup' => $state['profile']['group'] ?? null,
        ];
    }
    private function controlSummary(array $entry, array $grades): ProviderResult
    {
        $value = $entry['value'];
        return $this->result($entry, BarsSections::controlRows($value['blocks']), [
            'group' => $value['reportGroup'] ?? $grades['reportGroup'] ?? null,
            'semester' => $value['semester'] ?? $grades['semester'] ?? null,
        ]);
    }
    private function result(array $entry, array $items, array $details = []): ProviderResult
    {
        if (!empty($entry['stale'])) {
            $details['stale'] = true;
            if (!empty($entry['retryAfter'])) {
                $details['retryAfter'] = $entry['retryAfter'];
            }
        }
        $observed = gmdate('c', $entry['at']);
        if (isset($entry['fetchedAt'])) {
            $observed = \DateTimeImmutable::createFromFormat('U.u', sprintf('%.6F', $entry['fetchedAt']))
                ->format('Y-m-d\TH:i:s.uP');
        }
        return new ProviderResult($items, 'БАРС МЭИ', $observed, $details, !empty($entry['reused']));
    }
    public function withGroupReportClient(array $scope, callable $fetch): array
    {
        return $this->read(
            'group-report:live',
            function (BarsClient $client, array $state) use ($scope, $fetch): array {
                $id = $this->auth->user['external_subject'] ?? '';
                $code = BarsGroupCode::from($state['profile']['group'] ?? '');
                if (
                    $id === ''
                    || ($state['profile']['id'] ?? null) !== $id
                    || $code === ''
                    || $code !== BarsGroupCode::from($scope['canonical_code'])
                ) {
                    throw new ApiError(
                        403,
                        'BARS_GROUP_REPORT_ACCESS',
                        'Выбранный профиль БАРС не подтверждает эту группу.'
                    );
                }
                $year = str_replace('/', '-', $scope['academic_year']);
                $season = $scope['season'] === 'fall' ? 'autumn' : $scope['season'];
                $period = BarsJournal::periods($year)[$season] ?? null;
                $account = DB::one(
                    'SELECT login FROM bars_accounts WHERE user_id=? AND login_key=?',
                    [$this->auth->user['id'], $state['loginKey'] ?? '']
                );
                $login = $account['login'] ?? '';
                if (!$period || !preg_match('/^[a-zA-Z0-9._-]{1,100}$/D', $login)) {
                    throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'Не удалось подтвердить ответственную учётную запись БАРС.');
                }
                $grant = $client->journalAccess($code, $login, $period);
                if (!in_array($grant['role'] ?? null, ['headman', 'deputy'], true)) {
                    throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'Обновлять ведомость может староста или заместитель, подтверждённый в БАРС.');
                }
                return $fetch($client, $id, $grant);
            },
            force: true,
            cache: false
        )['value'];
    }
    /**
     * Передаёт операции авторизованный клиент БАРС. Работа с состоянием подключения централизована, чтобы
     * контроллеры пользовались одинаковыми правилами сессии.
     */
    public function withJournalClient(callable $fetch): array
    {
        $scope = $this->auth->journal(allowToken: true);
        return $this->read(
            'journal:live',
            function (BarsClient $client, array $state) use ($scope, $fetch): array {
                if (
                    ($state['profile']['id'] ?? null) !== ($this->auth->user['external_subject'] ?? '')
                    || trim($state['profile']['group'] ?? '') !== $scope['code']
                ) {
                    throw new ApiError(
                        403,
                        'BARS_JOURNAL_ACCESS',
                        'Открытый профиль БАРС изменился. Обновите страницу.'
                    );
                }
                return $fetch($client);
            },
            force: true,
            cache: false
        )['value'];
    }
    public function verifyAttendanceQr(#[\SensitiveParameter] string $raw): ProviderResult
    {
        $this->auth->browserOnly();
        $link = BarsQr::link($raw);
        [, $state] = $this->credential();
        $subject = $this->auth->user['external_subject'] ?? '';
        if ($subject === '' || ($state['profile']['id'] ?? null) !== $subject) {
            throw new ApiError(403, 'BARS_PROFILE_SCOPE', 'Подключите собственный профиль БАРС.');
        }
        $client = new BarsClient($state['cookies'], $this->deadline);
        $confirmation = $client->registerAttendanceQr($link);
        return new ProviderResult([], 'БАРС МЭИ', gmdate('c'), ['confirmed' => true, ...$confirmation]);
    }
    private ?string $decodedSource = null;
    private array $decodedCache = [];
    private function studyCache(array $credential, array $state): array
    {
        $source = $credential['study_cache_ciphertext'] ?? null;
        if ($source) {
            if ($source !== $this->decodedSource) {
                $this->decodedCache = json_decode(Crypto::decrypt($source), true, 32, JSON_THROW_ON_ERROR);
                $this->decodedSource = $source;
            }
            $cache = $this->decodedCache;
        } else {
            $cache = $state['studyCache'] ?? [];
        }
        $cutoff = time() - 86400;
        $cache = array_filter($cache, static fn(array $entry): bool => ($entry['at'] ?? 0) > $cutoff);
        if (
            !isset($cache['grades'])
            && isset($state['marksAt'], $state['marks'])
            && (int) $state['marksAt'] > $cutoff
        ) {
            $cache['grades'] = [
                'at' => (int) $state['marksAt'],
                'value' => ['items' => $state['marks']],
                'legacy' => true,
            ];
        }
        return $cache;
    }
    /** Новые снимки имеют приоритет. Слишком большая запись не вытесняет соседние. */
    private static function packCache(array $entries, array $previous = []): array
    {
        $parts = [];
        $limit = 2000000 - 2;
        $remaining = $limit;
        $fallback = null;
        $latest = 0;
        $flags = JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
        foreach (array_reverse($entries, true) as $key => $entry) {
            $part = json_encode((string) $key, $flags) . ':' . json_encode($entry, $flags);
            // Старый результат допустим только как явно устаревший при сбое источника.
            if (strlen($part) > $limit && $key === 'grades' && isset($previous[$key])) {
                $fallback = [...$previous[$key], 'legacy' => true];
                continue;
            }
            $size = strlen($part) + (int) !empty($parts);
            if ($size > $remaining) {
                continue;
            }
            $remaining -= $size;
            $parts[] = $part;
            $latest = max($latest, $entry['at']);
        }
        if ($fallback) {
            $part = '"grades":' . json_encode($fallback, $flags);
            if (strlen($part) + (int) !empty($parts) <= $remaining) {
                $parts[] = $part;
                $latest = max($latest, $fallback['at']);
            }
        }
        return ['{' . implode(',', array_reverse($parts)) . '}', $latest ? gmdate('Y-m-d H:i:s', $latest + 86400) : null];
    }
    private function cachedEntry(string $key, ?array &$profile = null): ?array
    {
        [$credential, $state] = $this->credential(true);
        $profile = $state['profile'];
        $entry = $this->studyCache($credential, $state)[$key] ?? null;
        if ($entry && (isset($state['studyCache']) || isset($state['marksAt']))) {
            $entry['legacy'] = true;
        }
        return $entry;
    }
    private function read(
        string $key,
        callable $fetch,
        bool $force = false,
        bool $cache = true,
        bool $mutation = false,
        ?array &$profile = null
    ): array {
        $started = microtime(true);
        // При принудительном обновлении нужен только снимок под блокировкой.
        $cached = $cache && !$force && !$mutation ? $this->cachedEntry($key, $profile) : null;
        if ($cached && $started - $cached['at'] < 120 && empty($cached['legacy'])) {
            return [...$cached, 'reused' => true];
        }
        $lock = 'bars:' . substr(hash('sha256', $this->auth->user['id']), 0, 50);
        if (!(int) (DB::one('SELECT GET_LOCK(?,?) AS acquired', [$lock, 1])['acquired'] ?? 0)) {
            if ($force && $cache && !$mutation && !str_starts_with($key, 'journal:')) {
                $cached = $this->cachedEntry($key, $profile);
            }
            if ($cached && !str_starts_with($key, 'journal:')) {
                return [...$cached, 'stale' => true];
            }
            throw new ApiError(503, 'BARS_REFRESH_BUSY', 'БАРС уже обновляется. Повторите через несколько секунд.');
        }
        $journalLease = null;
        try {
            if (str_starts_with($key, 'journal:')) {
                $journalLease = JournalLease::acquire($lock);
                DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
            } elseif (JournalLease::busy($lock)) {
                if ($cached && !$mutation) {
                    return [...$cached, 'stale' => true];
                }
                throw new ApiError(503, 'BARS_REFRESH_BUSY', 'БАРС уже обновляется. Повторите через несколько секунд.');
            }
            unset($cached);
            [$credential, $state] = $this->credential(true);
            $profile = $state['profile'];
            $initial = $state;
            $legacy = array_key_exists('studyCache', $state) || isset($state['marks']) || isset($state['marksAt']);
            $previous = $cache || $legacy ? $this->studyCache($credential, $state) : [];
            $cached = $cache && !$mutation ? $previous[$key] ?? null : null;
            unset($credential['study_cache_ciphertext']);
            $state['studyCache'] = $previous;
            if (
                $cached
                && empty($cached['legacy'])
                && (!$force && time() - $cached['at'] < 120 || $force && ($cached['fetchedAt'] ?? $cached['at']) >= $started)
            ) {
                if (!$legacy) {
                    return [...$cached, 'reused' => true];
                }
                $result = [...$cached, 'reused' => true];
            } else {
                $client = new BarsClient($state['cookies'], $this->deadline);
                try {
                    $value = $fetch($client, $state);
                    $fetchedAt = microtime(true);
                    $result = ['at' => (int) $fetchedAt, 'fetchedAt' => $fetchedAt, 'value' => $value];
                    if ($cache) {
                        unset($state['studyCache'][$key]);
                        $state['studyCache'][$key] = $result;
                        if (
                            in_array($key, ['grades', 'navigation'], true)
                            && is_array($value)
                            && filter_var($value['profile']['email'] ?? null, FILTER_VALIDATE_EMAIL)
                        ) {
                            $state['profile']['email'] = $value['profile']['email'];
                        }
                    }
                } catch (ApiError $error) {
                    if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                        DB::transaction(
                            static function () use ($credential): void {
                                $id = $credential['connection'];
                                DB::one(
                                    'SELECT id FROM provider_connections WHERE id=? FOR UPDATE',
                                    [$id]
                                );
                                $deleted = DB::run(
                                    'DELETE FROM provider_credentials WHERE id=? AND BINARY ciphertext=?',
                                    [$credential['id'], $credential['ciphertext']]
                                );
                                if ($deleted->rowCount()) {
                                    DB::run(
                                        "UPDATE provider_connections SET connection_status='expired' WHERE id=?",
                                        [$id]
                                    );
                                }
                            }
                        );
                        throw $error;
                    }
                    if (
                        $error->status < 500 && $error->status !== 429
                        || !$cached
                        || str_starts_with($key, 'journal:')
                        || time() - $cached['at'] > 86400
                    ) {
                        throw $error;
                    }
                    $result = [
                        ...$cached,
                        'stale' => true,
                        'retryAfter' => $error->details['retryAfter'] ?? 0,
                    ];
                }
                $state['cookies'] = $client->cookies();
            }
            $nextCache = $state['studyCache'];
            $profileEmail = $nextCache['grades']['value']['profile']['email'] ?? $nextCache['navigation']['value']['profile']['email'] ?? null;
            if (isset($state['profile']) && filter_var($profileEmail, FILTER_VALIDATE_EMAIL)) {
                $state['profile']['email'] = $profileEmail;
            }
            $profile = $state['profile'];
            unset($state['studyCache'], $state['marks'], $state['marksAt']);
            $writeCache = $legacy || $nextCache !== $previous;
            $cacheJson = $expires = null;
            if ($writeCache) {
                [$cacheJson, $expires] = self::packCache($nextCache, $previous);
            }
            DB::transaction(
                static function () use ($credential, $state, $initial, $writeCache, $cacheJson, $expires): void {
                    // Use the same lock order as interactive login. A response for an old login may not enter the cache.
                    DB::one(
                        'SELECT id FROM provider_connections WHERE id=? FOR UPDATE',
                        [$credential['connection']]
                    );
                    $actual = DB::one(
                        'SELECT ciphertext FROM provider_credentials WHERE id=? FOR UPDATE',
                        [$credential['id']]
                    );
                    if (
                        !isset($actual['ciphertext'])
                        || !hash_equals($credential['ciphertext'], $actual['ciphertext'])
                    ) {
                        throw new ApiError(
                            409,
                            'BARS_SESSION_CHANGED',
                            'Подключение БАРС изменилось во время обновления.'
                        );
                    }
                    $changes = $params = [];
                    if ($state !== $initial) {
                        $changes[] = 'ciphertext=?,key_version=?';
                        $params[] = Crypto::encryptCache(json_encode($state, JSON_THROW_ON_ERROR));
                        $params[] = Config::get('TOKEN_KEY_ID', 'v1');
                    }
                    if ($writeCache) {
                        $changes[] = 'study_cache_ciphertext=?,study_cache_expires_at=?';
                        $params[] = $expires === null ? null : Crypto::encryptCache($cacheJson);
                        $params[] = $expires;
                    }
                    if ($changes) {
                        DB::run(
                            'UPDATE provider_credentials SET ' . implode(',', $changes) . ' WHERE id=?',
                            [...$params, $credential['id']]
                        );
                    }
                }
            );
            return $result;
        } finally {
            if ($journalLease !== null) {
                $journalLease->release();
            } else {
                DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
            }
        }
    }
}
