<?php
declare(strict_types=1);
namespace StudPulse\Bars;
/**
 * Контракт получения учебных данных и проверки доступных операций у провайдера БАРС.
 */
interface BarsProvider
{
    public function capabilities(): array;
    public function identifyCurrentUser(): ProviderResult;
    public function getCurrentStudentProfile(): ProviderResult;
    public function getMyGroup(): ProviderResult;
    public function getMySchedule(string $from, string $to): ProviderResult;
    public function getTeacherSchedule(string $id, string $from, string $to): ProviderResult;
    public function getRoomsAndBuildings(): ProviderResult;
    public function getSubjects(string $term): ProviderResult;
    public function getSubjectTopics(string $id): ProviderResult;
    public function getGradesAndAssessments(string $term): ProviderResult;
    public function decideExamAuto(string $course, string $offer, string $decision): ProviderResult;
    public function getRating(string $term): ProviderResult;
    public function getAttendance(string $term): ProviderResult;
    public function getHeadmanPermissions(): ProviderResult;
    public function getGroupRoster(string $group): ProviderResult;
    public function listOfficialClasses(string $from, string $to): ProviderResult;
    public function prepareClassDrafts(array $selection): ProviderResult;
    public function verifyAttendanceQr(string $raw): ProviderResult;
}
