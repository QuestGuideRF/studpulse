<?php declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Database\DB;
use StudPulse\Domain\Notices;
use StudPulse\Http\{ApiError,Idempotency,Request};
use StudPulse\Security\{Auth,Crypto};

final class AppointmentStore
{
    private string $uid;
    private string $profile;

    public function __construct(Auth $auth)
    {
        $this->uid=$auth->user['id'];
        $this->profile=Crypto::hash('appointments:'.$this->uid.':'.$auth->user['external_subject']);
    }
    private static function seal(array $data):string
    {
        return Crypto::encrypt(json_encode($data,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE));
    }
    private static function open(string $data):array
    {
        return json_decode(Crypto::decrypt($data),true,16,JSON_THROW_ON_ERROR);
    }
    private function state(bool $lock=false):?array
    {
        return DB::one('SELECT verified_at,pending FROM bars_appointment_state WHERE user_id=? AND profile_hash=?'.($lock?' FOR UPDATE':''),[$this->uid,$this->profile]);
    }
    private function rows():array
    {
        $rows=DB::all('SELECT id,source_key,ciphertext,start_at,remind_at FROM bars_appointments WHERE user_id=? ORDER BY start_at,id',[$this->uid]);
        $result=[];
        foreach($rows as $row){
            $data=self::open($row['ciphertext']);
            $result[$row['source_key']]=['id'=>$row['id'],'version'=>Crypto::hash($row['ciphertext'])]+$data;
        }
        return $result;
    }
    public function snapshot():array
    {
        $state=$this->state();
        $items=[];
        if($state&&$state['verified_at']){
            foreach($this->rows() as $item){
                unset($item['remote']);
                $items[]=$item;
            }
        }
        return ['items'=>$items,'verifiedAt'=>isset($state['verified_at'])?gmdate(DATE_ATOM,strtotime($state['verified_at'].' UTC')):null,'pending'=>!empty($state['pending'])];
    }
    public static function publicList(array $result):array
    {
        $items=array_values($result['rows']);
        foreach($items as &$row)unset($row['remote']);
        unset($row);
        usort($items,static fn($a,$b)=>strcmp($a['start'],$b['start'])?:strcmp($a['id'],$b['id']));
        return ['items'=>$items,'verifiedAt'=>$result['verifiedAt'],'create'=>$result['create'],'pending'=>$result['pending']];
    }
    public function reserve(array $intent):void
    {
        $ok=DB::run('UPDATE bars_appointment_state SET pending=?,next_check=UTC_TIMESTAMP(6)+INTERVAL 1 MINUTE
            WHERE user_id=? AND profile_hash=? AND pending IS NULL',[self::seal($intent+['at'=>time()]),$this->uid,$this->profile]);
        if(!$ok->rowCount())throw new ApiError(409,'APPOINTMENT_PENDING','Предыдущая операция проверяется. Обновите записи.');
    }
    private function withdraw(string $id):void
    {
        DB::run("UPDATE notifications SET deleted_at=UTC_TIMESTAMP(6) WHERE recipient_user_id=? AND type='bars_appointment'
            AND related_id=? AND deleted_at IS NULL",[$this->uid,$id]);
    }
    /** Only full, unfiltered snapshots enter this method. The per-user BARS lock serializes syncs. */
    public function sync(array $listing,bool $rejected=false):array
    {
        return DB::transaction(function()use($listing,$rejected){
            Idempotency::requireActive($this->uid,exclusive:false);
            DB::run('DELETE FROM bars_appointment_state WHERE user_id=? AND profile_hash<>?',[$this->uid,$this->profile]);
            DB::run('INSERT INTO bars_appointment_state(user_id,profile_hash) VALUES(?,?) ON DUPLICATE KEY UPDATE user_id=user_id',[$this->uid,$this->profile]);
            $state=$this->state(true);
            $previous=$this->rows();
            $intent=$state['pending']?self::open($state['pending']):null;
            $items=$listing['items'];
            $confirmed=false;
            if($intent){
                $op=$intent['op'];
                $key=$intent['source']??'';
                $matches=[];
                foreach($items as $source=>$item){
                    if($op==='cancel')continue;
                    if($item['start']!==$intent['start']||$item['unit']!==$intent['unit']||$item['schedule']!==$intent['schedule'])continue;
                    if($op==='move'?$source===$key:!in_array($source,$intent['existing'],true))$matches[]=$source;
                }
                $confirmed=$op==='cancel'?!isset($items[$key])&&
                    !array_filter($items,fn($item)=>$item['start']===$intent['start']&&$item['unit']===$intent['unit']&&$item['schedule']===$intent['schedule']):
                    count($matches)===1;
                if($confirmed&&$op!=='cancel'&&!empty($intent['condition']))$items[$matches[0]]['condition']=$intent['condition'];
                // After a timeout, do not release an unresolved intent on the first stale read.
                if($confirmed||$rejected||time()-$intent['at']>=300)$intent=null;
            }
            $upcoming=false;
            foreach(array_diff_key($previous,$items) as $old){
                $this->withdraw($old['id']);
                DB::run('DELETE FROM bars_appointments WHERE user_id=? AND id=?',[$this->uid,$old['id']]);
            }
            $result=[];$insert=[];
            foreach($items as $key=>$item){
                $old=$previous[$key]??null;
                if(isset($old['condition'])&&$old['start']===$item['start']&&$old['unit']===$item['unit']&&$old['schedule']===$item['schedule'])
                    $item['condition']??=$old['condition'];
                $id=$old['id']??DB::id();
                $start=strtotime($item['start']);
                $upcoming=$upcoming||$start>time();
                $changed=!$old||array_diff_key($old,['id'=>1,'version'=>1])!=$item;
                if($changed){
                    $cipher=self::seal($item);
                    $stamp=gmdate('Y-m-d H:i:s',$start);
                    $due=$start>=time()+86400?gmdate('Y-m-d H:i:s',$start-86400):null;
                    if(!$old){
                        $insert[]=[$id,$this->uid,$key,$cipher,$stamp,$due];
                    }elseif($item['start']!==$old['start']){
                        $this->withdraw($id);
                        DB::run('UPDATE bars_appointments SET ciphertext=?,start_at=?,remind_at=? WHERE user_id=? AND id=?',[$cipher,$stamp,$due,$this->uid,$id]);
                    }else{
                        DB::run('UPDATE bars_appointments SET ciphertext=? WHERE user_id=? AND id=?',[$cipher,$this->uid,$id]);
                    }
                    $version=Crypto::hash($cipher);
                }else $version=$old['version'];
                $result[$key]=compact('id','version')+$item;
            }
            foreach(array_chunk($insert,50) as $batch)
                DB::insertRows('INSERT INTO bars_appointments(id,user_id,source_key,ciphertext,start_at,remind_at)',$batch);
            $next=$intent?time()+90:($upcoming?time()+21600:null);
            DB::run('UPDATE bars_appointment_state SET verified_at=UTC_TIMESTAMP(6),pending=?,next_check=? WHERE user_id=?',
                [$intent?$state['pending']:null,$next?gmdate('Y-m-d H:i:s',$next):null,$this->uid]);
            return ['rows'=>$result,'verifiedAt'=>gmdate(DATE_ATOM),'create'=>$listing['create'],'pending'=>(bool)$intent,'confirmed'=>$confirmed];
        });
    }
    private function reminders():void
    {
        DB::transaction(function(){
            $state=$this->state(true);
            if(!$state||$state['pending']||strtotime($state['verified_at'].' UTC')<time()-300)return;
            $rows=DB::all('SELECT id,ciphertext,start_at FROM bars_appointments
                WHERE user_id=? AND remind_at<=UTC_TIMESTAMP(6) FOR UPDATE',[$this->uid]);
            foreach($rows as $row){
                $start=strtotime($row['start_at'].' UTC');
                if($start>time()){
                    $item=self::open($row['ciphertext']);
                    $local=(new \DateTimeImmutable($item['start']))->format('d.m.Y H:i');
                    $body=implode(' · ',array_filter([$local.' мск',$item['room'],mb_substr($item['unit'],0,105),mb_substr($item['schedule'],0,260)]));
                    Notices::appointment($this->uid,$row['id'],$body,$row['start_at']);
                }
                DB::run('UPDATE bars_appointments SET remind_at=NULL WHERE id=? AND user_id=?',[$row['id'],$this->uid]);
            }
        });
    }
    public static function poll(float $deadline):int
    {
        if(\StudPulse\Config::get('BARS_PROVIDER_MODE')!=='official'||microtime(true)>$deadline)return 0;
        $due=DB::all("SELECT DISTINCT q.user_id FROM (
            SELECT user_id FROM bars_appointments WHERE remind_at<=UTC_TIMESTAMP(6)
            UNION ALL SELECT user_id FROM bars_appointment_state WHERE next_check<=UTC_TIMESTAMP(6)
        ) q JOIN provider_connections c ON c.user_id=q.user_id AND c.provider='bars' AND c.connection_status='connected'
        JOIN provider_credentials pc ON pc.connection_id=c.id AND pc.expires_at>UTC_TIMESTAMP(6) LIMIT 12");
        $count=0;
        foreach($due as $row){
            if($deadline-microtime(true)<1)break;
            $a=new Auth(new Request(),false);
            $a->user=DB::one('SELECT '.Auth::USER_FIELDS." FROM users WHERE id=? AND status='active'",[$row['user_id']]);
            if(!$a->user)continue;
            $store=new self($a);
            try{
                (new BarsOfficialAdapter($a,min($deadline,microtime(true)+5)))->appointments(fn($bars)=>$store->sync($bars->listing()));
                $store->reminders();$count++;
            }catch(ApiError $e){
                $delay=max(120,(int)($e->details['retryAfter']??0));
                DB::run('UPDATE bars_appointment_state SET next_check=? WHERE user_id=?',[gmdate('Y-m-d H:i:s',time()+$delay),$row['user_id']]);
                DB::run('UPDATE bars_appointments SET remind_at=? WHERE user_id=? AND remind_at<=UTC_TIMESTAMP(6)',[gmdate('Y-m-d H:i:s',time()+$delay),$row['user_id']]);
                if($e->status===429)break;
            }
        }
        return $count;
    }
}
