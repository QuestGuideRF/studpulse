<?php declare(strict_types=1);namespace StudPulse\Bars;use StudPulse\Config;use StudPulse\Database\DB;use StudPulse\Domain\GroupRating;use StudPulse\Http\ApiError;use StudPulse\Integrations\MpeiSchedule;use StudPulse\Integrations\ScheduleSubgroups;use StudPulse\Security\{Auth,Crypto};final class BarsOfficialAdapter extends UnavailableAdapter{public function __construct(private Auth$auth,private?float$deadline=null){}public function capabilities():array{$map=parent::capabilities();foreach($map as&$capability){$capability=['status'=>CapabilityStatus::Unsupported->value,'reason'=>'Этот раздел ещё не подключён.'];}unset($capability);foreach(['identifyCurrentUser','getCurrentStudentProfile','getMyGroup','getMySchedule','getSubjects','getGradesAndAssessments','getRating','getAttendance','verifyAttendanceQr']as$method){$map[$method]=['status'=>CapabilityStatus::Supported->value];}return$map;}protected function blocked():never{throw new ApiError(503,'BLOCKED_EXTERNAL','Этот раздел БАРС ещё не подключён.');}private function credential():array{$row=DB::one("SELECT c.*,p.id AS connection FROM provider_credentials c JOIN provider_connections p ON p.id=c.connection_id WHERE p.user_id=? AND p.provider='bars' AND p.connection_status='connected' AND c.expires_at>UTC_TIMESTAMP(6)",[$this->auth->user['id']]);if(!$row){throw new ApiError(401,'BARS_LOGIN_REQUIRED','Для получения данных БАРС войдите заново.');}return[$row,json_decode(Crypto::decrypt($row['ciphertext']),true,32,JSON_THROW_ON_ERROR)];}public function identifyCurrentUser():ProviderResult{[,$data]=$this->credential();return new ProviderResult([['id'=>$data['profile']['id'],'name'=>$data['profile']['name']]],'БАРС МЭИ',$data['verifiedAt']??null);}public function watchStatus():ProviderResult
{
    $entry=$this->read('navigation',$this->loadNavigation(...));
    [,$state]=$this->credential();
    $profile=array_replace($state['profile'],$entry['value']['profile']??[]);
    return $this->result($entry,[$profile]);
}
public function getCurrentStudentProfile():ProviderResult{[,$data]=$this->credential();if(!isset($data['navigation'])){$this->sections();[,$data]=$this->credential();}$profile=$data['profile'];if(!empty($profile['course'])&&preg_match('/^(?:обучается|отчислен|зачислен|выпускник|академический отпуск)/ui',$profile['course'])){$profile['institute']??=$profile['status']??null;$profile['status']=$profile['course'];unset($profile['course']);}$details=array_replace($data['studyCache']['navigation']['value']['profile']??[],$data['studyCache']['grades']['value']['profile']??[]);return new ProviderResult([array_replace($profile,$details)],'БАРС МЭИ',$data['verifiedAt']??null);}public function getMyGroup():ProviderResult{[,$data]=$this->credential();return new ProviderResult([['code'=>$data['profile']['group']]],'БАРС МЭИ',$data['verifiedAt']??null);}public function scheduleGroup():string{$group=$this->auth->publicUser()['universityProfile']['group']??'';if($group===''){$group=$this->auth->membership['canonical_code']??'';}return$group;}public function getMySchedule(string$from,string$to,bool$all=false):ProviderResult{$result=MpeiSchedule::forGroup($this->scheduleGroup(),$from,$to);if($all){return$result;}return ScheduleSubgroups::forUser($result,$this->auth->user['id']);}
    public function getGradesAndAssessments(string$term,bool$force=false):ProviderResult{$entry=$this->gradebook($force);$grades=$entry['value'];$result=$this->result($entry,$grades['items'],['subjects'=>$grades['subjects']??[],'semester'=>$grades['semester']??null,]);GroupRating::capture($this->auth->user['id'],$result);RatingHistory::capture($this->auth->user['id'],$result);
        if (!empty($grades['ratings']) && !empty($grades['semester'])) {
            $rating = BarsStatistics::rating($this->result($entry,$grades['ratings'],['semester'=>$grades['semester']]));
            if ($rating['semester'] !== '') RatingHistory::recordPoints($this->auth->user['id'],$result,$rating);
        }
        return$result;}
    public function getSubjects(string$term):ProviderResult{$entry=$this->gradebook();$value=$entry['value'];$titles=array_column($value['subjects']??[],'title')?:array_column($value['items'],'subject_title');return$this->result($entry,array_map(static fn(string$title):array=>['title'=>$title],array_values(array_unique($titles))));}
    public function getRating(string$term,bool$force=false):ProviderResult{try{return$this->section('rating-study',$force);}catch(ApiError$error){if($error->errorCode!=='BARS_SECTION_UNAVAILABLE'){throw$error;}}$entry=$this->gradebook($force);$ratings=$entry['value']['ratings']??[];return$this->result($entry,$ratings,['semester'=>$entry['value']['semester']??null]);}
    public function getAttendance(string$term,bool$force=false):ProviderResult{$failure=null;try{$result=$this->section('attendance',$force);}catch(ApiError$error){if($error->status===401){throw$error;}$failure=$error;$result=new ProviderResult([],'БАРС МЭИ',null);}$blocks=$result->details['blocks']??[];$observed=$result->observedAt;$stale=$result->details['stale']??false;$parsed=BarsStatistics::attendance($blocks);if(!$parsed['summaryFromTotals']){try{$summary=$this->section('summary',$force);$attendance=BarsSections::attendanceBlocks($summary->details['blocks']??[]);if($attendance&&$attendance!==$blocks){$blocks=[...$attendance,...$blocks];$parsed=BarsStatistics::attendance($blocks);$observed??=$summary->observedAt;$stale=$stale||!empty($summary->details['stale']);}}catch(ApiError$error){if($error->status===401){throw$error;}$failure??=$error;}}if(!$parsed['summaryAvailable']&&!array_filter($blocks,static fn(array$block):bool=>$block['kind']==='table')&&$failure&&!in_array($failure->errorCode,['BARS_SECTION_UNAVAILABLE','BARS_ATTENDANCE_FORMAT'],true)){throw$failure;}$attendance=new ProviderResult($result->items,$result->source,$observed,[...$result->details,'blocks'=>$blocks,'attendance'=>$parsed,'stale'=>$stale,]);GroupRating::captureAttendance($this->auth->user['id'],$attendance);return$attendance;}public function verifiedMembershipGroup():string{$id=$this->auth->user['external_subject']??'';$entry=$this->read('membership:group',static function(BarsClient$client,array&$state)use($id):string{if($id===''||($state['profile']['id']??null)!==$id){return'';}foreach($client->profiles()as$profile){if($profile['id']!==$id){continue;}$code=BarsGroupCode::from($profile['group']??'');if($code===''){$details=$client->navigation($id);$code=BarsGroupCode::from($details['profile']['group']??'');}if($code!==''){$state['profile']['group']=$code;}return$code;}return'';});return!empty($entry['stale'])?'':$entry['value'];}public function verifiedJournal():?array{$period=BarsJournal::currentPeriod();$key='journal:access:v2:'.$period['academic_year'].':'.$period['season'];$entry=$this->read($key,function(BarsClient$client,array$state)use($period):array{if(($state['profile']['id']??null)!==($this->auth->user['external_subject']??'')){return[];}$code=trim($state['profile']['group']??'');$account=DB::one('SELECT login FROM bars_accounts WHERE user_id=? AND login_key=?',[$this->auth->user['id'],$state['loginKey']??'']);$login=$account['login']??'';if(!preg_match('/^[\p{L}\p{N} .\-‐‑–—]{2,40}$/uD',$code)||!preg_match('/^[a-zA-Z0-9._-]{1,100}$/D',$login)){return[];}return$client->journalAccess($code,$login,$period);});return$entry['value']?:null;}public function headmanJournal():array{$membership=$this->auth->journal();return$this->read('journal:roster:'.$membership['externalGroup'],static function(BarsClient$client)use($membership):array{return['url'=>$membership['url'],'items'=>$client->journalRoster($membership['externalGroup'])];})['value'];}public function sections():ProviderResult{[,$state]=$this->credential();if(!isset($state['navigation'])){try{$entry=$this->read('navigation',$this->loadNavigation(...));return$this->result($entry,BarsSections::catalog($this->sectionLinks($state,$entry['value']['links'])));}catch(ApiError$error){if($error->status<500){throw$error;}}}return new ProviderResult(BarsSections::catalog($this->sectionLinks($state,$state['navigation']??[])),'БАРС МЭИ',null,['navigationReady'=>isset($state['navigation'])]);}private function sectionLinks(array$state,array$links):array{$links['additional']='/bars_web/ST_AdEd/AdEdProgram/ListAdEdProgram?studentID='.rawurlencode($state['profile']['id']);if(!empty($state['loginKey'])){$links['surveys']=true;}return$links;}public function section(string$id,bool$force=false):ProviderResult{if($id==='grades'){return$this->getGradesAndAssessments('',$force);}if($id==='profile'){return$this->getCurrentStudentProfile();}if($id==='surveys'){[,$state]=$this->credential();$account=DB::one('SELECT login FROM bars_accounts WHERE user_id=? AND login_key=?',[$this->auth->user['id'],$state['loginKey']??'']);$login=$account['login']??'';if(!preg_match('/^[a-zA-Z0-9._-]{1,100}$/D',$login)){throw new ApiError(404,'BARS_SECTION_UNAVAILABLE','Для анкетирования нужен логин из профиля БАРС.');}$url='https://bars.mpei.ru/bars_web/US_Q/QuestionnaireAnswer/ListQuestionnaireAnswer?ac='.rawurlencode('public\\'.$login);return new ProviderResult([],'БАРС МЭИ',null,['externalUrl'=>$url]);}$entry=$this->read('section:v2:'.$id,function(BarsClient$client,array&$state)use($id,$force):array{if(!isset($state['navigation'])||($force&&in_array($id,['attendance','summary'],true)&&!isset($state['navigation'][$id])&&!isset($state['navigation']['summary']))){$state['studyCache']['navigation']=['at'=>time(),'value'=>$this->loadNavigation($client,$state)];}$links=$state['navigation'];$path=$this->sectionLinks($state,$links)[$id]??null;$summary=$id==='attendance'&&$path===null;if($summary){$path=$links['summary']??null;}if($path===null){if($id==='events'){$items=array_values(array_filter(BarsSections::catalog($links),static fn(array$item):bool=>$item['available']&&in_array($item['id'],['record-book','orders','scholarships','thanks'],true)));return['blocks'=>[],'sections'=>$items];}throw new ApiError(404,'BARS_SECTION_UNAVAILABLE','В меню открытого профиля БАРС нет ссылки на эту вкладку.');}$page=$client->section($path,$state['profile']['id']);$state['navigation']=array_replace($links,$page['links']);$blocks=$summary?BarsSections::attendanceBlocks($page['blocks']):$page['blocks'];if($summary&&!$blocks){throw new ApiError(502,'BARS_ATTENDANCE_FORMAT','В сводке БАРС не удалось прочитать таблицу посещаемости.');}return['blocks'=>$blocks,'ratings'=>str_starts_with($id,'rating-')?($page['ratings']??[]):[],'semester'=>$page['semester']??null];},$force);$value=$entry['value'];$details=['blocks'=>$value['blocks']];if(isset($value['semester']))$details['semester']=$value['semester'];if(isset($value['sections'])){$details['sections']=$value['sections'];}return$this->result($entry,$value['ratings']??[],$details);}private function gradebook(bool$force=false):array{return$this->read('grades',$this->loadGradebook(...),$force);}private function loadNavigation(BarsClient$client,array&$state):array{$navigation=$client->navigation($state['profile']['id']);$state['navigation']=$navigation['links'];return$navigation;}private function loadGradebook(BarsClient$client,array&$state):array{$grades=$client->gradebook($state['profile']['id']);$state['navigation']=array_replace($state['navigation']??[],$grades['links']);unset($grades['links']);return$grades;}private function result(array$entry,array$items,array$details=[]):ProviderResult{if(!empty($entry['stale'])){$details['stale']=true;}return new ProviderResult($items,'БАРС МЭИ',gmdate('c',$entry['at']),$details);}
    public function withGroupReportClient(array $scope, callable $fetch): array
    {
        return $this->read('group-report:live', function (BarsClient $client, array $state) use ($scope, $fetch): array {
            $id = $this->auth->user['external_subject'] ?? '';
            $code = BarsGroupCode::from($state['profile']['group'] ?? '');
            if ($id === '' || ($state['profile']['id'] ?? null) !== $id || $code === '' || $code !== BarsGroupCode::from($scope['canonical_code'])) {
                throw new ApiError(403, 'BARS_GROUP_REPORT_ACCESS', 'Выбранный профиль БАРС не подтверждает эту группу.');
            }
            return $fetch($client, $id);
        }, force: true, cache: false)['value'];
    }

    public function withJournalClient(callable$fetch):array{$scope=$this->auth->journal(allowToken:true);return$this->read('journal:live',function(BarsClient$client,array$state)use($scope,$fetch):array{if(($state['profile']['id']??null)!==($this->auth->user['external_subject']??'')||trim($state['profile']['group']??'')!==$scope['code']){throw new ApiError(403,'BARS_JOURNAL_ACCESS','Открытый профиль БАРС изменился. Обновите страницу.');}return$fetch($client);},force:true,cache:false)['value'];}
    public function verifyAttendanceQr(#[\SensitiveParameter]string$raw):ProviderResult{$this->auth->browserOnly();$link=BarsQr::link($raw);[,$state]=$this->credential();$subject=$this->auth->user['external_subject']??'';if($subject===''||($state['profile']['id']??null)!==$subject){throw new ApiError(403,'BARS_PROFILE_SCOPE','Подключите собственный профиль БАРС.');}$client=new BarsClient($state['cookies'],$this->deadline);$confirmation=$client->registerAttendanceQr($link);return new ProviderResult([],'БАРС МЭИ',gmdate('c'),['confirmed'=>true,...$confirmation]);}private function read(string $key, callable $fetch, bool $force=false, bool $cache=true): array
{
    $started=time();
    [$credential,$state]=$this->credential();
    $cached=$state['studyCache'][$key]??null;
    if(!$force&&$cached&&$started-$cached['at']<120)return $cached;
    $lock='bars:'.substr(hash('sha256',$this->auth->user['id']),0,50);
    if(!(int)(DB::one('SELECT GET_LOCK(?,?) AS acquired',[$lock,1])['acquired']??0)){
        if($cached&&$cache&&!str_starts_with($key,'journal:')&&$started-$cached['at']<=86400)return [...$cached,'stale'=>true];
        throw new ApiError(503,'BARS_REFRESH_BUSY','БАРС уже обновляется. Повторите через несколько секунд.');
    }
    try {
        [$credential,$state]=$this->credential();
        $cached=$state['studyCache'][$key]??null;
        if($cached&&((!$force&&time()-$cached['at']<120)||($force&&$cached['at']>=$started)))return $cached;
        $client=new BarsClient($state['cookies'],$this->deadline);
        try {
            $value=$fetch($client,$state);
            $result=['at'=>time(),'value'=>$value];
            if($cache){
                unset($state['studyCache'][$key]);
                $state['studyCache'][$key]=$result;
            }
        }catch(ApiError $error){
            if($error->errorCode==='BARS_LOGIN_REQUIRED'){
                DB::transaction(static function()use($credential):void{
                    $id=$credential['connection'];
                    DB::one('SELECT id FROM provider_connections WHERE id=? FOR UPDATE',[$id]);
                    $deleted=DB::run('DELETE FROM provider_credentials WHERE id=? AND BINARY ciphertext=?',[$credential['id'],$credential['ciphertext']]);
                    if($deleted->rowCount())DB::run("UPDATE provider_connections SET connection_status='expired' WHERE id=?",[$id]);
                });
                throw $error;
            }
            if(!$cached&&$key==='grades'&&isset($state['marksAt'],$state['marks'])){
                $cached=['at'=>(int)$state['marksAt'],'value'=>['items'=>$state['marks']]];
            }
            if($error->status<500||!$cached||str_starts_with($key,'journal:')||time()-$cached['at']>86400)throw $error;
            $result=[...$cached,'stale'=>true];
        }
        $state['cookies']=$client->cookies();
        $encoded=json_encode($state,JSON_THROW_ON_ERROR);
        while(strlen($encoded)>2000000&&!empty($state['studyCache'])){
            array_shift($state['studyCache']);
            $encoded=json_encode($state,JSON_THROW_ON_ERROR);
        }
        $updated=DB::run('UPDATE provider_credentials SET ciphertext=?,key_version=? WHERE id=? AND BINARY ciphertext=?',
            [Crypto::encrypt($encoded),Config::get('TOKEN_KEY_ID','v1'),$credential['id'],$credential['ciphertext']]);
        if(!$updated->rowCount())throw new ApiError(409,'BARS_SESSION_CHANGED','Подключение БАРС изменилось во время обновления.');
        return $result;
    }finally{
        DB::run('SELECT RELEASE_LOCK(?)',[$lock]);
    }
}
}
