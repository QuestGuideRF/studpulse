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
            return ['group' => null, 'items' => [], 'subjects' => [], 'reportReady' => false, 'reportDue' => false];
        }
        $report = GroupRatingReport::get($scope);
        $status = GroupRatingReport::status($report);
        return [
            'group' => $scope['canonical_code'],
            'academicYear' => $scope['academic_year'],
            'season' => $scope['season'],
            ...GroupRating::board($scope, $report),
            'reportReady' => $report !== null && GroupRatingReport::entries($report) !== [],
            'reportDue' => GroupRatingReport::due($report),
            'reportAt' => $status['reportAt'],
            'reportStatus' => $status,
        ];
    }
    public function subject(Auth $a): array
    {
        $a->browserOnly();
        $id = $_GET['subject'] ?? null;
        if (!is_string($id) || !preg_match('/^[a-f0-9]{64}$/D', $id)) {
            throw new ApiError(422, 'GROUP_RATING_SUBJECT_ID', 'Выберите предмет из рейтинга группы.');
        }
        $scope = GroupRating::scope($a->user['id']);
        $report = $scope ? GroupRatingReport::get($scope) : null;
        $board = $scope ? GroupRating::subjectBoard($scope, $id, $report) : null;
        if ($board === null) {
            throw new ApiError(404, 'GROUP_RATING_SUBJECT', 'Рейтинг по предмету недоступен.');
        }
        return ['group' => $scope['canonical_code'], 'reportStatus' => GroupRatingReport::status($report), ...$board];
    }
    public function refreshReport(Auth $a, Request $request): array
    {
        $a->browserOnly();
        $scope = GroupRating::scope($a->user['id']);
        if (!$scope) {
            throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'Учебная группа не подтверждена.');
        }
        if (!ProviderFactory::make($a) instanceof BarsOfficialAdapter) {
            throw new ApiError(503, 'BLOCKED_EXTERNAL', 'Обновление ведомости БАРС сейчас недоступно.');
        }
        $journal = $a->journal();
        if ($journal['group_id'] !== $scope['group_id'] || $journal['term_id'] !== $scope['term_id']) {
            throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'Полномочия БАРС относятся к другой учебной группе или семестру.');
        }
        RateLimit::check('refresh:group-rating-report:' . $a->user['id'], 1, 30);
        $force = ($request->body['force'] ?? false) === true;
        $warning = GroupRatingReport::refresh($scope, $a, $force);
        $current = GroupRating::scope($a->user['id']);
        $own = $force && $current && $current['group_id'] === $scope['group_id'] && $current['term_id'] === $scope['term_id']
            ? GroupRating::card($current, $a->user['id'], GroupRatingReport::get($current))
            : null;
        return [
            'warning' => $warning,
            'own' => $own === null ? null : [
                'average' => $own['average'],
                'position' => $own['position'],
                'studyRating' => $own['studyRating'],
                'subjects' => $own['subjects'],
                'absenceCount' => $own['attendance']['total'] ?? null,
                'observedAt' => $own['observedAt'],
            ],
            'board' => $this->boardFor($current),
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
        $card = $matchingTerm ? GroupRating::card($scope, $user, $report, $summary['subjects']) : null;
        $summary['subjects'] = $card['subjects'] ?? GroupRatingGrades::subjectPlaces($summary['subjects'], []);
        return [
            ...$summary,
            'position' => $card['position'] ?? null,
            'studyRating' => $card['studyRating'] ?? null,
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
            'reportStatus' => GroupRatingReport::status($report),
            'avatarVersion' => GroupRating::mayView($a->user['id'], $id) ? UserAvatar::version($id) : null,
            ...$card,
        ];
    }
}
