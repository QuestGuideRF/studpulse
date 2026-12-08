<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Bars\{BarsClient, BarsJournal, BarsOfficialAdapter};
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\{ApiError, Request};
use StudPulse\Security\Auth;

/**
 * Собирает групповой рейтинг из официальных ведомостей и связанных учебных данных.
 */
final class GroupRatingReport
{
    private const REFRESH_SECONDS = 900;
    private const RETRY_SECONDS = 120;

    public static function get(array $scope): ?array
    {
        return DB::one(
            'SELECT roster,report_at,checked_at FROM group_rating_reports WHERE group_id=? AND term_id=?',
            [$scope['group_id'], $scope['term_id']]
        );
    }

    public static function due(?array $report, bool $force = false): bool
    {
        if ($report === null) {
            return true;
        }

        $now = time();
        if (strtotime($report['checked_at'] . ' UTC') > $now - self::RETRY_SECONDS) {
            return false;
        }

        return $force || !$report['report_at'] || strtotime($report['report_at'] . ' UTC') <= $now - self::REFRESH_SECONDS;
    }

    public static function refresh(array $scope, BarsOfficialAdapter $adapter, bool $force = false): ?string
    {
        $key = 'rating-report:' . substr(hash('sha256', $scope['group_id'] . ':' . $scope['term_id']), 0, 40);
        if (!(int) DB::one('SELECT GET_LOCK(?,0) AS acquired', [$key])['acquired']) {
            return 'Ведомость группы уже обновляется.';
        }

        try {
            $previous = self::get($scope);
            if (!self::due($previous, $force)) {
                return null;
            }

            DB::run(
                'INSERT INTO group_rating_reports(group_id,term_id,roster,checked_at) VALUES(?,?,JSON_ARRAY(),UTC_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE checked_at=UTC_TIMESTAMP(6)',
                [$scope['group_id'], $scope['term_id']]
            );
            [$roster, $scores, $attendance, $warnings] = $adapter->withGroupReportClient(
                $scope,
                static function (BarsClient $client, string $studentId) use ($scope): array {
                    $participants = [];
                    foreach ($client->groupRoster($scope['canonical_code']) as $student) {
                        $key = self::externalKey($student['external_id'] ?? null);
                        if ($key !== null) {
                            $participants[$key] ??= $student;
                        }
                    }

                    $roster = array_values($participants);
                    if (!$roster) {
                        throw new ApiError(
                            502,
                            'BARS_GROUP_ROSTER',
                            'БАРС пока не вернул список студентов группы.'
                        );
                    }
                    if (!isset($participants[self::externalKey($studentId)])) {
                        throw new ApiError(
                            403,
                            'BARS_GROUP_REPORT_ACCESS',
                            'Ведомость БАРС не подтверждает принадлежность профиля к группе.'
                        );
                    }

                    $warnings = [];
                    $scores = self::fetchReport(
                        static fn(): ?array => $client->groupGradeReport($scope, $roster),
                        'Оценки',
                        $warnings
                    );
                    $attendance = self::fetchReport(
                        static fn(): ?array => $client->groupAttendanceReport($scope, $roster),
                        'Посещаемость',
                        $warnings
                    );
                    if ($attendance !== null && count($attendance) < count($roster)) {
                        $warnings[] = 'БАРС подтвердил посещаемость для ' . count($attendance) . ' из ' . count($roster)
                            . ' участников группы.';
                    }
                    return [$roster, $scores, $attendance, $warnings];
                }
            );
            self::store($scope, $roster, $scores, $attendance, $previous);

            return $warnings ? implode(' ', $warnings) : null;
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$key]);
        }
    }

    public static function poll(float $deadline): void
    {
        if (Config::get('BARS_PROVIDER_MODE') !== 'official') {
            return;
        }

        $candidates = GroupRating::reportCandidates(self::RETRY_SECONDS, self::REFRESH_SECONDS);
        if (!$candidates) {
            return;
        }

        $group = $candidates[0];
        $headman = BarsJournal::cachedHeadman($group['canonical_code']);
        if ($headman !== null) {
            $headmanKey = BarsJournal::personKey($headman, $group['canonical_code']);
            $candidates = array_values(
                array_filter(
                    $candidates,
                    static fn(array $row): bool => $row['group_id'] === $group['group_id'] && $row['term_id'] === $group['term_id']
                )
            );
            usort(
                $candidates,
                static fn(array $a, array $b): int => (BarsJournal::personKey($b['display_name'], $group['canonical_code']) === $headmanKey) <=> (BarsJournal::personKey($a['display_name'], $group['canonical_code']) === $headmanKey)
            );
        }
        foreach ($candidates as $candidate) {
            if (microtime(true) >= $deadline) {
                return;
            }

            $scope = GroupRating::scope($candidate['id']);
            if (
                !$scope
                || $scope['group_id'] !== $candidate['group_id']
                || $scope['term_id'] !== $candidate['term_id']
            ) {
                continue;
            }
            $actor = new Auth(new Request(), false);
            $actor->user = $candidate;

            try {
                self::refresh($scope, new BarsOfficialAdapter($actor, $deadline));
            } catch (ApiError) {
            }

            return;
        }
    }

    private static function fetchReport(callable $fetch, string $name, array &$warnings): ?array
    {
        try {
            $result = $fetch();
            if ($result === null) {
                $warnings[] = "БАРС вернул отчёт «{$name}» в неизвестном формате.";
            }
            return $result;
        } catch (ApiError $error) {
            if ($error->errorCode === 'BARS_LOGIN_REQUIRED') {
                throw $error;
            }

            $warnings[] = "Отчёт «{$name}». " . $error->getMessage();

            return null;
        }
    }

    private static function store(array $scope, array $roster, ?array $scores, ?array $attendance, ?array $previous): void
    {
        $oldEntries = [];
        foreach ($previous ? self::entries($previous) : [] as $old) {
            $key = self::externalKey($old['externalId'] ?? null);
            if ($key !== null) {
                $oldEntries[$key] = $old;
            }
        }

        $now = gmdate('Y-m-d H:i:s');
        $reportAt = $scores !== null ? $now : $previous['report_at'] ?? null;
        $entries = [];
        foreach ($roster as $student) {
            $id = $student['external_id'];
            $key = self::externalKey($id);
            if ($key === null || isset($entries[$key])) {
                continue;
            }
            $lastEntry = $oldEntries[$key] ?? [];
            $entry = [
                'externalId' => $lastEntry['externalId'] ?? $id,
                'name' => $student['display_name'],
                'subjects' => $scores[$id] ?? $lastEntry['subjects'] ?? [],
            ];
            if (isset($attendance[$id])) {
                $entry['attendance'] = $attendance[$id];
                $entry['attendanceAt'] = $now;
            } elseif (isset($lastEntry['attendance'])) {
                $entry['attendance'] = $lastEntry['attendance'];
                $entry['attendanceAt'] = $lastEntry['attendanceAt'] ?? null;
            }
            $entries[$key] = $entry;
        }

        DB::run(
            'UPDATE group_rating_reports SET roster=CAST(CONVERT(? USING utf8mb4) AS JSON),report_at=?,checked_at=UTC_TIMESTAMP(6) WHERE group_id=? AND term_id=?',
            [
                json_encode(array_values($entries), JSON_THROW_ON_ERROR),
                $reportAt,
                $scope['group_id'],
                $scope['term_id'],
            ]
        );
    }

    public static function subjectIds(array $scope): array
    {
        $rows = DB::all(
            'SELECT id,title,short_title FROM subjects WHERE group_id=? AND term_id=? AND archived_at IS NULL',
            [$scope['group_id'], $scope['term_id']]
        );
        $map = [];
        foreach ($rows as $row) {
            foreach ([$row['title'], $row['short_title']] as $title) {
                $key = self::subjectTitleKey((string) $title);
                if ($key === '') {
                    continue;
                }
                if (!array_key_exists($key, $map)) {
                    $map[$key] = $row['id'];
                } elseif ($map[$key] !== $row['id']) {
                    $map[$key] = null;
                }
            }
        }

        return $map;
    }

    public static function bindSubjectIds(array $subjects, array $map): array
    {
        $subjects = array_values(
            array_filter(
                $subjects,
                static fn($subject): bool => is_array($subject) && is_string($subject['title'] ?? null)
            )
        );
        foreach ($subjects as &$subject) {
            $key = self::subjectTitleKey($subject['title']);
            $id = $key === '' ? null : $map[$key] ?? null;
            unset($subject['subjectId'], $subject['comparisonKey']);
            if (is_string($id)) {
                $subject['subjectId'] = $id;
            } elseif ($key !== '' && !array_key_exists($key, $map)) {
                $subject['comparisonKey'] = $key;
            }
        }

        unset($subject);
        return $subjects;
    }

    private static function subjectTitleKey(string $title): string
    {
        $title = str_replace('ё', 'е', mb_strtolower($title));

        return trim(preg_replace('/[^\p{L}\p{N}]+/u', ' ', $title));
    }

    public static function entries(array $report): array
    {
        $entries = json_decode($report['roster'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);

        return is_array($entries) ? array_values(array_filter($entries, 'is_array')) : [];
    }

    public static function preferredAttendance(array $entry, ?string $personalObservedAt): ?array
    {
        return is_array($entry['attendance'] ?? null) && is_int($entry['attendance']['total'] ?? null) && $entry['attendance']['total'] >= 0 && ($personalObservedAt === null || ($entry['attendanceAt'] ?? '') >= $personalObservedAt) ? $entry['attendance'] : null;
    }

    public static function merge(array $rows, array $scope, array $report): array
    {
        $participants = [];
        foreach (self::entries($report) as $entry) {
            $external = self::externalKey($entry['externalId'] ?? null);
            if ($external !== null) {
                $participants[$external] ??= $entry;
            }
        }

        if (!$participants) {
            return $rows;
        }

        $accounts = array_column($rows, null, 'user_id');
        $local = [];
        foreach ($rows as $row) {
            $key = self::externalKey($row['external_subject'] ?? null);
            if ($key !== null) {
                $local[$key] = $row['user_id'];
            }
        }
        foreach ($participants as $external => $entry) {
            $linked = $local[$external] ?? null;
            $subjects = is_array($entry['subjects'] ?? null) ? $entry['subjects'] : [];
            $attendance = self::preferredAttendance($entry, null);
            $reportAverage = GroupRatingGrades::reportAverage($subjects);
            if ($linked === null) {
                $id = self::studentId($scope, (string) $entry['externalId']);
                $accounts[$id] = [
                    'user_id' => $id,
                    'display_name' => is_string($entry['name'] ?? null) ? $entry['name'] : '',
                    'external_subject' => null,
                    'average_score' => $reportAverage,
                    'observed_at' => $report['report_at'] ?? null,
                    'subjects_json' => json_encode($subjects, JSON_THROW_ON_ERROR),
                    'attendance_json' => $attendance === null ? null : json_encode($attendance, JSON_THROW_ON_ERROR),
                    'attendance_observed_at' => $entry['attendanceAt'] ?? null,
                    'absences' => $attendance['total'] ?? null,
                    'rank_subjects' => $subjects,
                ];
                continue;
            }
            $row =& $accounts[$linked];
            $reportAt = $report['report_at'] ?? null;
            $preferReport = $reportAt !== null && ($row['observed_at'] === null || $reportAt >= $row['observed_at']);
            if ($reportAverage !== null && ($row['average_score'] === null || $preferReport)) {
                $row['average_score'] = $reportAverage;
                $row['observed_at'] = $reportAt;
            }
            if ($subjects) {
                $personal = json_decode($row['subjects_json'] ?? 'null', true, 32, JSON_THROW_ON_ERROR);
                $personal = is_array($personal) ? $personal : [];
                $merged = $preferReport ? self::mergeSubjects($subjects, $personal) : self::mergeSubjects($personal, $subjects);
                $row['subjects_json'] = json_encode($merged, JSON_THROW_ON_ERROR);
                $row['observed_at'] ??= $reportAt;
            }
            if (
                $attendance !== null
                && (($row['attendance_observed_at'] ?? null) === null || ($entry['attendanceAt'] ?? '') >= ($row['attendance_observed_at'] ?? ''))
            ) {
                $row['attendance_json'] = json_encode($attendance, JSON_THROW_ON_ERROR);
                $row['absences'] = $attendance['total'] ?? null;
                $row['attendance_observed_at'] = $entry['attendanceAt'] ?? $row['attendance_observed_at'];
            }
            unset($row);
        }

        return array_values($accounts);
    }

    private static function mergeSubjects(array $primary, array $secondary): array
    {
        $byTitle = static function (array $subjects): array {
            $keys = [];
            foreach ($subjects as $index => $subject) {
                if (!is_string($subject['title'] ?? null)) {
                    continue;
                }
                $key = self::subjectTitleKey($subject['title']);
                if ($key !== '') {
                    $keys[$key][] = $index;
                }
            }

            return $keys;
        };
        $primaryTitles = $byTitle($primary);
        $secondaryTitles = $byTitle($secondary);
        foreach ($secondaryTitles as $title => $indexes) {
            $matches = $primaryTitles[$title] ?? [];
            if (!$matches) {
                foreach ($indexes as $index) {
                    $primary[] = $secondary[$index];
                }

                continue;
            }
            if (count($matches) !== 1 || count($indexes) !== 1) {
                continue;
            }
            $subject =& $primary[$matches[0]];
            $other = $secondary[$indexes[0]];
            foreach (['current', 'exam', 'final'] as $kind) {
                $subject[$kind] ??= $other[$kind] ?? null;
            }

            $assessments = is_array($subject['assessments'] ?? null) ? $subject['assessments'] : [];
            $seen = [];
            foreach ($assessments as $assessment) {
                if (is_string($assessment['title'] ?? null)) {
                    $seen[self::subjectTitleKey($assessment['title'])] = true;
                }
            }
            foreach (is_array($other['assessments'] ?? null) ? $other['assessments'] : [] as $assessment) {
                if (!is_string($assessment['title'] ?? null)) {
                    continue;
                }
                $key = self::subjectTitleKey($assessment['title']);
                if ($key === '' || isset($seen[$key])) {
                    continue;
                }
                $assessments[] = $assessment;
                $seen[$key] = true;
            }

            $subject['assessments'] = $assessments;
            unset($subject);
        }

        return $primary;
    }

    public static function externalKey(mixed $value): ?string
    {
        return is_string($value) && trim($value) !== '' ? strtolower(trim($value)) : null;
    }

    private static function studentId(array $scope, string $externalId): string
    {
        $hash = hash('sha256', $scope['group_id'] . ':' . $scope['term_id'] . ':' . $externalId);

        return substr($hash, 0, 8) . '-' . substr($hash, 8, 4) . '-5' . substr($hash, 13, 3) . '-8' . substr($hash, 17, 3) . '-' . substr($hash, 20, 12);
    }
}
