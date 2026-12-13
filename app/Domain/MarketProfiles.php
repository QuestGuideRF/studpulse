<?php
declare(strict_types=1);
namespace StudPulse\Domain;

use StudPulse\Database\DB;
use StudPulse\Security\Crypto;
use StudPulse\Http\ApiError;

final class MarketProfiles
{
    public static function ready(string $user): bool
    {
        return (bool) DB::one('SELECT user_id FROM market_contact_profiles WHERE user_id=?', [$user]);
    }

    public static function requireReady(string $user): void
    {
        if (!self::ready($user)) throw new ApiError(409,'MARKET_PROFILE','Укажите контактный телефон в настройках СтудМаркета.');
    }

    public static function requireCapacity(string ...$users): void
    {
        $users=array_values(array_unique($users));
        $ids=implode(',',array_fill(0,count($users),'?'));
        if (!$users) return;
        $ready=DB::all("SELECT user_id FROM market_contact_profiles WHERE user_id IN ($ids) AND capable=1 ORDER BY user_id FOR SHARE",$users);
        if (count($ready)!==count($users)) {
            throw new ApiError(409,'MARKET_CAPACITY','Для оформления заказа обе стороны должны заявить о полной дееспособности.');
        }
    }

    public static function settings(string $user,bool $details=false): array
    {
        $fields=$details?'contacts,':'';
        $row=DB::one("SELECT {$fields}capable,public_activity,allow_sharing FROM market_contact_profiles WHERE user_id=?",[$user]);
        $out=['configured'=>$row!==null,'person'=>Market::person($user),'capable'=>(bool)($row['capable']??false),
            'publicActivity'=>(bool)($row['public_activity']??false),'allowSharing'=>(bool)($row['allow_sharing']??false)];
        if ($details) $out['contacts']=$row?self::decrypt($row['contacts'],$user):[];
        return $out;
    }

    public static function export(string $user): array
    {
        $profile=DB::one('SELECT contacts,capable,public_activity,allow_sharing,created_at FROM market_contact_profiles WHERE user_id=?',[$user]);
        if (!$profile) return [];
        $profile['contacts']=self::decrypt($profile['contacts'],$user);
        return $profile;
    }

    private static function decrypt(string $cipher,string $user,?string $order=null): array
    {
        $data=json_decode(Crypto::decrypt($cipher),true,8,JSON_THROW_ON_ERROR);
        if (($data['user']??null)!==$user || ($data['order']??null)!==$order || !is_array($data['fields']??null)) {
            throw new \RuntimeException('Market contact binding mismatch');
        }
        return $data['fields'];
    }

    private static function encrypt(array $fields,string $user,?string $order=null): string
    {
        return Crypto::encrypt(json_encode(['user'=>$user,'order'=>$order,'fields'=>$fields],JSON_THROW_ON_ERROR));
    }

    public static function save(string $user,array $body): array
    {
        $fields=['phone'=>self::phone(Input::text($body,'phone',35)),
            'telegram'=>self::telegram(Input::text($body,'telegram',100,false)),
            'bank'=>Input::text($body,'bank',80,false),
            'sbpPhone'=>($body['useContactPhone']??false)===true?'':self::phone(Input::text($body,'sbpPhone',35,false))];
        $fields['useContactPhone']=($body['useContactPhone']??false)===true;
        $values=[self::encrypt($fields,$user),(int)(($body['capable']??false)===true),
            (int)(($body['publicActivity']??false)===true),(int)(($body['allowSharing']??false)===true)];
        DB::run("INSERT INTO market_contact_profiles(user_id,contacts,capable,public_activity,allow_sharing)
            VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE contacts=?,capable=?,public_activity=?,allow_sharing=?",
            [$user,...$values,...$values]);
        // A new profile value needs new consent in each order.
        DB::run('DELETE FROM market_order_shares WHERE owner_id=?',[$user]);
        return ['configured'=>true];
    }

    public static function erase(string $user): void
    {
        DB::run('DELETE FROM market_order_shares WHERE owner_id=?',[$user]);
        DB::run('DELETE FROM market_contact_profiles WHERE user_id=?',[$user]);
    }

