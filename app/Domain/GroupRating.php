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
            AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at";
    private const MEMBER_DATES = 'm.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6) AND m.verified_at<=UTC_TIMESTAMP(6)';

    public static function scope(string $user): ?array
    {
        $rows = DB::all(
            "SELECT DISTINCT m.group_id,m.term_id,g.canonical_code,t.academic_year,t.season,t.begins_at,t.ends_at
            FROM group_memberships m "
                . self::MEMBER_JOINS
                . "
            JOIN users u ON u.id=m.user_id AND u.status='active' AND u.provider='bars'
                AND u.university_verified_at IS NOT NULL
            WHERE m.user_id=? AND "
                . self::MEMBER_DATES
                . ' LIMIT 2',
            [$user]
        );

        return count($rows) === 1 ? $rows[0] : null;
    }

    public static function reportCandidates(int $retrySeconds, int $freshSeconds): array
    {
        return DB::all(
            "SELECT u.id,u.external_subject,u.provider,u.display_name,m.group_id,m.term_id,g.canonical_code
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
              AND (r.report_at IS NULL OR r.report_at<=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(6)))
            ORDER BY r.checked_at,g.id,t.id,(m.role IN ('headman','deputy')) DESC,
                CRC32(CONCAT(m.user_id,COALESCE(r.checked_at,'')))
            LIMIT 40",
            [-$retrySeconds, -$freshSeconds]
        );
    }

    public static function erase(string $user): void
    {
        DB::run('DELETE FROM group_rating_profiles WHERE user_id=?', [$user]);
    }

    public static function board(array $scope, ?array $report = null): array
    {
        return self::ranked($scope, null, $report);
    }

    public static function card(array $scope, string $user, ?array $report = null, ?array $ownSubjects = null): ?array
    {
        return self::ranked($scope, $user, $report, $ownSubjects)[0] ?? null;
    }

    public static function mayView(string $viewer, string $user): bool
    {
        $own = self::scope($viewer);
        $other = self::scope($user);

        return $own !== null && $other !== null && $own['group_id'] === $other['group_id'] && $own['term_id'] === $other['term_id'];
    }

    public static function ownSubjectPlaces(array $scope, string $user, array $subjects, ?array $report): array
    {
        return self::ranked($scope, $user, $report, $subjects)[0]['subjects'] ?? GroupRatingGrades::subjectPlaces($subjects, []);
    }

    private static function ranked(array $scope, ?string $target, ?array $report, ?array $ownSubjects = null): array
    {
        $rows = DB::all(
            "WITH candidates AS (
            SELECT DISTINCT m.user_id,m.group_id,m.term_id,u.display_name,u.external_subject
            FROM group_memberships m
            JOIN users u ON u.id=m.user_id AND u.status='active' AND u.provider='bars'
                AND u.university_verified_at IS NOT NULL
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
        SELECT c.*,r.average_score,r.observed_at,r.subjects_json,r.absence_count AS absences,
            r.attendance_json,r.attendance_observed_at
        FROM candidates c JOIN verified v ON v.user_id=c.user_id
        LEFT JOIN group_rating_profiles r ON r.user_id=c.user_id AND r.group_id=c.group_id AND r.term_id=c.term_id",
            [$scope['group_id'], $scope['term_id']]
        );
        $rows = $report === null ? $rows : GroupRatingReport::merge($rows, $scope, $report);
        foreach ($rows as &$row) {
            $row['average_score'] = GroupRatingGrades::current($row['average_score'] ?? null);
        }

        unset($row);
        usort(
            $rows,
            static fn(array $left, array $right): int => ((($right['average_score'] !== null) <=> ($left['average_score'] !== null) ?: (float) $right['average_score'] <=> (float) $left['average_score']) ?: strnatcmp(mb_strtolower($left['display_name']), mb_strtolower($right['display_name']))) ?: strcmp($left['user_id'], $right['user_id'])
        );
        $subjectIds = $target !== null ? GroupRatingReport::subjectIds($scope) : [];
        $cohort = [];
        foreach ($rows as &$row) {
            $row['subjects'] = self::decode($row['subjects_json'] ?? null);
            $row['attendance'] = self::decode($row['attendance_json'] ?? null);
            if ($target !== null) {
                $row['subjects'] = GroupRatingReport::bindSubjectIds($row['subjects'], $subjectIds);
                $rankSubjects = isset($row['rank_subjects']) ? GroupRatingReport::bindSubjectIds($row['rank_subjects'], $subjectIds) : $row['subjects'];
                $cohort[$row['user_id']] = $rankSubjects;
            }
        }

        unset($row);
        $items = [];
        $scored = 0;
        $position = null;
        $previous = null;
        foreach ($rows as $row) {
            $score = $row['average_score'] === null ? null : (float) $row['average_score'];
            if ($score !== null) {
                if ($previous === null || $score !== $previous) {
                    $position = $scored + 1;
                }
                $previous = $score;
                $scored++;
            }
            if ($target !== null && $row['user_id'] !== $target) {
                continue;
            }
            $profile = [
                'id' => $row['user_id'],
                'name' => $row['display_name'],
                'average' => $score,
                'position' => $score === null ? null : $position,
                'observedAt' => empty($row['observed_at']) ? null : gmdate('c', strtotime($row['observed_at'] . ' UTC')),
            ];
            if ($target !== null) {
                $subjects = $ownSubjects !== null ? GroupRatingReport::bindSubjectIds($ownSubjects, $subjectIds) : $row['subjects'];
                $profile['subjects'] = GroupRatingGrades::subjectPlaces($subjects, [$target => $subjects] + $cohort);
                $count = isset($row['absences']) ? (int) $row['absences'] : null;
                $profile['attendance'] = $row['attendance'] ?: ($count === null ? null : ['total' => $count, 'subjects' => []]);
            }
            $items[] = $profile;
        }

        return $items;
    }

    public static function matchesTerm(array $scope, mixed $label): bool
    {
        $season = match ($scope['season']) {
            'autumn', 'fall' => 'осень',
            'spring' => 'весна',
            default => null,
        };

        return $season !== null && BarsStatistics::semesterKey($label ?? '') === str_replace('-', '/', $scope['academic_year']) . ', ' . $season;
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

    public static function capture(string $user, ProviderResult $result): void
    {
        $time = $result->observedTime();
        if (
            !$time
            || !empty($result->details['stale'])
            || BarsStatistics::semesterKey($result->details['semester'] ?? null) === ''
        ) {
            return;
        }

        $data = GroupRatingGrades::summarize($result);
        if (!$data['subjects']) {
            return;
        }

        $observed = $time->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s');

        try {
            DB::transaction(
                static function () use ($user, $result, $data, $observed): void {
                    DB::one('SELECT id FROM users WHERE id=? FOR UPDATE', [$user]);
                    $scope = self::scope($user);
                    if (!$scope || !self::matchesTerm($scope, $result->details['semester'])) {
                        return;
                    }

                    $row = self::profileForWrite($user, $scope);
                    if (isset($row['observed_at']) && $row['observed_at'] > $observed) {
                        return;
                    }

                    DB::run(
                        'UPDATE group_rating_profiles SET average_score=?,subjects_json=?,observed_at=? WHERE user_id=?',
                        [$data['average'], self::encode($data['subjects']), $observed, $user]
                    );
                }
            );
        } catch (PDOException $error) {
            if (in_array((int) ($error->errorInfo[1] ?? 0), [1054, 1146], true)) {
                throw $error;
            }

            error_log('StudPulse group rating snapshot: ' . (int) ($error->errorInfo[1] ?? 0));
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
