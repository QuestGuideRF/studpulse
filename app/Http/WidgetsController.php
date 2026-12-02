<?php declare(strict_types=1);
namespace StudPulse\Http;

use StudPulse\Bars\ProviderFactory;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Domain\{GroupRating,GroupRatingReport,Preferences,Widgets};
use StudPulse\Integrations\{MpeiMailCache,MpeiMailConnections};
use StudPulse\Security\{Auth,Crypto};

final class WidgetsController
{
    private const TOKEN_NAME='StudPulse Widgets';
    private const TOKEN_SCOPE='widgets:read';

    public function list(Auth $auth): array
    {
        $auth->browserOnly();
        $rows=DB::all('SELECT id,name,config,revision,updated_at FROM scriptable_widgets WHERE user_id=? AND disabled_at IS NULL ORDER BY updated_at DESC,id',[$auth->user['id']]);
        foreach($rows as &$row){$row['config']=json_decode($row['config'],true,32,JSON_THROW_ON_ERROR);$row['revision']=(int)$row['revision'];}
        return ['items'=>$rows];
    }

    public function show(Auth $auth,string $id): array
    {
        $auth->browserOnly();
        return $this->owned($auth,$id);
    }

    public function create(Auth $auth,Request $request): array
    {
        $auth->browserOnly();
        $config=Widgets::validate($request->body['config']??[]);
        $id=DB::id();
        DB::run('INSERT INTO scriptable_widgets(id,user_id,name,config) VALUES(?,?,?,CAST(? AS JSON))',[$id,$auth->user['id'],$config['name'],json_encode($config,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR)]);
        return ['id'=>$id,'name'=>$config['name'],'config'=>$config,'revision'=>1];
    }

    public function update(Auth $auth,Request $request,string $id): array
    {
        $auth->browserOnly();
        $row=$this->owned($auth,$id);
        $revision=$request->body['revision']??null;
        if (!is_int($revision) || $revision<1) throw new ApiError(422,'REVISION_REQUIRED','Укажите версию конфигурации.');
        $config=Widgets::validate($request->body['config']??[],$row['config']);
        $updated=DB::run('UPDATE scriptable_widgets SET name=?,config=CAST(? AS JSON),revision=revision+1,updated_at=UTC_TIMESTAMP(6) WHERE id=? AND user_id=? AND disabled_at IS NULL AND revision=?',[$config['name'],json_encode($config,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR),$id,$auth->user['id'],$revision])->rowCount();
        if (!$updated) throw new ApiError(409,'WIDGET_VERSION_CONFLICT','Виджет изменён на другом устройстве. Обновите список.');
        if ($row['config']['background']!==null && $config['background']===null) Widgets::removeImage($auth->user['id'],$id,$row['config']['background']);
        return ['id'=>$id,'name'=>$config['name'],'config'=>$config,'revision'=>$revision+1];
    }

    public function duplicate(Auth $auth,Request $request,string $id): array
    {
        $auth->browserOnly();
        $source=$this->owned($auth,$id);
        $config=$source['config'];
        $name=$request->body['name']??($config['name'].' — копия');
        if (!is_string($name)) throw new ApiError(422,'WIDGET_NAME','Проверьте название копии.');
        $config=Widgets::validate(array_replace($config,['name'=>$name]));
        $newId=DB::id();
        DB::transaction(function()use($auth,$config,$newId,$id):void{
            DB::run('INSERT INTO scriptable_widgets(id,user_id,name,config) VALUES(?,?,?,CAST(? AS JSON))',[$newId,$auth->user['id'],$config['name'],json_encode($config,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR)]);
            $old=Widgets::imagePath($auth->user['id'],$id,$config['background']['version']??null);$new=Widgets::imagePath($auth->user['id'],$newId,$config['background']['version']??null);
            if ($config['background']!==null && is_file($old)) { $dir=dirname($new);if(!is_dir($dir))mkdir($dir,0700,true);if(!copy($old,$new))throw new \RuntimeException('Widget image copy failed');@chmod($new,0600); }
        });
        return ['id'=>$newId,'name'=>$config['name'],'config'=>$config,'revision'=>1];
    }

