<?php declare(strict_types=1);namespace StudPulse\Domain;use StudPulse\Database\DB;use StudPulse\Integrations\WebPush;final class Notices{private static array$published=[];public static function group(array$membership,string$type,string$title,string$target,string$id,int$revision=1):void{$preference=match($type){'announcement'=>'announcements','material'=>'materials',default=>'homework'};$key=$target.':'.$id.':'.$revision;if(DB::run("INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key) SELECT UUID(),m.user_id,?,?,?, ?,?,? FROM group_memberships m LEFT JOIN user_preferences p ON p.user_id=m.user_id WHERE m.group_id=? AND m.term_id=? AND m.valid_from<=UTC_TIMESTAMP(6) AND m.valid_to>UTC_TIMESTAMP(6) AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(p.preferences,'$.notifications.$preference')),'true')='true' GROUP BY m.user_id",[$type,$title,'Откройте StudPulse, чтобы посмотреть подробности.',$target,$id,$key,$membership['group_id'],$membership['term_id']])->rowCount()){self::$published[]=$key;}}public static function material(string $id):void
{
    $key='material:'.$id.':published';
    $permission=Access::materialAudience('mat','member.user_id');
    if(DB::run("INSERT IGNORE INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key)
        SELECT UUID(),member.user_id,'material','Новый материал в библиотеке','Откройте библиотеку StudPulse.','material',mat.id,?
        FROM materials mat JOIN group_memberships member ON member.group_id=mat.group_id AND member.term_id=mat.term_id
        LEFT JOIN user_preferences p ON p.user_id=member.user_id
        WHERE mat.id=? AND mat.visibility='group' AND mat.deleted_at IS NULL AND member.user_id<>mat.owner_user_id
          AND member.valid_from<=UTC_TIMESTAMP(6) AND member.valid_to>UTC_TIMESTAMP(6)
          AND COALESCE(p.preferences->>'$.notifications.materials','true')='true' AND $permission
        GROUP BY member.user_id,mat.id",[$key,$id])->rowCount())self::$published[]=$key;
}
public static function deliverPublished():void{foreach(self::$published as$key){WebPush::deliverPending($key);}}}