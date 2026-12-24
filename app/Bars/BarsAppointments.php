<?php declare(strict_types=1);
namespace StudPulse\Bars;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;
use StudPulse\Domain\Input;

/** Only URLs issued by the student view and the four read-only schedule lookups. */
final class BarsAppointments
{
    private const BASE='/bars_web/ST_LK/AE_Appointment/';
    private const AJAX='/bars_web/AEF_Sched/AE_Appointment/';
    private const ACTIONS=['create'=>'CreateAE_Appointment','move'=>'EditAE_Appointment','cancel'=>'DeleteAE_Appointment'];
    private const LOOKUPS=['units'=>'JSON_AE','schedules'=>'JSON_AE_Schedule','info'=>'JSON_AE_ScheduleInfo','times'=>'JSON_AE_ScheduleItem'];
    public function __construct(private BarsClient $client,private string $student){}
    public static function listPath(string $student,bool $partial=false):string
    {
        return self::BASE.($partial?'_Partial':'').'ListStudent__AE_Appointment?studentID='.rawurlencode($student);
    }
    private static function invalid():never
    {
        throw new ApiError(502,'BARS_APPOINTMENT_FORMAT','БАРС вернул незнакомый формат записи. Данные не изменены.');
    }
    private static function clean(mixed $value,int $limit=4000):string
    {
        if($value===null)return '';
        if(!is_string($value)||mb_strlen($value)>$limit)self::invalid();
        return trim(preg_replace('/\s+/u',' ',html_entity_decode(strip_tags($value),ENT_QUOTES|ENT_HTML5,'UTF-8')));
    }
    private static function id(mixed $id):string
    {
        if(!(is_string($id)||is_int($id))||!preg_match('/^[a-z0-9_-]{1,80}$/iD',(string)$id))self::invalid();
        return (string)$id;
    }
    private static function params(string $path):array
    {
        parse_str(parse_url($path,PHP_URL_QUERY)??'',$params);
        return $params;
    }
    public static function checkPath(string $path,string $student,bool $write):void
    {
        if(strlen($path)>2200||preg_match('/[\x00-\x20#\\\\]/',$path))self::invalid();
        $base=explode('?',$path,2)[0];
        $q=self::params($path);
        if(!str_contains($path,'?')||count($q)!==substr_count($path,'&')+1)self::invalid();
        foreach($q as $value)if(!is_string($value))self::invalid();
        if(!$write&&$base===self::BASE.'_PartialListStudent__AE_Appointment'){
            if(($q['studentID']??null)!==$student||array_diff(array_keys($q),['studentID','Page'])||
                (isset($q['Page'])&&!ctype_digit($q['Page'])))self::invalid();
            return;
        }
        foreach(self::ACTIONS as $op=>$name)if($base===self::BASE.$name){
            if(isset($q['_'])&&!ctype_digit($q['_']))self::invalid();
            unset($q['_']);
            if($op==='create'){
                if($q!==['studentID'=>$student])self::invalid();
            }else{
                if(array_keys($q)!==['aeaID'])self::invalid();
                self::id($q['aeaID']);
            }
            return;
        }
        if(!$write)foreach(self::LOOKUPS as $op=>$name)if($base===self::AJAX.$name){
            $keys=match($op){'units'=>['searchText'],'schedules'=>['aeID','searchText'],'info'=>['aesID'],'times'=>['aesID','day']};
            if(array_keys($q)!==$keys)self::invalid();
            foreach(['aesID','aeID'] as $k)if(isset($q[$k]))self::id($q[$k]);
            if(isset($q['day']))self::date($q['day']);
            return;
        }
        self::invalid();
    }
    private static function localPath(string $url):string
    {
        return preg_replace('~^https://bars\.mpei\.ru(?=/)~i','',$url);
    }
    private static function date(string $value,bool $time=false):string
    {
        $format=$time?'d.m.Y H:i':'d.m.Y';
        $date=\DateTimeImmutable::createFromFormat('!'.$format,$value,new \DateTimeZone('Europe/Moscow'));
        if(!$date||$date->format($format)!==$value)self::invalid();
        return $date->format($time?DATE_ATOM:'Y-m-d');
    }
    public static function parsePage(string $html,string $student,int $page=1):array
    {
        if(!preg_match('~<table\b[^>]*\bid=["\']tbl__PartialListStudent__AE_Appointment["\'][^>]*>.*?</table\s*>~is',$html))self::invalid();
        $x=BarsHtml::document($html);
        $tables=$x->query('//table[@id="tbl__PartialListStudent__AE_Appointment"]');
        if($tables->length!==1)self::invalid();
        $table=$tables[0];
        $href=self::localPath($table->getAttribute('data-q-href'));
        if($href!==self::listPath($student,true)||(int)$table->getAttribute('data-q-page')!==$page||
            !in_array($table->getAttribute('data-q-state'),['','1'],true))self::invalid();
        $heads=$x->query('./thead/tr/th',$table);
        if($heads->length!==5)self::invalid();
        foreach(['Подразделение','График приёма','Дополнительная информация','Дата и время приёма'] as $i=>$text)
            if(str_replace('ё','е',BarsHtml::text($heads[$i]))!==str_replace('ё','е',$text))self::invalid();
        $create=false;
        foreach($x->query('.//a[@data-modal and @href]',$heads[4]) as $a){
            $path=self::localPath($a->getAttribute('href'));
            if($path===self::BASE.self::ACTIONS['create'].'?studentID='.rawurlencode($student))$create=true;
        }
        $items=[];
        foreach($x->query('./tbody/tr | ./tr',$table) as $row){
            $cells=$x->query('./td',$row);
            if($cells->length!==5)self::invalid();
            [$unit,$schedule,$info,$date]=array_map(BarsHtml::text(...),iterator_to_array($cells));
            if(!$unit||!$schedule||mb_strlen($unit)>512||mb_strlen($schedule)>1000||mb_strlen($info)>6000)self::invalid();
            $remote=null;$actions=[];
            foreach($x->query('.//a[@data-modal and @href]',$cells[4]) as $a){
                $path=self::localPath($a->getAttribute('href'));
                $op=array_search(basename(explode('?',$path)[0]),self::ACTIONS,true);
                if(!in_array($op,['move','cancel'],true))continue;
                self::checkPath($path,$student,false);
                $key=self::params($path)['aeaID']??null;
                if(!$key||($remote!==null&&$remote!==$key))self::invalid();
                $remote=$key;$actions[]=$op;
            }
            $start=self::date($date,true);
            preg_match('/(?:^|\s)(?:аудитория|ауд\.?|кабинет|каб\.)\s*[:№]?\s*([А-ЯЁA-Z]{0,3}[- ]?\d{1,4}[а-яa-z]?)(?=[\s,.;)]|$)/ui',$info.' '.$schedule,$match);
            $room=trim($match[1]??'');
            $items[]=compact('unit','schedule','info','room','start','remote','actions');
        }
        if($x->query('//*[@id="AE_Appointment_Search" and normalize-space(@value)!=""]')->length)self::invalid();
        if(!$items&&!$create&&!$x->query('//*[@id="AE_Appointment_Pager"]')->length)self::invalid();
        $next=false;
        foreach($x->query('//*[@id="AE_Appointment_Pager"]//a[@href]') as $a){
            $num=basename(parse_url($a->getAttribute('href'),PHP_URL_PATH)??'');
            if(!ctype_digit($num))self::invalid();
            if((int)$num>$page)$next=true;
        }
        return compact('items','create','next');
    }
    public function listing():array
    {
        $all=[];$known=[];$page=1;
        do{
            if($page>20)self::invalid();
            $path=self::listPath($this->student,true).($page>1?'&Page='.$page:'');
            $data=self::parsePage($this->client->appointmentRequest($path,$this->student),$this->student,$page);
            if($page===1)$create=$data['create'];
            foreach($data['items'] as $item){
                $key=Crypto::hash(json_encode($item['remote']!==null?['id',$item['remote']]:['row',$item['unit'],$item['schedule'],$item['start'],$item['info']],JSON_THROW_ON_ERROR));
                if(isset($known[$key])&&$item['remote']!==null)self::invalid();
                $ordinal=$known[$key]=($known[$key]??0)+1;
                $all[$ordinal===1?$key:Crypto::hash($key.':'.$ordinal)]=$item;
            }
            $page++;
        }while($data['next']);
        return ['items'=>$all,'create'=>$create];
    }