    public function delete(Auth $auth,string $id): array
    {
        $auth->browserOnly();
        $row=$this->owned($auth,$id);
        DB::run("UPDATE scriptable_widgets SET disabled_at=UTC_TIMESTAMP(6),revision=revision+1,updated_at=UTC_TIMESTAMP(6),name='Удалённый виджет',config=JSON_OBJECT() WHERE id=? AND user_id=? AND disabled_at IS NULL",[$id,$auth->user['id']]);
        Widgets::removeImage($auth->user['id'],$id,$row['config']['background']??null);
        $remaining=(int)DB::one('SELECT COUNT(*) AS total FROM scriptable_widgets WHERE user_id=? AND disabled_at IS NULL',[$auth->user['id']])['total'];
        $revoked=0;
        if ($remaining===0) $revoked=DB::run("UPDATE api_tokens SET revoked_at=UTC_TIMESTAMP(6) WHERE user_id=? AND name=? AND revoked_at IS NULL AND JSON_LENGTH(scopes)=1 AND JSON_CONTAINS(scopes,JSON_QUOTE(?))",[$auth->user['id'],self::TOKEN_NAME,self::TOKEN_SCOPE])->rowCount();
        return ['deleted'=>true,'remaining'=>$remaining,'accessKeyRevoked'=>$revoked>0];
    }

    public function access(Auth $auth): array
    {
        $auth->browserOnly();
        $token=$this->currentToken($auth->user['id']);
        return ['enabled'=>$token!==null,'version'=>$token['token_prefix']??null];
    }

    public function issueAccess(Auth $auth,Request $request): array
    {
        $auth->browserOnly();
        $user=$auth->user['id'];$lock='sp:widget-access:'.substr(hash('sha256',$user),0,32);
        if(!(int)DB::one('SELECT COUNT(*) AS total FROM scriptable_widgets WHERE user_id=? AND disabled_at IS NULL',[$user])['total'])throw new ApiError(409,'WIDGET_REQUIRED','Сначала создайте виджет.');
        if(!(int)DB::one('SELECT GET_LOCK(?,2) AS acquired',[$lock])['acquired'])throw new ApiError(409,'WIDGET_ACCESS_BUSY','Повторите создание ключа через несколько секунд.');
        try{
            $current=$this->currentToken($user);$rotate=($request->body['rotate']??false)===true;
            if($current&&!$rotate)return ['created'=>false,'token'=>null,'version'=>$current['token_prefix'],'requiresRotation'=>true];
            if($current||$rotate)DB::run("UPDATE api_tokens SET revoked_at=UTC_TIMESTAMP(6) WHERE user_id=? AND name=? AND revoked_at IS NULL AND expires_at IS NULL AND JSON_LENGTH(scopes)=1 AND JSON_CONTAINS(scopes,JSON_QUOTE(?))",[$user,self::TOKEN_NAME,self::TOKEN_SCOPE]);
            $raw='sp_'.Crypto::token();$id=DB::id();
            DB::run('INSERT INTO api_tokens(id,user_id,name,token_prefix,token_hash,scopes,expires_at) VALUES(?,?,?,?,?,?,NULL)',[$id,$user,self::TOKEN_NAME,substr($raw,0,12),Crypto::hash($raw),json_encode([self::TOKEN_SCOPE],JSON_THROW_ON_ERROR)]);
            return ['created'=>true,'token'=>$raw,'version'=>substr($raw,0,12),'requiresRotation'=>false];
        }finally{DB::run('SELECT RELEASE_LOCK(?)',[$lock]);}
    }

    public function revokeAccess(Auth $auth): array
    {
        $auth->browserOnly();
        $count=DB::run("UPDATE api_tokens SET revoked_at=UTC_TIMESTAMP(6) WHERE user_id=? AND name=? AND revoked_at IS NULL AND JSON_LENGTH(scopes)=1 AND JSON_CONTAINS(scopes,JSON_QUOTE(?))",[$auth->user['id'],self::TOKEN_NAME,self::TOKEN_SCOPE])->rowCount();
        return ['revoked'=>$count>0];
    }

