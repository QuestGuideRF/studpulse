<?php declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Bars\{BarsAppointments,BarsOfficialAdapter,AppointmentStore,ProviderFactory};
use StudPulse\Domain\Input;
use StudPulse\Security\Auth;

final class AppointmentsController
{
    private function provider(Auth $a):BarsOfficialAdapter
    {
        $a->browserOnly();
        if(!(ProviderFactory::make($a) instanceof BarsOfficialAdapter)||empty($a->user['external_subject']))
            throw new ApiError(403,'BARS_APPOINTMENTS','Подключите БАРС для просмотра записей.');
        return new BarsOfficialAdapter($a,microtime(true)+45);
    }
    public function list(Auth $a):array
    {
        $provider=$this->provider($a);
        $store=new AppointmentStore($a);
        if(($_GET['view']??'')==='snapshot')return $store->snapshot();
        $result=$provider->appointments(fn(BarsAppointments $bars)=>$store->sync($bars->listing()));
        return AppointmentStore::publicList($result);
    }
    public function lookup(Auth $a):array
    {
        $provider=$this->provider($a);
        $type=Input::text($_GET,'type',16);
        $query=Input::text($_GET,'q',100,false);
        if(!in_array($type,['units','schedules','info','times'],true))
            throw new ApiError(422,'APPOINTMENT_LOOKUP','Выберите этап записи.');
        return $provider->appointments(function(BarsAppointments $bars)use($type,$query){
            if($type==='units')return ['items'=>$bars->options($type,'',$query)];
            $unit=$bars->choice($_GET,'unit');
            if($type==='schedules')return ['items'=>$bars->options($type,$unit['id'],$query)];
            $schedule=$bars->choice($_GET,'schedule',$unit['id']);
            return $type==='info'?$bars->info($schedule['id']):['items'=>$bars->times($schedule['id'],Input::text($_GET,'day',10))];
        });
    }
    private static function active(BarsAppointments $bars,string $type,string $parent,array $choice):void
    {
        $options=$bars->options($type,$parent,mb_substr($choice['text'],0,100));
        foreach($options as $option)if($option['id']===$choice['id']&&$option['text']===$choice['text']&&!$option['disabled'])return;
        throw new ApiError(409,'APPOINTMENT_INACTIVE','Выбранный вариант больше недоступен. Обновите список.');
    }
    public function change(Auth $a,Request $r):array
    {
        $provider=$this->provider($a);
        $input=$r->body;
        $op=Input::text($input,'action',10);
        if(!in_array($op,['create','move','cancel'],true)||($input['confirmed']??null)!==true)
            throw new ApiError(422,'APPOINTMENT_CONFIRM','Подтвердите действие.');
        if(!hash_equals($a->user['id'],Input::text($input,'owner',36)))
            throw new ApiError(403,'APPOINTMENT_OWNER','Аккаунт изменился. Обновите страницу.');
        $store=new AppointmentStore($a);
        return $provider->appointments(function(BarsAppointments $bars)use($input,$store,$op){
            $before=$store->sync($bars->listing());
            if($before['pending'])throw new ApiError(409,'APPOINTMENT_PENDING','Результат предыдущей операции проверяется. Обновите список.');
            $items=$before['rows'];
            $source=null;$old=null;$values=[];
            if($op!=='create'){
                $id=Input::id($input['id']??null);
                foreach($items as $key=>$row)if($id===$row['id']){$source=$key;$old=$row;break;}
                if(!$old||!in_array($op,$old['actions'],true)||!hash_equals($old['version'],Input::text($input,'version',64))||strtotime($old['start'])<=time())
                    throw new ApiError(409,'APPOINTMENT_CHANGED','Запись изменилась или действие недоступно. Обновите список.');
            }elseif(!$before['create'])throw new ApiError(403,'APPOINTMENT_READ_ONLY','БАРС не разрешил новую запись.');
            $intent=compact('op','source');
            if($op==='cancel'){
                $intent+=array_intersect_key($old,array_flip(['start','unit','schedule']));
            }else{
                $unit=$bars->choice($input,'unit');
                $schedule=$bars->choice($input,'schedule',$unit['id']);
                $day=Input::text($input,'day',10);
                $time=Input::text($input,'time',5);
                self::active($bars,'units','',$unit);
                self::active($bars,'schedules',$unit['id'],$schedule);
                $info=$bars->info($schedule['id']);
                if(!hash_equals($info['revision'],Input::text($input,'revision',64)))
                    throw new ApiError(409,'APPOINTMENT_TERMS','Условия изменились. Прочитайте их ещё раз.');
                if(!in_array($day,$info['days'],true)||!in_array($time,$bars->times($schedule['id'],$day),true))
                    throw new ApiError(409,'APPOINTMENT_FULL','Это время уже недоступно. Выберите другое.');
                $date=new \DateTimeImmutable($day.' '.$time,new \DateTimeZone('Europe/Moscow'));
                $intent+=['start'=>$date->format(DATE_ATOM),'unit'=>$unit['text'],'schedule'=>$schedule['text'],
                    'condition'=>$info['condition'],'existing'=>[]];
                foreach($items as $key=>$row){
                    if($row['start']!==$intent['start'])continue;
                    if($row['unit']===$intent['unit']&&$row['schedule']===$intent['schedule'])
                        throw new ApiError(409,'APPOINTMENT_DUPLICATE','Такая запись уже есть.');
                    $intent['existing'][]=$key;
                }
                $values=['AE_ID'=>$unit['id'],'AE_ScheduleID'=>$schedule['id'],'AppointedDateTime'=>$date->format('d.m.Y H:i')];
            }
            [$path,$fields]=$bars->prepare($op,$old['remote']??null,$values);
            $store->reserve($intent);
            $error=null;
            try{$bars->submit($path,$fields);}
            catch(ApiError $e){
                if(in_array($e->status,[401,429],true))throw $e;
                $error=$e;
            }
            try{$after=$store->sync($bars->listing(),$error?->errorCode==='BARS_APPOINTMENT_REJECTED');}
            catch(ApiError $e){
                if(in_array($e->status,[401,429],true))throw $e;
                return ['confirmed'=>false];
            }
            if(!$after['confirmed']&&$error?->errorCode==='BARS_APPOINTMENT_REJECTED')throw $error;
            return ['confirmed'=>$after['confirmed'],'list'=>AppointmentStore::publicList($after)];
        },true);
    }
}
