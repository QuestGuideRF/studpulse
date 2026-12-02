<?php declare(strict_types=1);namespace StudPulse\Domain;use StudPulse\Bars\ProviderResult;final class GroupRatingGrades{public static function summarize(ProviderResult$result):array
{
    $subjects=[];
    foreach($result->details['subjects']??[]as$subject){$title=trim($subject['title']??'');if($title!=='')$subjects[$subject['id']??$title]=self::subject($title,$subject);}
    $seen=[];
    foreach($result->items as$item){
        $kind=$item['kind']??'';$title=trim($item['subject_title']??'');
        if($title===''||!in_array($kind,['current','exam','final','assessment','control_week'],true))continue;
        $course=$item['course_id']??$item['subject_id']??$title;$subjects[$course]??=self::subject($title,[]);
        [$current]=self::marks((string)($item['source_score']??$item['display_score']??$item['raw_score']??''));if($current===null)continue;
        if(in_array($kind,['current','exam','final'],true)){$subjects[$course][$kind]=$kind==='current'?self::current($current):$current;continue;}
        $name=trim($item['assessment_title']??'');$key=$item['assessment_id']??implode('|',[$course,$kind,$name,$item['week']??'']);
        if($name===''||isset($seen[$key]))continue;$seen[$key]=true;$subjects[$course]['assessments'][]=['title'=>mb_substr($name,0,200),'mark'=>$current];
    }
    $averaged=array_filter(array_column($subjects,'current'),static fn($mark):bool=>$mark!==null);
    $subjects=array_values(array_filter($subjects,static fn(array$subject):bool=>isset($subject['current'])||isset($subject['final'])||isset($subject['exam'])||$subject['assessments']!==[]));
    $count=count($averaged);$average=$count?round(array_sum($averaged)/$count,2):null;
    return['average'=>$average,'count'=>$count,'subjects'=>$subjects];
}

public static function subjectPlaces(array $subjects, array $cohort): array
{
    $score = static function (mixed $value): ?float {
        if (!is_string($value) && !is_int($value) && !is_float($value)) return null;
        return self::current(str_replace(',','.',(string)$value));
    };
    $key = static function (array $subject): ?string {
        $id = $subject['subjectId'] ?? null;
        if (is_string($id)) return 'id:'.$id;
        return isset($subject['comparisonKey']) ? 'title:'.$subject['comparisonKey'] : null;
    };
    $ownKeys = [];
    foreach ($subjects as $subject) {
        $id = $key($subject);
        if ($id !== null) $ownKeys[$id] = ($ownKeys[$id] ?? 0) + 1;
    }
    $histogram = [];
    foreach ($cohort as $list) {
        $unique = [];
        foreach ($list as $subject) {
            $id = $key($subject);
            if ($id === null) continue;
            $unique[$id] = array_key_exists($id, $unique) ? null : $score($subject['current'] ?? null);
        }
        foreach ($unique as $id => $value) if ($value !== null) $histogram[$id][] = $value;
    }
    foreach ($subjects as &$subject) {
        $id = $key($subject);
        $value = $score($subject['current'] ?? null);
        $scores = is_string($id) ? ($histogram[$id] ?? []) : [];
        $subject['place'] = count($scores) < 2 || $value === null || ($ownKeys[$id] ?? 0) !== 1 ? null : 1 + count(array_filter($scores, static fn (float $candidate): bool => $candidate > $value));
        unset($subject['subjectId'], $subject['rankKey'], $subject['reportSubject'], $subject['comparisonKey']);
    }
    unset($subject);
    return $subjects;
}
public static function reportAverage(array $subjects): ?float
{
    $scores = [];
    foreach ($subjects as $subject) {
        $score = $subject['current'] ?? null;
        if (is_numeric($score) && ($current = self::current((string)$score)) !== null) $scores[] = $current;
    }
    return $scores ? round(array_sum($scores) / count($scores), 2) : null;
}
private static function current(?string$mark):?float{return is_numeric($mark)&&(float)$mark>=0&&(float)$mark<=5?(float)$mark:null;}public static function marks(string$source):array{$parts=preg_split('/\s*пересдан[ао]?\s*:\s*/iu',trim($source),2);return[self::mark($parts[0]??''),self::mark($parts[1]??'')];}private static function mark(string$value):?string{if(preg_match('/^(\d{1,4}(?:[.,]\d{1,8})?)(?:\s*\(?\d{2}\.\d{2}\.\d{2,4}\)?)?$/D',trim($value),$match)){$score=str_replace(',','.',$match[1]);return str_contains($score,'.')?rtrim(rtrim($score,'0'),'.'):$score;}$value=str_replace('ё','е',mb_strtolower(trim(preg_replace('/\s+/u',' ',$value))));return match($value){'зачет','зачтено'=>'Зачёт','не зачет','незачет','не зачтено'=>'Незачёт',default=>null,};}}