    public function uploadBackground(Auth $auth,Request $request,string $id): array
    {
        $auth->browserOnly();
        $row=$this->owned($auth,$id);
        $files=Request::uploadedFiles();$file=$files[0]??null;$tmp=$file['tmp_name']??null;
        if (!is_array($file) || ($file['error']??null)!==UPLOAD_ERR_OK || !is_string($tmp) || !is_uploaded_file($tmp)) throw new ApiError(422,'WIDGET_IMAGE_UPLOAD','Выберите фотографию.');
        $size=filesize($tmp);$mime=(new \finfo(FILEINFO_MIME_TYPE))->file($tmp);$dimensions=@getimagesize($tmp);
        if (!$size || $size>1_500_000 || !in_array($mime,['image/jpeg','image/png','image/webp'],true) || !$dimensions || $dimensions[0]>4096 || $dimensions[1]>4096 || $dimensions[0]*$dimensions[1]>16_000_000) throw new ApiError(422,'WIDGET_IMAGE_FORMAT','Используйте JPEG, PNG или WebP до 1,5 МБ и 16 мегапикселей.');
        $hash=hash_file('sha256',$tmp);if(!$hash)throw new ApiError(503,'WIDGET_STORAGE','Не удалось прочитать фотографию.');
        $version=DB::id();$dir=dirname(Widgets::imagePath($auth->user['id'],$id));$path=Widgets::imagePath($auth->user['id'],$id);
        if(!is_dir($dir)&&!mkdir($dir,0700,true)&&!is_dir($dir))throw new ApiError(503,'WIDGET_STORAGE','Файловое хранилище недоступно.');
        $path=Widgets::imagePath($auth->user['id'],$id,$version);
        $temporary=$path.'.'.bin2hex(random_bytes(6)).'.tmp';
        if(!move_uploaded_file($tmp,$temporary))throw new ApiError(503,'WIDGET_STORAGE','Не удалось сохранить фотографию.');
        @chmod($temporary,0600);if(!@rename($temporary,$path)){@unlink($temporary);throw new ApiError(503,'WIDGET_STORAGE','Не удалось сохранить фотографию.');}
        $old=$row['config']['background']??null;$background=['version'=>$version,'mime'=>$mime,'bytes'=>$size,'sha256'=>$hash,'focusX'=>(float)($old['focusX']??0.5),'focusY'=>(float)($old['focusY']??0.5),'overlay'=>(float)($old['overlay']??0.28),'overlayMode'=>$old['overlayMode']??'dark'];
        $config=Widgets::validate(array_replace($row['config'],['background'=>$background]));
        $revision=(int)$row['revision'];
        $saved=DB::run('UPDATE scriptable_widgets SET config=CAST(? AS JSON),revision=revision+1,updated_at=UTC_TIMESTAMP(6) WHERE id=? AND user_id=? AND revision=? AND disabled_at IS NULL',[json_encode($config,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR),$id,$auth->user['id'],$revision])->rowCount();
        if(!$saved){Widgets::removeImage($auth->user['id'],$id,$background);throw new ApiError(409,'WIDGET_VERSION_CONFLICT','Виджет изменён на другом устройстве. Обновите список.');}
        if($old!==null)Widgets::removeImage($auth->user['id'],$id,$old);
        return ['background'=>$background,'config'=>$config,'revision'=>$revision+1];
    }

    public function background(Auth $auth,string $id): never
    {
        if($auth->apiToken){$this->assertWidgetToken($auth);}else{$auth->browserOnly();}
        $row=$this->owned($auth,$id);
        $background=$row['config']['background']??null;
        if(!$background)throw new ApiError(404,'WIDGET_IMAGE_MISSING','У виджета нет фоновой фотографии.');
        $path=Widgets::imagePath($auth->user['id'],$id,$background['version']);
        if(!is_file($path)||filesize($path)!==$background['bytes']||!hash_equals($background['sha256'],hash_file('sha256',$path)?:''))throw new ApiError(404,'WIDGET_IMAGE_MISSING','Фоновая фотография недоступна.');
        $etag='"'.$background['version'].'"';header('ETag: '.$etag);header('Cache-Control: private, max-age=31536000, immutable');header('Content-Type: '.$background['mime']);header('X-Content-Type-Options: nosniff');
        if((new Request())->header('If-None-Match')===$etag){http_response_code(304);exit;}
        header('Content-Length: '.(string)$background['bytes']);readfile($path);exit;
    }