    private function lookup(string $op,array $params):array
    {
        $url=self::AJAX.self::LOOKUPS[$op].'?'.http_build_query($params,'','&',PHP_QUERY_RFC3986);
        $raw=$this->client->appointmentRequest($url,$this->student);
        $data=json_decode(ltrim($raw,"\xEF\xBB\xBF \n\r\t"),true,16);
        if(!is_array($data)||($op!=='info'&&!array_is_list($data)))self::invalid();
        return $data;
    }
    private function proof(string $type,string $parent,string $id,string $label):string
    {
        return Crypto::hash(json_encode(['appointment',$this->student,$type,$parent,$id,$label],JSON_THROW_ON_ERROR));
    }
    public function options(string $type,string $unit,string $search):array
    {
        $params=$type==='units'?[]:['aeID'=>self::id($unit)];
        $items=[];
        foreach($this->lookup($type,$params+['searchText'=>$search]) as $option){
            if(!is_array($option))self::invalid();
            $id=self::id($option['id']??null);
            $text=self::clean($option['text']??null,1000);
            if($text==='')self::invalid();
            $disabled=!in_array($option['disabled']??false,[false,0,'0','false'],true);
            $proof=$disabled?null:$this->proof($type,$unit,$id,$text);
            $items[]=compact('id','text','disabled','proof');
        }
        return $items;
    }
    public function choice(array $input,string $name,string $parent=''):array
    {
        $type=$name==='unit'?'units':'schedules';
        $choice=$input[$name]??null;
        if(!is_array($choice))throw new ApiError(422,'APPOINTMENT_CHOICE','Снова выберите подразделение и график.');
        $id=Input::text($choice,'id',80);
        $text=Input::text($choice,'text',1000);
        if(!hash_equals($this->proof($type,$parent,$id,$text),Input::text($choice,'proof',64)))
            throw new ApiError(422,'APPOINTMENT_CHOICE','Выберите доступный вариант из списка БАРС.');
        return compact('id','text');
    }
    public function info(string $schedule):array
    {
        $data=$this->lookup('info',['aesID'=>self::id($schedule)]);
        if(!is_array($data['days']??null))self::invalid();
        $days=[];
        foreach($data['days'] as $day){
            if(!is_string($day))self::invalid();
            $days[]=self::date($day);
        }
        sort($days);
        $condition=self::clean($data['condition']??null,8000);
        $info=self::clean($data['info']??null,8000);
        $revision=Crypto::hash(json_encode([$this->student,$schedule,$condition,$info],JSON_THROW_ON_ERROR));
        return ['days'=>array_values(array_unique($days))]+compact('condition','info','revision');
    }
    public function times(string $schedule,string $day):array
    {
        $date=\DateTimeImmutable::createFromFormat('!Y-m-d',$day,new \DateTimeZone('Europe/Moscow'));
        if(!$date||$date->format('Y-m-d')!==$day)throw new ApiError(422,'INVALID_DATE','Выберите дату.');
        $times=[];
        foreach($this->lookup('times',['aesID'=>self::id($schedule),'day'=>$date->format('d.m.Y')]) as $slot){
            foreach(['Hour'=>23,'Minute'=>59] as $field=>$max){
                $v=$slot[$field]??null;
                if(!(is_string($v)||is_int($v))||!preg_match('/^\d{1,2}$/D',(string)$v)||(int)$v>$max)self::invalid();
            }
            $time=sprintf('%02d:%02d',$slot['Hour'],$slot['Minute']);
            if($date->setTime((int)$slot['Hour'],(int)$slot['Minute'])->getTimestamp()>time())$times[]=$time;
        }
        sort($times);
        return array_values(array_unique($times));
    }
    public static function form(string $html,string $student,string $op,?string $remote,array $values):array
    {
        $x=BarsHtml::document($html);
        $forms=$x->query('//form[.//input[@name="__RequestVerificationToken"]]');
        $reject=static function():never{
            throw new ApiError(409,'BARS_APPOINTMENT_FORM','БАРС не предоставил совместимую форму. Операция не отправлена.');
        };
        if($forms->length!==1)$reject();
        $form=$forms[0];
        $path=self::localPath($form->getAttribute('action'));
        if(strtolower($form->getAttribute('method'))!=='post'||explode('?',$path)[0]!==self::BASE.self::ACTIONS[$op]||
            !in_array(strtolower($form->getAttribute('enctype')),['','application/x-www-form-urlencoded'],true))$reject();
        self::checkPath($path,$student,true);
        if($op!=='create'&&self::params($path)['aeaID']!==$remote)$reject();
        if(!$x->query('.//button[not(@disabled) and (@type="submit" or not(@type))] | .//input[@type="submit" and not(@disabled)]',$form)->length)$reject();
        $fields=[];
        foreach($x->query('.//input[@name]|.//select[@name]|.//textarea[@name]|.//button[@name]',$form) as $input){
            $name=$input->getAttribute('name');
            $value=$input->getAttribute('value');
            if(isset($fields[$name])||$input->hasAttribute('disabled'))$reject();
            if($name==='StudentID'&&$value!==$student)$reject();
            if(in_array($name,['ID','AEA_ID','aeaID','AE_AppointmentID'],true)&&($remote===null||$value!==$remote))$reject();
            if(array_key_exists($name,$values)){
                if($input->hasAttribute('readonly')&&$value!==$values[$name])$reject();
                $fields[$name]=$values[$name];
            }elseif($input->getAttribute('type')==='hidden'&&in_array($name,['__RequestVerificationToken','StudentID','ID','AEA_ID','aeaID','AE_AppointmentID'],true)){
                $fields[$name]=$value;
            }else $reject();
        }
        if(empty($fields['__RequestVerificationToken'])||array_diff_key($values,$fields)||
           ($op==='create'&&!isset($fields['StudentID'])))$reject();
        return [$path,$fields];
    }
    public function prepare(string $op,?string $remote,array $values):array
    {
        $args=$op==='create'?['studentID'=>$this->student]:['aeaID'=>self::id($remote)];
        $path=self::BASE.self::ACTIONS[$op].'?'.http_build_query($args);
        $html=$this->client->appointmentRequest($path,$this->student);
        return self::form($html,$this->student,$op,$remote,$values);
    }
    public function submit(string $path,array $fields):void
    {
        $response=$this->client->appointmentRequest($path,$this->student,$fields);
        if(str_contains($response,'validation-summary-errors')||str_contains($response,'field-validation-error'))
            throw new ApiError(409,'BARS_APPOINTMENT_REJECTED','БАРС отклонил изменение. Проверьте условия и доступное время.');
    }
}
