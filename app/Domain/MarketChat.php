<?php
declare(strict_types=1);
namespace StudPulse\Domain;

use StudPulse\Database\DB;

final class MarketChat
{
    public static function send(string $user,string $id,array $body): array
    {
        // Блокировка заказа обеспечивает выдачу курсоров в порядке фиксации транзакций.
        $o=MarketOrders::record($user,$id,true,forChat:true);
        MarketOrders::requireChat($o);
        if (!MarketOrders::participant($o,$user)) Market::unavailable();
        $text=Input::text($body,'comment',6000,false);
        MarketPayments::rejectContactText($text);
        $reply=Input::id($body['reply']??null);
        if ($reply && !DB::one('SELECT id FROM market_order_events WHERE order_id=? AND id=? AND recipient IS NULL',[$id,$reply])) Market::unavailable();
        $event=MarketOrders::event($o,$user,'message',$text,null,$reply);
        $files=MarketStorage::store($user,'chat',null,$id,$event,$body);
        if (!$files && $text==='') Market::invalid('Введите сообщение или выберите файл.');
        DB::run('UPDATE market_readers SET typing_until=NULL WHERE user_id=? AND order_id=?',[$user,$id]);
        return ['id'=>$event];
    }

    public static function presence(string $user,string $id,array $body): array
    {
        $o=MarketOrders::record($user,$id,forChat:true);
        if (!MarketOrders::participant($o,$user)) Market::unavailable();
        MarketOrders::requireChat($o);
        $seq=max(0,(int)($body['seen']??0));
        DB::run("UPDATE market_readers r SET seen_seq=GREATEST(seen_seq,COALESCE((SELECT seq FROM market_order_events e
            WHERE e.order_id=r.order_id AND e.seq=? AND (e.recipient IS NULL OR e.recipient=r.user_id)),0)),
            typing_until=IF(?=1,NOW(6)+INTERVAL 5 SECOND,NULL) WHERE r.user_id=? AND r.order_id=?",
            [$seq,(int)(($body['typing']??false)===true),$user,$id]);
        return ['ok'=>true];
    }

    public static function messages(string $user,string $id,array $q): array
    {
        $o=MarketOrders::record($user,$id,forChat:true);
        MarketOrders::requireChat($o);
        $admin=!MarketOrders::participant($o,$user);
        $forward=isset($q['after']);
        $cursor=max(0,(int)($forward?$q['after']:($q['before']??PHP_INT_MAX)));
        $op=$forward?'>':'<';
        $sort=$forward?'ASC':'DESC';
        $rows=DB::all("SELECT e.seq,e.id,e.actor_user_id,e.recipient,e.event,e.comment,e.created_at,e.status,
            LEFT(x.comment,140) reply,u.display_name name FROM market_order_events e
            LEFT JOIN market_order_events x ON x.id=e.reply_to AND x.order_id=e.order_id AND x.recipient IS NULL
            LEFT JOIN users u ON u.id=e.actor_user_id WHERE e.order_id=? AND e.seq $op ? AND
            (e.recipient IS NULL OR e.recipient=? OR ?=1) ORDER BY e.seq $sort LIMIT 41",[$id,$cursor,$user,(int)$admin]);
        $more=count($rows)>40;
        if ($more) array_pop($rows);
        if (!$forward) $rows=array_reverse($rows);
        $files=[];
        if ($rows) {
            $list=implode(',',array_fill(0,count($rows),'?'));
            foreach (DB::all("SELECT id,event_id,original_name,mime_type,size_bytes,kind FROM market_files
                WHERE order_id=? AND event_id IN ($list)",[$id,...array_column($rows,'id')]) as $file) $files[$file['event_id']][]=$file;
            foreach ($rows as &$row) $row['files']=$files[$row['id']]??[];
            unset($row);
        }
        $peer=null;
        if (!$admin) {
            $peer=DB::one("SELECT r.seen_seq,r.typing_until>NOW(6) typing,IF(p.public_activity=1,m.seen_at,NULL) seen_at,
                (mine.seen_at IS NULL OR mine.seen_at<NOW()-INTERVAL 45 SECOND) touch_needed
                FROM market_readers r LEFT JOIN market_members m ON m.user_id=r.user_id
                LEFT JOIN market_contact_profiles p ON p.user_id=r.user_id LEFT JOIN market_members mine ON mine.user_id=? WHERE r.order_id=? AND r.user_id<>?",[$user,$id,$user]);
            if (!empty($peer['touch_needed'])) {
                DB::run('UPDATE market_members SET seen_at=NOW(6) WHERE user_id=? AND (seen_at IS NULL OR seen_at<NOW()-INTERVAL 45 SECOND)',[$user]);
            }
            if ($peer) unset($peer['touch_needed']);
        }
        return ['items'=>$rows,'more'=>$more,'peer'=>$peer,'version'=>$o['version'],'status'=>$o['status']];
    }
}