    public function data(Auth $auth,Request $request,string $id): array
    {
        $this->assertWidgetToken($auth);
        $widget=$this->owned($auth,$id);
        $revision=(int)$widget['revision'];
        $config=$widget['config'];
        $same=(int)$request->header('X-Widget-Revision')===$revision;
        $dataRevision=$this->dataRevision($config);
        $clientDataRevision=$request->header('X-Widget-Data-Revision');
        $fetchedAt=$request->header('X-Widget-Data-Fetched-At');
        $freshTimestamp=is_string($fetchedAt)&&ctype_digit($fetchedAt)&&(int)$fetchedAt>0&&(int)$fetchedAt<=time()+60;
        $refreshData=!$freshTimestamp||time()-(int)$fetchedAt>=86400||!is_string($clientDataRevision)||!hash_equals($dataRevision,$clientDataRevision);
        $checkedAt=$freshTimestamp?(int)$fetchedAt:0;
        $data=null;
        if($refreshData){$checkedAt=time();try{$data=$this->dataFor($auth,$config);}catch(ApiError){$refreshData=false;}}
        return ['id'=>$id,'configRevision'=>$revision,'config'=>$same?null:$config,'backgroundVersion'=>$config['background']['version']??null,
            'backgroundUrl'=>$config['background']?'/api/v1/widgets/'.$id.'/background?v='.$config['background']['version']:null,'timezone'=>'Europe/Moscow',
            'dataRevision'=>$dataRevision,'dataCheckedAt'=>$checkedAt,'dataFetched'=>$refreshData,'data'=>$data];
    }

    public function config(Auth $auth,Request $request,string $id): array
    {
        $this->assertWidgetToken($auth);
        $widget=$this->owned($auth,$id);$revision=(int)$widget['revision'];
        $same=(int)$request->header('X-Widget-Revision')===$revision;
        return ['id'=>$id,'configRevision'=>$revision,'config'=>$same?null:$widget['config'],
            'backgroundVersion'=>$widget['config']['background']['version']??null,
            'backgroundUrl'=>$widget['config']['background']?'/api/v1/widgets/'.$id.'/background?v='.$widget['config']['background']['version']:null];
    }

    public function preview(Auth $auth,Request $request): array
    {
        $auth->browserOnly();
        $config=Widgets::validate($request->body['config']??[]);
        return ['data'=>$this->dataFor($auth,$config),'timezone'=>'Europe/Moscow'];
    }

