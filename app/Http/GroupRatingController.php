<?php

declare(strict_types=1);

namespace StudPulse\Http;

use StudPulse\Bars\{BarsOfficialAdapter, ProviderFactory};
use StudPulse\Domain\{GroupRating, GroupRatingGrades, GroupRatingReport, UserAvatar};
use StudPulse\Security\{Auth, RateLimit};

/**
 * Обслуживает HTTP-запросы к групповому рейтингу, наблюдениям и ведомостям.
 */
final class GroupRatingController
{
    public function board(Auth $a): array
    {
        $a->browserOnly();

        return $this->boardFor(GroupRating::scope($a->user['id']));
    }

    private function boardFor(?array $scope): array
    {
        if (!$scope) {
            return ['group' => null, 'items' => [], 'reportReady' => false, 'reportDue' => false];
        }

        $report = GroupRatingReport::get($scope);

        return [
            'group' => $scope['canonical_code'],
            'academicYear' => $scope['academic_year'],
            'season' => $scope['season'],
            'items' => GroupRating::board($scope, $report),
            'reportReady' => $report !== null && GroupRatingReport::entries($report) !== [],
            'reportDue' => GroupRatingReport::due($report),
            'reportAt' => empty($report['report_at']) ? null : gmdate('c', strtotime($report['report_at'] . ' UTC')),
        ];
    }

    public function refreshReport(Auth $a, Request $request): array
    {
        $a->browserOnly();
        $scope = GroupRating::scope($a->user['id']);
        $force = ($request->body['force'] ?? false) === true;
        $warnings = [];
        $own = null;
        $reportUpdated = false;
        if (
            $scope
            && ProviderFactory::make($a) instanceof BarsOfficialAdapter
            && GroupRatingReport::due(GroupRatingReport::get($scope), $force)
        ) {
            try {
                $reportWarning = GroupRatingReport::refresh($scope, new BarsOfficialAdapter($a, microtime(true) + 34), $force);
                if ($reportWarning) {
                    $warnings[] = $reportWarning;
                }
                $reportUpdated = $reportWarning === null;
            } catch (ApiError $error) {
                $warnings[] = $error->getMessage();
            }
        }
        if ($force) {
            try {
                $own = $this->personal($a, true, !$reportUpdated);
            } catch (ApiError $error) {
                $warnings[] = $error->getMessage();
            }
        }
        return [
            'warning' => $warnings ? implode(' ', $warnings) : null,
            'own' => $own,
            'board' => $this->board($a),
        ];
    }

    public function me(Auth $a): array
    {
        return $this->personal($a, ($_GET['fresh'] ?? '') === '1', ($_GET['attendance'] ?? '') === '1');
    }

    private function personal(Auth $a, bool $fresh, bool $includeAttendance): array
    {
        $a->browserOnly();
        $provider = ProviderFactory::make($a);
        if (!$provider instanceof BarsOfficialAdapter) {
            throw new ApiError(503, 'BLOCKED_EXTERNAL', 'Подключите БАРС, чтобы загрузить свои оценки.');
        }

        $user = $a->user['id'];
        if ($fresh) {
            RateLimit::check('refresh:group-rating:' . $user, 1, 30);
        }
        $result = $provider->getGradesAndAssessments('', $fresh);
        $scope = GroupRating::scope($user);
        $matchingTerm = $scope && GroupRating::matchesTerm($scope, $result->details['semester'] ?? null);
        if ($matchingTerm && $includeAttendance && empty($result->details['stale'])) {
            RateLimit::check('group-rating-attendance:' . $user, 8, 60);

            try {
                (new BarsOfficialAdapter($a, microtime(true) + 9))->getAttendance($scope['term_id']);
            } catch (ApiError) {
            }
        }
        $report = $matchingTerm ? GroupRatingReport::get($scope) : null;
        $stored = $matchingTerm ? GroupRating::ownProgress($user, $scope, $report) : [];
        $summary = GroupRatingGrades::summarize($result);
        $summary['subjects'] = $scope && $matchingTerm ? GroupRating::ownSubjectPlaces($scope, $user, $summary['subjects'], $report) : GroupRatingGrades::subjectPlaces($summary['subjects'], []);

        return [
            ...$summary,
            'semester' => $result->details['semester'] ?? null,
            'groupTermMatches' => $matchingTerm,
            'absenceCount' => $stored['absenceCount'] ?? null,
            'excusedAbsences' => $stored['excusedAbsences'] ?? null,
            'excusedAbsenceUnit' => $stored['excusedAbsenceUnit'] ?? null,
            'observedAt' => $result->observedAt,
            'stale' => !empty($result->details['stale']),
        ];
    }

    public function card(Auth $a, string $id): array
    {
        $a->browserOnly();
        $scope = GroupRating::scope($a->user['id']);
        $report = $scope ? GroupRatingReport::get($scope) : null;
        $card = $scope ? GroupRating::card($scope, $id, $report) : null;
        if (!$card) {
            throw new ApiError(404, 'GROUP_RATING_CARD', 'Карточка недоступна.');
        }

        return [
            'group' => $scope['canonical_code'],
            'avatarVersion' => GroupRating::mayView($a->user['id'], $id) ? UserAvatar::version($id) : null,
            ...$card,
        ];
    }
}
