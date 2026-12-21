<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use DateTimeZone;
use PDOException;
use StudPulse\Bars\{BarsStatistics, ProviderResult};
use StudPulse\Database\DB;
/**
 * Ведёт локальные записи группового рейтинга и наблюдения студентов.
 */
final class GroupRating
{
    private const MEMBER_JOINS = "JOIN academic_groups g ON g.id=m.group_id AND g.archived_at IS NULL
        JOIN universities v ON v.id=g.university_id AND v.code='mpei'
        JOIN terms t ON t.id=m.term_id AND t.university_id=g.university_id AND t.archived_at IS NULL
            AND REPLACE(t.academic_year,'/','-')=REPLACE(g.academic_year,'/','-')
            AND DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','+03:00')) BETWEEN t.begins_at AND t.ends_at";
    private const MEMBER_DATES = 'm.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6) AND m.verified_at<=UTC_TIMESTAMP(6)';
    public static function scope(string $user): ?array
    {
        $rows = DB::all(
            "SELECT DISTINCT m.group_id,m.term_id,g.canonical_code,t.academic_year,t.season,t.begins_at,t.ends_at
            FROM group_memberships m "
                . self::MEMBER_JOINS
                . "
            JOIN users u ON u.id=m.user_id AND u.status='active'
            WHERE m.user_id=? AND "
                . self::MEMBER_DATES
                . ' LIMIT 2',
            [$user]
        );
        return count($rows) === 1 ? $rows[0] : null;
    }
    public static function controlHistory(?string $group): array
    {
        return DB::all(
            "WITH scopes AS (
                SELECT DISTINCT m.user_id,m.group_id,m.term_id,g.canonical_code,t.academic_year,t.season,t.begins_at,t.ends_at
                FROM group_memberships m " . self::MEMBER_JOINS . "
                JOIN users u ON u.id=m.user_id AND u.status='active' AND u.university_verified_at IS NOT NULL
                WHERE " . self::MEMBER_DATES . "
            ), verified AS (
                SELECT scopes.*,COUNT(*) OVER (PARTITION BY user_id) AS scope_count
                FROM scopes
            )
            SELECT v.group_id,v.term_id,v.canonical_code,v.academic_year,v.season,v.begins_at,v.ends_at,
                w.observed_state->'$.entries' AS entries,w.observed_state->>'$.group' AS observed_group,
                w.observed_state->>'$.context' AS observed_term,w.observed_state->>'$.observedAt' AS observed_at
            FROM verified v JOIN bars_academic_watch w ON w.user_id=v.user_id
            WHERE v.scope_count=1 AND w.resource='rating-history' AND w.observed_state IS NOT NULL
                AND (? IS NULL OR v.canonical_code=?)
            ORDER BY observed_at DESC,v.user_id",
            [$group, $group]
        );
    }
    public static function reportCandidates(int $retrySeconds, int $freshSeconds): array
    {
        return DB::all(
            "SELECT u.id,u.external_subject,u.provider,u.display_name,m.group_id,m.term_id,g.canonical_code,
                t.academic_year,t.season,t.begins_at,t.ends_at,
                MAX(CASE m.role WHEN 'headman' THEN 2 WHEN 'deputy' THEN 1 ELSE 0 END) AS role_priority,
                MAX(r.source_user_id=m.user_id) AS last_source
            FROM group_memberships m "
                . self::MEMBER_JOINS
                . "
            JOIN users u ON u.id=m.user_id AND u.status='active' AND u.provider='bars' AND u.university_verified_at IS NOT NULL
            JOIN provider_connections c ON c.user_id=u.id AND c.provider='bars' AND c.connection_status='connected'
            JOIN provider_credentials s ON s.connection_id=c.id AND s.expires_at>UTC_TIMESTAMP(6)
            LEFT JOIN group_rating_reports r ON r.group_id=m.group_id AND r.term_id=m.term_id
            WHERE "
                . self::MEMBER_DATES
                . "
              AND (r.checked_at IS NULL OR r.checked_at<=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))
              AND (
                r.report_at IS NULL
                OR r.last_error IS NOT NULL
                OR r.report_at<=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6))
              )
            GROUP BY u.id,u.external_subject,u.provider,u.display_name,m.group_id,m.term_id,g.canonical_code,
                t.academic_year,t.season,t.begins_at,t.ends_at,r.checked_at
            ORDER BY r.checked_at,m.group_id,m.term_id,last_source DESC,role_priority DESC,
                CRC32(CONCAT(u.id,COALESCE(r.checked_at,'')))
            LIMIT 80",
            [-$retrySeconds, -$freshSeconds]
        );
    }
    public static function controlReminderMembers(string $day, ?string $user): array
    {
        return DB::all(
            "WITH members AS (
                SELECT DISTINCT m.user_id,m.group_id,m.term_id,g.canonical_code,t.begins_at,t.ends_at
                FROM group_memberships m " . self::MEMBER_JOINS . "
                JOIN users u ON u.id=m.user_id AND u.status='active'
                WHERE " . self::MEMBER_DATES . " AND (? IS NULL OR m.user_id=?)
            )
            SELECT m.*,p.preferences->'$.subgroups' AS subgroups,
                COALESCE(p.preferences->>'$.notifications.controlReminders','true')='true' AS reminders,
                EXISTS (SELECT 1 FROM notifications n WHERE n.recipient_user_id=m.user_id
                    AND n.type='control_reminder' AND n.deleted_at IS NULL AND n.expires_at>UTC_TIMESTAMP(6)) AS active_reminder
            FROM members m LEFT JOIN user_preferences p ON p.user_id=m.user_id
            WHERE ? BETWEEN m.begins_at AND m.ends_at
            AND NOT EXISTS (SELECT 1 FROM members peer WHERE peer.user_id=m.user_id
                AND (peer.group_id<>m.group_id OR peer.term_id<>m.term_id))
            AND (EXISTS (SELECT 1 FROM km WHERE group_id=m.group_id AND term_id=m.term_id)
                OR EXISTS (SELECT 1 FROM notifications n WHERE n.recipient_user_id=m.user_id
                    AND n.type='control_reminder' AND n.deleted_at IS NULL AND n.expires_at>UTC_TIMESTAMP(6)))",
            [$user, $user, $day]
        );
    }
    public static function erase(string $user): void
    {
        DB::run('DELETE FROM group_rating_profiles WHERE user_id=?', [$user]);
    }
    public static function board(array $scope, ?array $report = null): array
    {
        $catalog = GroupRatingReport::subjectCatalog($scope);
        $rows = self::rows($scope, $report, $catalog, includeStudyRating: true);
        [$subjects] = self::subjectData($scope, $rows, $catalog);
        return [
            'items' => self::ranked($scope, $rows, null),
            'subjects' => array_values($subjects),
        ];
    }
    public static function subjectBoard(array $scope, string $subject, ?array $report): ?array
    {
        $catalog = GroupRatingReport::subjectCatalog($scope);
        $rows = self::rows($scope, $report, $catalog);
        [$subjects, $scores, $grades] = self::subjectData($scope, $rows, $catalog, $subject);
        if (!isset($subjects[$subject])) {
            return null;
        }
        foreach ($rows as &$row) {
            $row['subject_score'] = $scores[$row['user_id']] ?? null;
        }
        unset($row);
        return [
            'subject' => $subjects[$subject],
            'subjects' => array_values($subjects),
            'items' => array_map(
                static fn(array $row): array => [
                    'id' => $row['user_id'],
                    'name' => $row['display_name'],
                    'score' => $row['subject_score'],
                    'position' => $row['position'],
                    'grades' => $grades[$row['user_id']] ?? [],
                ],
                self::standings($rows, 'subject_score')
            ),
        ];
    }
    public static function card(array $scope, string $user, ?array $report = null, ?array $ownSubjects = null): ?array
    {
        $catalog = GroupRatingReport::subjectCatalog($scope);
        $rows = self::rows($scope, $report, $catalog, includeStudyRating: true);
        $card = self::ranked($scope, $rows, $user, $ownSubjects, $catalog)[0] ?? null;
        if ($card === null) {
            return null;
        }
        [$subjects] = self::subjectData($scope, $rows, $catalog);
        return $card + ['subjectLinks' => array_values($subjects)];
    }
    public static function mayView(string $viewer, string $user): bool
    {
        $row = DB::one(
            'SELECT COUNT(DISTINCT m.user_id) AS members,COUNT(DISTINCT m.group_id,m.term_id) AS scopes
            FROM group_memberships m ' . self::MEMBER_JOINS . "
            JOIN users u ON u.id=m.user_id AND u.status='active'
            WHERE m.user_id IN (?,?) AND " . self::MEMBER_DATES,
            [$viewer, $user]
        );
        return (int) $row['scopes'] === 1 && (int) $row['members'] === (strcasecmp($viewer, $user) === 0 ? 1 : 2);
    }
    private static function rows(array $scope, ?array $report, array $catalog, bool $includeStudyRating = false): array
    {
        $fields = '';
        $parameters = [$scope['group_id'], $scope['term_id']];
        if ($includeStudyRating && ($semester = self::semesterKey($scope)) !== null) {
            // Последнее значение метрики БАРС за семестр читается только для проверенных аккаунтов.
            $fields = ", (SELECT p.value FROM bars_rating_points p
                WHERE c.external_subject IS NOT NULL AND p.user_id=c.user_id AND p.semester=? AND p.metric='study'
                ORDER BY p.observed_date DESC LIMIT 1) AS study_rating";
            $parameters[] = $semester;
        }
        $rows = DB::all(
            "WITH candidates AS (
            SELECT DISTINCT m.user_id,m.group_id,m.term_id,u.display_name,
                CASE WHEN u.provider='bars' THEN u.external_subject END AS external_subject
            FROM group_memberships m
            JOIN users u ON u.id=m.user_id AND u.status='active'
            WHERE m.group_id=? AND m.term_id=? AND "
                . self::MEMBER_DATES
                . "
        ), verified AS (
            SELECT m.user_id FROM group_memberships m JOIN candidates c ON c.user_id=m.user_id "
                . self::MEMBER_JOINS
                . "
            WHERE "
                . self::MEMBER_DATES
                . "
            GROUP BY m.user_id
            HAVING COUNT(DISTINCT m.group_id,m.term_id)=1 AND MAX(m.group_id=c.group_id AND m.term_id=c.term_id)=1
        )
        SELECT c.*,r.observed_at,r.subjects_json,r.absence_count AS absences,
            r.attendance_json,r.attendance_observed_at $fields
        FROM candidates c JOIN verified v ON v.user_id=c.user_id
        LEFT JOIN group_rating_profiles r ON r.user_id=c.user_id AND r.group_id=c.group_id AND r.term_id=c.term_id",
            $parameters
        );
        $subjectIds = GroupRatingReport::subjectIds($catalog);
        if ($report !== null) {
            $rows = GroupRatingReport::merge($rows, $scope, $report, $subjectIds);
        }
        // Для мест и ссылок карточки используется один и тот же разбор снимка.
        foreach ($rows as &$row) {
            $row['subjects'] = GroupRatingReport::bindSubjectIds(
                $row['subjects'] ?? self::decode($row['subjects_json'] ?? null),
                $subjectIds
            );
            unset($row['subjects_json']);
        }
        unset($row);
        return $rows;
    }
    private static function standings(array $rows, string $field): array
    {
        $general = $field === 'ranking_average';
        foreach ($rows as &$row) {
            $name = mb_strtolower($row['display_name']);
            $row['sort_name'] = $general ? str_replace('ё', 'е', $name) : $name;
            if ($general) {
                $row['study_rating'] = BarsStatistics::ratingValue($row['study_rating'] ?? null);
                $row['sort_rating'] = $row['study_rating'] === null ? null : (float) $row['study_rating'];
            }
        }
        unset($row);
        usort(
            $rows,
            static fn(array $left, array $right): int =>
                (($right[$field] !== null) <=> ($left[$field] !== null))
                ?: ($right[$field] <=> $left[$field])
                ?: ($general && $left[$field] !== null
                    ? (isset($right['sort_rating']) <=> isset($left['sort_rating']))
                        ?: ($right['sort_rating'] <=> $left['sort_rating'])
                    : 0)
                ?: strnatcmp($left['sort_name'], $right['sort_name'])
                ?: strcmp($left['user_id'], $right['user_id'])
        );
        $previous = null;
        $position = null;
        foreach ($rows as $index => &$row) {
            $score = $row[$field];
            if ($score !== null && ($general || $score !== $previous)) {
                $position = $index + 1;
                $previous = $score;
            }
            $row['position'] = $score === null ? null : $position;
            unset($row['sort_name'], $row['sort_rating']);
        }
        unset($row);
        return $rows;
    }
    private static function subjectKey(array $scope, string $key): string
    {
        return hash('sha256', $scope['group_id'] . ':' . $scope['term_id'] . ':' . $key);
    }
    private static function subjectData(array $scope, array $rows, array $catalog, ?string $requested = null): array
    {
        $subjects = [];
        foreach ($catalog as $entry) {
            $id = self::subjectKey($scope, 'id:' . $entry['id']);
            $subjects[$id] = ['id' => $id, 'title' => $entry['title']];
        }
        $scores = [];
        $grades = [];
        foreach ($rows as $row) {
            $selected = [];
            foreach ($row['subjects'] as $subject) {
                $key = GroupRatingGrades::comparisonKey($subject);
                if ($key !== null) {
                    $id = self::subjectKey($scope, $key);
                    $subjects[$id] ??= ['id' => $id, 'title' => $subject['title']];
                    if ($id === $requested) {
                        $selected[] = $subject;
                        $grades[$row['user_id']][] = GroupRatingGrades::publicSubject($subject);
                    }
                }
            }
            if ($selected) {
                $rowScores = GroupRatingGrades::subjectScores($selected);
                $scores[$row['user_id']] = reset($rowScores);
            }
        }
        uasort(
            $subjects,
            static fn(array $left, array $right): int =>
                strnatcmp(mb_strtolower($left['title']), mb_strtolower($right['title'])) ?: strcmp($left['id'], $right['id'])
        );
        return [$subjects, $scores, $grades];
    }
    private static function ranked(array $scope, array $rows, ?string $target, ?array $ownSubjects = null, array $catalog = []): array
    {
        $cohort = [];
        foreach ($rows as &$row) {
            $subjects = $row['subjects'];
            $assessmentAverage = GroupRatingGrades::assessmentAverage($subjects);
            $row['ranking_average'] = $assessmentAverage ?? $row['report_average'] ?? null;
            $row['average_source'] = $assessmentAverage !== null
                ? 'assessments'
                : ($row['ranking_average'] === null ? null : $row['report_average_source']);
            if ($target !== null) {
                $cohort[$row['user_id']] = $subjects;
            }
        }
        unset($row);
        $items = [];
        foreach (self::standings($rows, 'ranking_average') as $row) {
            if ($target !== null && $row['user_id'] !== $target) {
                continue;
            }
            $profile = [
                'id' => $row['user_id'],
                'name' => $row['display_name'],
                'average' => $row['ranking_average'],
                'averageSource' => $row['average_source'],
                'position' => $row['position'],
                'observedAt' => empty($row['observed_at']) ? null : gmdate('c', strtotime($row['observed_at'] . ' UTC')),
                'studyRating' => $row['study_rating'],
            ];
            if ($target !== null) {
                $subjects = $ownSubjects !== null
                    ? GroupRatingReport::bindSubjectIds($ownSubjects, GroupRatingReport::subjectIds($catalog))
                    : $row['subjects'];
                foreach ($subjects as &$subject) {
                    $key = GroupRatingGrades::comparisonKey($subject);
                    $subject['ratingId'] = $key === null ? null : self::subjectKey($scope, $key);
                }
                unset($subject);
                $profile['subjects'] = GroupRatingGrades::subjectPlaces($subjects, [$target => $subjects] + $cohort);
                $count = isset($row['absences']) ? (int) $row['absences'] : null;
                $profile['attendance'] = self::decode($row['attendance_json'] ?? null) ?: ($count === null ? null : ['total' => $count, 'subjects' => []]);
            }
            $items[] = $profile;
        }
        return $items;
    }
    public static function matchesTerm(array $scope, mixed $label): bool
    {
        return self::semesterKey($scope) === BarsStatistics::semesterKey($label ?? '');
    }
    private static function semesterKey(array $scope): ?string
    {
        $season = match ($scope['season']) {
            'autumn', 'fall' => 'осень',
            'spring' => 'весна',
            default => null,
        };
        return $season === null ? null : str_replace('-', '/', $scope['academic_year']) . ', ' . $season;
    }
    public static function ownProgress(string $user, array $scope, ?array $report = null): array
    {
        $row = DB::one(
            'SELECT r.absence_count,r.attendance_json,r.attendance_observed_at,u.external_subject
        FROM users u LEFT JOIN group_rating_profiles r ON r.user_id=u.id AND r.group_id=? AND r.term_id=?
        WHERE u.id=?',
            [$scope['group_id'], $scope['term_id'], $user]
        );
        $attendance = self::decode($row['attendance_json'] ?? null);
        if ($report && isset($row['external_subject'])) {
            foreach (GroupRatingReport::entries($report) as $entry) {
                if (
                    ($key = GroupRatingReport::externalKey($entry['externalId'] ?? null)) !== null
                    && $key === GroupRatingReport::externalKey($row['external_subject'])
                ) {
                    $attendance = GroupRatingReport::preferredAttendance($entry, $row['attendance_observed_at'] ?? null) ?? $attendance;
                    break;
                }
            }
        }
        return [
            'absenceCount' => isset($attendance['total']) ? (int) $attendance['total'] : (isset($row['absence_count']) ? (int) $row['absence_count'] : null),
            'excusedAbsences' => $attendance['excused'] ?? null,
            'excusedAbsenceUnit' => $attendance['unit'] ?? null,
        ];
    }
    public static function captureAttendance(string $user, ProviderResult $result): void
    {
        $attendance = $result->details['attendance'] ?? [];
        $observed = $result->observedTime();
        if (
            !$observed
            || !empty($result->details['stale'])
            || !is_array($attendance)
            || empty($attendance['summaryAvailable'])
            || !isset($attendance['total'])
            || !is_int($attendance['total'])
            || $attendance['total'] < 0
        ) {
            return;
        }
        $total = $attendance['total'];
        $absences = $attendance['absences'] ?? [];
        $dates = is_array($absences) ? array_values(array_filter(array_column($absences, 'date'), 'is_string')) : [];
        if (
            empty($attendance['summaryFromTotals'])
            && (empty($attendance['detailsAvailable']) || count($dates) !== $total)
        ) {
            return;
        }
        $day = $observed->setTimezone(new DateTimeZone('Europe/Moscow'))->format('Y-m-d');
        $at = $observed->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        try {
            DB::transaction(
                static function () use ($user, $attendance, $dates, $day, $at, $total): void {
                    DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
                    $scope = self::scope($user);
                    if (
                        !$scope
                        || $day < $scope['begins_at']
                        || $day > $scope['ends_at']
                        || $dates && (min($dates) < $scope['begins_at'] || max($dates) > $scope['ends_at'])
                    ) {
                        return;
                    }
                    $row = self::profileForWrite($user, $scope);
                    if (isset($row['attendance_observed_at']) && $row['attendance_observed_at'] > $at) {
                        return;
                    }
                    $summary = self::encode(
                        array_intersect_key(
                            $attendance,
                            array_flip(
                                [
                                    'total',
                                    'excused',
                                    'unclassified',
                                    'unit',
                                    'subjects',
                                ]
                            )
                        )
                    );
                    DB::run(
                        'UPDATE group_rating_profiles SET absence_count=?,attendance_json=?,attendance_observed_at=? WHERE user_id=?',
                        [$total, $summary, $at, $user]
                    );
                }
            );
        } catch (PDOException $error) {
            if (in_array((int) ($error->errorInfo[1] ?? 0), [1054, 1146], true)) {
                throw $error;
            }
            error_log('StudPulse group attendance snapshot: ' . (int) ($error->errorInfo[1] ?? 0));
        }
    }
    public static function capture(string $user, ProviderResult $result, ?callable $isLatest = null): ?array
    {
        $time = $result->observedTime();
        if (
            !$time
            || !empty($result->details['stale'])
            || BarsStatistics::semesterKey($result->details['semester'] ?? null) === ''
        ) {
            return null;
        }
        $data = GroupRatingGrades::summarize($result);
        // Пустая или нераспознанная страница не должна затирать предыдущие данные.
        // Явные пустые оценки в прочитанной ведомости, напротив, заменяют прежние баллы.
        if (!$data['subjects']) {
            $states = array_column($result->items, 'grade_state');
            if (!$states || count($states) !== count($result->items) || array_diff($states, ['missing', 'unconfirmed'])) {
                return null;
            }
        }
        $observed = $time->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');
        try {
            return DB::transaction(
                static function () use ($user, $result, $data, $observed, $isLatest): ?array {
                    DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
                    $scope = self::scope($user);
                    if (!$scope || !self::matchesTerm($scope, $result->details['semester'])) {
                        return null;
                    }
                    $row = self::profileForWrite($user, $scope);
                    // DATETIME хранит секунды. При совпадении сверяем версию с кешем под блокировкой профиля.
                    if (isset($row['observed_at']) && ($row['observed_at'] > $observed
                        || $row['observed_at'] === $observed && (!$isLatest || !$isLatest()))) {
                        return $scope;
                    }
                    DB::run(
                        'UPDATE group_rating_profiles SET average_score=?,subjects_json=?,observed_at=? WHERE user_id=?',
                        [$data['average'], self::encode($data['subjects']), $observed, $user]
                    );
                    return $scope;
                }
            );
        } catch (PDOException $error) {
            if (in_array((int) ($error->errorInfo[1] ?? 0), [1054, 1146], true)) {
                throw $error;
            }
            error_log('StudPulse group rating snapshot: ' . (int) ($error->errorInfo[1] ?? 0));
            return null;
        }
    }
    private static function profileForWrite(string $user, array $scope): array
    {
        $row = DB::one(
            'SELECT group_id,term_id,observed_at,attendance_observed_at FROM group_rating_profiles WHERE user_id=? FOR UPDATE',
            [$user]
        );
        if ($row && $row['group_id'] === $scope['group_id'] && $row['term_id'] === $scope['term_id']) {
            return $row;
        }
        DB::run(
            'INSERT INTO group_rating_profiles(user_id,group_id,term_id) VALUES(?,?,?) AS incoming
        ON DUPLICATE KEY UPDATE group_id=incoming.group_id,term_id=incoming.term_id,
        average_score=NULL,subjects_json=NULL,observed_at=NULL,absence_count=NULL,attendance_json=NULL,attendance_observed_at=NULL',
            [$user, $scope['group_id'], $scope['term_id']]
        );
        return [];
    }
    private static function decode(?string $value): array
    {
        $data = $value === null ? null : json_decode($value, true, 32, JSON_THROW_ON_ERROR);
        return is_array($data) ? $data : [];
    }
    private static function encode(array $value): string
    {
        return json_encode($value, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
    }
}
