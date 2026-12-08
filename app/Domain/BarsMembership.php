<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Bars\{BarsGroupCode, BarsJournal};
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;

/**
 * Хранит подтверждённую связь студента с учебной группой по данным БАРС.
 */
final class BarsMembership
{
    public const UNLIMITED = '9999-12-31 23:59:59.999999';

    public static function record(string $userId, string $code): void
    {
        $code = BarsGroupCode::from($code);
        if ($code === '') {
            return;
        }

        $scopes = array_values(
            array_filter(
                DB::all(
                    "SELECT g.id AS group_id,t.id AS term_id,g.canonical_code
            FROM academic_groups g
            JOIN universities u ON u.id=g.university_id AND u.code='mpei'
            JOIN terms t ON t.university_id=g.university_id AND REPLACE(t.academic_year,'/','-')=REPLACE(g.academic_year,'/','-')
            WHERE g.archived_at IS NULL AND t.archived_at IS NULL
                AND UTC_DATE() BETWEEN t.begins_at AND t.ends_at"
                ),
                static fn(array $scope): bool => BarsGroupCode::from($scope['canonical_code']) === $code
            )
        );
        if (count($scopes) > 1) {
            $known = DB::all(
                "SELECT DISTINCT group_id,term_id FROM group_memberships
                WHERE user_id=? AND valid_from<=UTC_TIMESTAMP(6) AND valid_to>UTC_TIMESTAMP(6)",
                [$userId]
            );
            $scopes = array_values(
                array_filter(
                    $scopes,
                    static fn(array $scope): bool => in_array(
                        ['group_id' => $scope['group_id'], 'term_id' => $scope['term_id']],
                        $known,
                        true
                    )
                )
            );
            if (count($scopes) !== 1) {
                return;
            }
        }
        $scope = count($scopes) === 1 ? $scopes[0] : null;
        if (!$scope) {
            try {
                $scope = JournalScope::resolve(['code' => $code, 'period' => BarsJournal::currentPeriod()]);
            } catch (ApiError $error) {
                if ($error->errorCode !== 'JOURNAL_PERIOD_UNAVAILABLE') {
                    throw $error;
                }
            }
        }
        if ($scope) {
            DB::run(
                'UPDATE group_memberships m JOIN academic_groups g ON g.id=m.group_id
                JOIN academic_groups current_group ON current_group.id=? AND current_group.university_id=g.university_id
                SET m.valid_to=UTC_TIMESTAMP(6) WHERE m.user_id=? AND m.group_id<>? AND m.term_id=? AND m.valid_to>UTC_TIMESTAMP(6)',
                [$scope['group_id'], $userId, $scope['group_id'], $scope['term_id']]
            );
        }
        $keep = $scope ? DB::one(
            "SELECT id,role,verified_source FROM group_memberships
            WHERE user_id=? AND group_id=? AND term_id=? AND valid_from<=UTC_TIMESTAMP(6) AND valid_to>UTC_TIMESTAMP(6)
                AND (role IN ('headman','deputy') OR (role='student' AND verified_source='bars'))
            ORDER BY (role IN ('headman','deputy')) DESC,verified_at DESC,id DESC LIMIT 1",
            [$userId, $scope['group_id'], $scope['term_id']]
        ) : null;
        DB::run(
            "UPDATE group_memberships SET valid_to=UTC_TIMESTAMP(6)
            WHERE user_id=? AND verified_source='bars' AND id<>? AND valid_to>UTC_TIMESTAMP(6)",
            [$userId, $keep['id'] ?? '']
        );
        if (!$scope) {
            return;
        }
        if (!$keep) {
            DB::run(
                "INSERT INTO group_memberships(id,group_id,user_id,term_id,role,verified_source,verified_at,valid_from,valid_to)
                VALUES(?,?,?,?,'student','bars',UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),?)",
                [
                    DB::id(),
                    $scope['group_id'],
                    $userId,
                    $scope['term_id'],
                    self::UNLIMITED,
                ]
            );
        } elseif ($keep['role'] === 'student' && $keep['verified_source'] === 'bars') {
            DB::run(
                'UPDATE group_memberships SET verified_at=UTC_TIMESTAMP(6),valid_to=? WHERE id=?',
                [self::UNLIMITED, $keep['id']]
            );
        }
    }
}