    private static function phone(string $value): string
    {
        if ($value==='') return '';
        $phone=preg_replace('/[\s().-]+/u','',$value);
        if (preg_match('/^8\d{10}$/D',$phone)) $phone='+7'.substr($phone,1);
        elseif (preg_match('/^[1-9]\d{7,14}$/D',$phone)) $phone='+'.$phone;
        if (!preg_match('/^\+[1-9]\d{7,14}$/D',$phone)) Market::invalid('Укажите телефон в международном формате, например +7 900 000-00-00.');
        return $phone;
    }

    private static function telegram(string $value): string
    {
        if ($value==='') return '';
        $name=preg_replace('~^(?:@|https://t\.me/)~i','',$value);
        if (!preg_match('/^[a-z][a-z0-9_]{4,31}$/iD',$name)) Market::invalid('Укажите имя пользователя Telegram или ссылку https://t.me/username.');
        return strtolower($name);
    }

    private static function card(string $value): string
    {
        $number=preg_replace('/[\s-]+/u','',$value);
        if (!preg_match('/^[1-9]\d{12,18}$/D',$number)) Market::invalid('Укажите только номер карты получателя.');
        $sum=0;
        foreach (str_split(strrev($number)) as $i=>$digit) {
            $value=(int)$digit*($i%2?2:1);
            $sum+=$value>9?$value-9:$value;
        }
        if ($sum%10) Market::invalid('Проверьте номер карты.');
        return $number;
    }

    public static function share(string $user,string $id,array $body): array
    {
        $order=MarketOrders::get($id,true);
        self::assertParticipant($order,$user);
        if (($body['revoke']??null)===true) {
            $changed=DB::run('DELETE FROM market_order_shares WHERE order_id=? AND owner_id=?',[$id,$user])->rowCount();
            if (!$changed) return ['ok'=>true];
            DB::run('UPDATE market_orders SET version=version+1 WHERE id=?',[$id]);
            MarketOrders::event($order,$user,'contact_share','Доступ к контактным данным отозван.');
            return ['ok'=>true];
        }
        if ($order['status']==='cancelled') Market::changed();
        $profile=DB::one('SELECT contacts,allow_sharing FROM market_contact_profiles WHERE user_id=? FOR SHARE',[$user]);
        if (!$profile || !$profile['allow_sharing']) Market::changed('Разрешите передачу данных в настройках СтудМаркета.');
        $contacts=self::decrypt($profile['contacts'],$user);
        $fields=[];
        foreach (['phone','telegram','bank','sbpPhone'] as $key) {
            if (($body[$key]??false)!==true) continue;
            $value=$key==='sbpPhone' && $contacts['useContactPhone']?$contacts['phone']:$contacts[$key];
            if ($value!=='') $fields[$key]=$value;
        }
        $number=Input::text($body,'card',30,false);
        if ($number!=='') $fields['card']=self::card($number);
        if (!$fields) Market::invalid('Выберите данные для передачи.');
        $cipher=self::encrypt($fields,$user,$id);
        DB::run('INSERT INTO market_order_shares(order_id,owner_id,details) VALUES(?,?,?) ON DUPLICATE KEY UPDATE details=?,shared_at=NOW(6)',
            [$id,$user,$cipher,$cipher]);
        DB::run('UPDATE market_orders SET version=version+1 WHERE id=?',[$id]);
        MarketOrders::event($order,$user,'contact_share','Участник предоставил доступ к выбранным контактным данным.');
        return ['ok'=>true];
    }

    public static function reveal(string $user,string $id): array
    {
        $order=MarketOrders::get($id);
        self::assertParticipant($order,$user);
        if ($order['status']==='cancelled') Market::unavailable();
        $peer=$user===$order['customer_user_id']?$order['performer_user_id']:$order['customer_user_id'];
        $row=DB::one('SELECT s.details FROM market_order_shares s JOIN market_contact_profiles p ON p.user_id=s.owner_id
            JOIN users u ON u.id=s.owner_id AND u.status=? WHERE s.order_id=? AND s.owner_id=? AND p.allow_sharing=1',
            ['active',$id,$peer]);
        return ['contacts'=>$row?self::decrypt($row['details'],$peer,$id):[]];
    }

    private static function assertParticipant(array $order,string $user): void
    {
        if ($order['mode']!=='direct' || !MarketOrders::participant($order,$user) || !$order['performer_user_id']) Market::unavailable();
        MarketOrders::requireChat($order);
    }
}
