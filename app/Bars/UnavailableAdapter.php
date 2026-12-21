<?php
declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Http\ApiError;
/**
 * Возвращает штатные статусы недоступности, когда интеграцию с БАРС нельзя использовать.
 */
class UnavailableAdapter implements BarsProvider
{
    public function capabilities(): array
    {
        $map = [];
        foreach (get_class_methods(BarsProvider::class) as $m) {
            if ($m !== 'capabilities') {
                $map[$m] = [
                    'status' => CapabilityStatus::TemporarilyUnavailable->value,
                    'reason' => 'Подключение к БАРС не настроено.',
                ];
            }
        }
        return $map;
    }
    protected function blocked(): never
    {
        throw new ApiError(503, 'BLOCKED_EXTERNAL', 'Подключение к БАРС не настроено.');
    }
    public function identifyCurrentUser(): ProviderResult
    {
        $this->blocked();
    }
    public function getCurrentStudentProfile(): ProviderResult
    {
        $this->blocked();
    }
    public function getMyGroup(): ProviderResult
    {
        $this->blocked();
    }
    public function getMySchedule(string $from, string $to): ProviderResult
    {
        $this->blocked();
    }
    public function getTeacherSchedule(string $id, string $from, string $to): ProviderResult
    {
        $this->blocked();
    }
    public function getRoomsAndBuildings(): ProviderResult
    {
        $this->blocked();
    }
    public function getSubjects(string $term): ProviderResult
    {
        $this->blocked();
    }
    public function getSubjectTopics(string $id): ProviderResult
    {
        $this->blocked();
    }
    public function getGradesAndAssessments(string $term): ProviderResult
    {
        $this->blocked();
    }
    public function decideExamAuto(string $course, string $offer, string $decision): ProviderResult
    {
        $this->blocked();
    }
    public function getRating(string $term): ProviderResult
    {
        $this->blocked();
    }
    public function getAttendance(string $term): ProviderResult
    {
        $this->blocked();
    }
    public function getHeadmanPermissions(): ProviderResult
    {
        $this->blocked();
    }
    public function getGroupRoster(string $group): ProviderResult
    {
        $this->blocked();
    }
    public function listOfficialClasses(string $from, string $to): ProviderResult
    {
        $this->blocked();
    }
    public function prepareClassDrafts(array $selection): ProviderResult
    {
        $this->blocked();
    }
    public function verifyAttendanceQr(string $raw): ProviderResult
    {
        $this->blocked();
    }
}