    private function dataFor(Auth $auth,array $config): array
    {
        $blocks=$config['type']==='combined'?$config['blocks']:[$config['type']];
        $needsSchedule=(bool)array_intersect($blocks,['schedule_today','schedule_tomorrow','next_class','current_class']);
        $data=['schedule'=>[],'rating'=>null,'mail'=>null,'notifications'=>[]];
        if($needsSchedule){
            $zone=new \DateTimeZone('Europe/Moscow');$utc=new \DateTimeZone('UTC');
                $start=(new \DateTimeImmutable('today',$zone));$finish=$start->modify('+36 days');
                $from=$start->setTimezone($utc)->format('Y-m-d H:i:s');$to=$finish->setTimezone($utc)->format('Y-m-d H:i:s');
                $result=ProviderFactory::make($auth)->getMySchedule($from,$to);
                $pref=DB::one('SELECT preferences FROM user_preferences WHERE user_id=?',[$auth->user['id']]);
                $preferences=$pref?json_decode($pref['preferences'],true,32,JSON_THROW_ON_ERROR):[];
                $lessonColors=is_array($preferences['lessonColors']??null)?$preferences['lessonColors']:[];
                foreach($result->items as $item){
                    if(!is_array($item)||($item['status']??'')==='cancelled'||empty($item['start_at'])||empty($item['end_at']))continue;
                    $begin=new \DateTimeImmutable((string)$item['start_at'],$utc);$end=new \DateTimeImmutable((string)$item['end_at'],$utc);
                    $type=(string)($item['class_type']??'');$key=$this->lessonColorKey($type);
                    $defaults=['lecture'=>'#6479e6','practice'=>'#2d9d77','laboratory'=>'#b06ad3','consultation'=>'#cc8730','assessment'=>'#d35d76','other'=>'#658497'];
                    $lesson=['title'=>mb_substr((string)($item['subject_title']??$item['title']??'Занятие'),0,180),
                        'start'=>$begin->format('c'),'end'=>$end->format('c'),'day'=>$begin->setTimezone($zone)->format('Y-m-d'),
                        'room'=>$config['fields']['room']?(string)($item['room_title']??$item['room_name']??$item['room']??$item['official_room_code']??''):null,
                        'type'=>$config['fields']['classType']?$type:null,
                        'teacher'=>$config['fields']['teacher']?(string)($item['teacher_name']??$item['teacher']??''):null,
                        'color'=>$config['fields']['classType']?($lessonColors[$key]??$defaults[$key]):$config['colors']['title']];
                    if(!$config['fields']['date'])unset($lesson['day']);
                    if(!$config['fields']['room'])unset($lesson['room']);
                    if(!$config['fields']['classType'])unset($lesson['type']);
                    if(!$config['fields']['teacher'])unset($lesson['teacher']);
                    $data['schedule'][]=$lesson;
                }
                usort($data['schedule'],static fn($a,$b)=>strcmp($a['start'],$b['start']));
        }
        if(in_array('group_rating',$blocks,true)){
            $rating=$this->ownRating($auth->user['id']);
            if($rating!==null){
                if(!$config['fields']['average'])unset($rating['average']);
                if(!$config['fields']['absences'])unset($rating['absences']);
            }
            $data['rating']=$rating;
        }
        if(in_array('mail',$blocks,true))$data['mail']=$this->unreadMail($auth->user['id']);
        if(in_array('notifications',$blocks,true))$data['notifications']=$this->recentNotifications($auth,$config['fields']['notificationBody']);
        return $data;
    }

    private function dataRevision(array $config): string
    {
        $shape=['type'=>$config['type'],'blocks'=>$config['blocks'],'fields'=>$config['fields']];
        return hash('sha256',json_encode($shape,JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR));
    }

    private function ownRating(string $user): ?array
    {
        $scope=GroupRating::scope($user);if(!$scope)return null;
        $card=GroupRating::card($scope,$user,GroupRatingReport::get($scope),[]);if(!$card)return null;
        return ['place'=>$card['position']??null,
            'average'=>($card['visibility']??'rank')==='rank'?null:($card['average']??null),
            'absences'=>($card['visibility']??'rank')==='grades'?($card['attendance']['total']??null):null];
    }

    private function unreadMail(string $user): ?int
    {
        $idle=max(1,min(30,(int)Config::get('SESSION_IDLE_DAYS','7')));
        $connections=DB::all("SELECT c.* FROM mpei_mail_connections c JOIN user_sessions s ON s.id=c.session_id
            WHERE s.user_id=? AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
                AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY) AND c.expires_at>UTC_TIMESTAMP(6)
            ORDER BY s.last_seen_at DESC LIMIT 10",[$user]);
        foreach($connections as $connection){
            try{
                [$login]=MpeiMailConnections::credentials($connection);
                $count=MpeiMailCache::unread([$user,MpeiMailConnections::mailboxKey($login),'inbox']);
                if($count!==null)return $count;
            }catch(\Throwable){continue;}
        }
        return null;
    }

