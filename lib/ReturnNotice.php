<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Database\DB;
use StudPulse\Security\Crypto;

final class ReturnNotice
{
    public const TYPE = 'ntb_return';
    public const TITLE = 'Через неделю необходимо вернуть книгу';

    public static function enqueue(string $user, string $session, string $id, string $text, string $key, string $expires): bool
    {
        $existing = DB::one("SELECT id FROM notifications WHERE recipient_user_id=? AND dedupe_key=? FOR UPDATE", [$user,$key]);
        $target = 'ntb:' . $session;
        $body = Crypto::encrypt($text);
        if (!$existing) {
            DB::run("INSERT INTO notifications(id,recipient_user_id,type,title,body,related_type,related_id,dedupe_key,received_at,expires_at)
                VALUES(?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6),?)",
                [DB::id(),$user,self::TYPE,self::TITLE,$body,$target,$id,$key,$expires]);
            return true;
        }
        // Keep the notification ID on retries. Deliveries and the service worker use it for deduplication.
        return (bool)DB::run("UPDATE notifications n
            SET n.body=?, n.related_type=?, n.received_at=UTC_TIMESTAMP(6), n.expires_at=?
            WHERE n.id=? AND n.recipient_user_id=? AND n.type='ntb_return' AND n.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM push_deliveries d WHERE d.notification_id=n.id)",
            [$body,$target,$expires,$existing['id'],$user])->rowCount();
    }

    public static function eligible(?string $verifiedSince): string
    {
        if ($verifiedSince === null || !preg_match('/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{6}$/D', $verifiedSince)) {
            return "n.type<>'ntb_return'";
        }
        $time = DB::connection()->quote($verifiedSince);
        return "(n.type<>'ntb_return' OR (n.received_at >= $time AND n.related_type=CONCAT('ntb:',s.id)
            AND EXISTS (SELECT 1 FROM ntb_connections c WHERE c.session_id=s.id AND c.user_id=u.id
                AND c.next_check IS NOT NULL AND c.expires_at>UTC_TIMESTAMP(6))))";
    }

    public static function payload(array $entry): array
    {
        $result = ['type'=>self::TYPE, 'id'=>$entry['id'], 'title'=>self::TITLE, 'url'=>'/library?section=ntb&tab=mine'];
        if (!empty($entry['details_allowed'])) {
            $result['body'] = mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', Crypto::decrypt($entry['body']))),0,160);
            $result['url'] .= '&book=' . rawurlencode($entry['related_id']);
        }
        return $result;
    }
}
