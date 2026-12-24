<?php declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Database\DB;
use StudPulse\Domain\{Access,Input};
use StudPulse\Security\Auth;

final class CollectionsController
{
    private static function owner(Auth $a):string
    {
        $a->browserOnly();
        return $a->user['id'];
    }

    public static function folder(Auth $a,string $id,bool $lock=false):array
    {
        return DB::one('SELECT id,name FROM material_folders WHERE user_id=? AND id=?'.($lock?' FOR UPDATE':''),
            [self::owner($a),$id]) ?? throw new ApiError(404,'NOT_FOUND','Папка недоступна');
    }

    public function folders(Auth $a):array
    {
        $uid=self::owner($a);
        $mid=Input::id($_GET['material']??null);
        if($mid) Access::material($a,$mid);
        $rows=DB::all('SELECT f.id,f.name,i.material_id IS NOT NULL AS selected FROM material_folders f
            LEFT JOIN material_folder_items i ON i.user_id=f.user_id AND i.folder_id=f.id AND i.material_id=?
            WHERE f.user_id=? ORDER BY f.name',[$mid,$uid]);
        return ['items'=>$rows];
    }

    public function save(Auth $a,Request $r,?string $id=null):array
    {
        $uid=self::owner($a);
        $material=$id===null?Input::id($r->body['material']??null):null;
        if($material)Access::material($a,$material,lock:true);
        $name=trim(preg_replace('/\s+/u',' ',Input::text($r->body,'name',80)));
        if($name===''||preg_match('/[\p{Cc}]/u',$name)) throw new ApiError(422,'NAME','Проверьте название папки');
        try {
            if($id){
                self::folder($a,$id,true);
                DB::run('UPDATE material_folders SET name=? WHERE user_id=? AND id=?',[$name,$uid,$id]);
            }else{
                $id=DB::id();
                DB::run('INSERT INTO material_folders(id,user_id,name) VALUES(?,?,?)',[$id,$uid,$name]);
                if($material)DB::run('INSERT INTO material_folder_items(user_id,folder_id,material_id) VALUES(?,?,?)',[$uid,$id,$material]);
            }
        } catch(\PDOException $e) {
            if(($e->errorInfo[1]??0)!==1062) throw $e;
            throw new ApiError(409,'FOLDER_EXISTS','Папка с таким названием уже есть');
        }
        return compact('id','name');
    }

    public function remove(Auth $a,Request $r,string $id):array
    {
        self::folder($a,$id,true);
        DB::run('DELETE FROM material_folders WHERE user_id=? AND id=?',[$a->user['id'],$id]);
        return ['removed'=>true];
    }

    public function mark(Auth $a,Request $r,string $id):array
    {
        $uid=self::owner($a);
        $selected=$r->body['selected']??null;
        $folder=Input::id($r->body['folder']??null);
        if(!is_bool($selected)||(!$folder&&array_key_exists('folder',$r->body))) throw new ApiError(422,'MARK','Уточните действие');
        Access::material($a,$id,lock:true);
        if($folder) self::folder($a,$folder,true);
        $table=$folder?'material_folder_items':'material_favorites';
        $fields=$folder?'user_id=?,material_id=?,folder_id=?':'user_id=?,material_id=?';
        $params=$folder?[$uid,$id,$folder]:[$uid,$id];
        DB::run($selected?"INSERT INTO $table SET $fields ON DUPLICATE KEY UPDATE user_id=user_id":
            "DELETE FROM $table WHERE ".str_replace(',',' AND ',$fields),$params);
        return compact('selected','folder');
    }
}