    private function recentNotifications(Auth $auth,bool $withBody): array
    {
        $stored=DB::one('SELECT preferences FROM user_preferences WHERE user_id=?',[$auth->user['id']]);
        $preferences=$stored?json_decode($stored['preferences'],true,32,JSON_THROW_ON_ERROR):[];
        $categories=Preferences::notificationSettings(is_array($preferences['notifications']??null)?$preferences['notifications']:[]);
        $bodyColumn=$withBody?'n.body,':'';
        $rows=DB::all("SELECT n.id,n.type,n.title,$bodyColumn n.created_at,n.related_type,n.related_id FROM notifications n
            WHERE n.recipient_user_id=? AND (n.expires_at IS NULL OR n.expires_at>UTC_TIMESTAMP(6)) AND n.type NOT IN ('mpei_mail','journal')
            ORDER BY n.created_at DESC,n.id DESC LIMIT 30",[$auth->user['id']]);
        $items=[];
        foreach($rows as $row){
            $preference=$this->notificationPreference($row['type']);
            if($preference!==null&&empty($categories[$preference]))continue;
            $target=match($row['related_type']){'material'=>$row['related_id']?'/materials/'.$row['related_id']:'/library','homework'=>$row['related_id']?'/homework/'.$row['related_id']:'/homework',default=>$this->notificationLink($row['type'])};
            $item=['id'=>$row['id'],'type'=>$row['type'],'title'=>$row['title'],'createdAt'=>gmdate('c',strtotime($row['created_at'].' UTC')),'url'=>$target];
            if($withBody)$item['body']=$row['body'];
            $items[]=$item;
            if(count($items)>=8)break;
        }
        return $items;
    }

    private function notificationPreference(string $type): ?string
    {
        return match($type){'homework','example','homework_example'=>'homework','announcement'=>'announcements','reminder'=>'reminders',
            'schedule_change'=>'scheduleChanges','bars_grade'=>'newGrades','bars_retake'=>'retakes','bars_grade_change'=>'gradeChanges',
            'bars_absence'=>'absences','bars_assessment'=>'assessments','material'=>'materials',
            'bars_thanks'=>'barsThanks','bars_order','bars_orders'=>'barsOrders','bars_event','bars_events'=>'barsEvents','bars_discipline'=>'barsDiscipline',
            'bars_status'=>'barsStatus','bars_other'=>'barsOther',default=>str_starts_with($type,'bars_')?'barsOther':null};
    }

    private function notificationLink(string $type): string
    {
        return match($type){'bars_grade','bars_grade_change','bars_retake','bars_assessment'=>'/grades','bars_absence'=>'/attendance','schedule_change'=>'/schedule',
            'mpei_mail'=>'/mail',default=>'/notifications'};
    }

    private function lessonColorKey(string $type): string
    {
        $type=mb_strtolower(trim($type));
        return match(true){preg_match('/^(?:лаб|лб\\.?)/u',$type)===1=>'laboratory',preg_match('/^(?:практ|семинар|пр\\.?)/u',$type)===1=>'practice',
            preg_match('/^(?:лек|лк\\.?)/u',$type)===1=>'lecture',str_starts_with($type,'конс')=>'consultation',
            str_contains($type,'зач')||str_contains($type,'экзам')||str_contains($type,'аттеста')=>'assessment',default=>'other'};
    }

    private function currentToken(string $user): ?array
    {
        return DB::one('SELECT id,token_prefix FROM api_tokens WHERE user_id=? AND name=? AND revoked_at IS NULL AND expires_at IS NULL AND JSON_LENGTH(scopes)=1 AND JSON_CONTAINS(scopes,JSON_QUOTE(?)) ORDER BY created_at DESC LIMIT 1',[$user,self::TOKEN_NAME,self::TOKEN_SCOPE]);
    }

    private function assertWidgetToken(Auth $auth): void
    {
        if(!$auth->apiToken || $auth->apiToken['name']!==self::TOKEN_NAME || json_decode($auth->apiToken['scopes'],true)!==[self::TOKEN_SCOPE]) throw new ApiError(403,'WIDGET_TOKEN_REQUIRED','Для виджета нужен ключ доступа StudPulse Widgets.');
    }

    private function owned(Auth $auth,string $id): array
    {
        $row=DB::one('SELECT id,name,config,revision,disabled_at FROM scriptable_widgets WHERE id=? AND user_id=?',[$id,$auth->user['id']]);
        if(!$row)throw new ApiError(404,'WIDGET_NOT_FOUND','Виджет недоступен.');
        if($row['disabled_at']!==null)throw new ApiError(410,'WIDGET_REVOKED','Виджет удалён.');
        $row['config']=json_decode($row['config'],true,32,JSON_THROW_ON_ERROR);$row['revision']=(int)$row['revision'];
        return $row;
    }
}
