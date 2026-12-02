<?php declare(strict_types=1);
namespace StudPulse\Domain;

use StudPulse\Http\ApiError;

final class Widgets
{
    public const TYPES = ['schedule_today','schedule_tomorrow','next_class','current_class','group_rating','mail','notifications','combined'];
    public const BLOCKS = ['schedule_today','schedule_tomorrow','next_class','current_class','group_rating','mail','notifications'];
    public const FAMILIES = ['small','medium','large','extraLarge','extraLargePortrait','accessoryCircular','accessoryRectangular','accessoryInline'];

    public static function defaults(): array
    {
        return [
            'name'=>'StudPulse — Расписание','type'=>'schedule_today','family'=>'medium','theme'=>'system',
            'colors'=>['primary'=>'#536dfe','accent'=>'#7c8cff','title'=>'#f7f8ff','text'=>'#d7dbeb','muted'=>'#a6adc3','background'=>'#171a25'],
            'fontSize'=>13,'showBrand'=>true,'showLogo'=>true,
            'fields'=>['time'=>true,'room'=>true,'teacher'=>false,'classType'=>true,'date'=>true,'average'=>true,'absences'=>true,'notificationBody'=>true],
            'blocks'=>['schedule_today','next_class','group_rating'],
            'background'=>null,
        ];
    }

    public static function validate(mixed $input, ?array $previous=null): array
    {
        if (!is_array($input) || array_is_list($input)) {
            throw new ApiError(422,'WIDGET_CONFIG','Проверьте настройки виджета.');
        }
        $base=$previous??self::defaults();
        $raw=array_replace($base,$input);
        foreach(['colors','fields'] as $nested){
            if(is_array($base[$nested]??null)&&is_array($input[$nested]??null))$raw[$nested]=array_replace($base[$nested],$input[$nested]);
        }
        if (array_diff(array_keys($raw),array_keys(self::defaults()))) {
            throw new ApiError(422,'WIDGET_CONFIG','В настройках есть неподдерживаемые поля.');
        }
        if (!in_array($raw['type'],self::TYPES,true) || !in_array($raw['family'],self::FAMILIES,true)
            || !in_array($raw['theme'],['system','light','dark'],true)) {
            throw new ApiError(422,'WIDGET_CONFIG','Выберите поддерживаемый тип, размер и тему.');
        }
        $name=$raw['name']??'';
        if (!is_string($name) || trim($name)==='' || mb_strlen($name)>80 || preg_match('/[\x00-\x1F\x7F]/u',$name)) {
            throw new ApiError(422,'WIDGET_NAME','Название должно содержать от 1 до 80 символов.');
        }
        $raw['name']=trim($name);
        if (!is_int($raw['fontSize']) || $raw['fontSize']<10 || $raw['fontSize']>22) {
            throw new ApiError(422,'WIDGET_CONFIG','Размер текста должен быть от 10 до 22.');
        }
        foreach (['showBrand','showLogo'] as $key) {
            if (!is_bool($raw[$key])) throw new ApiError(422,'WIDGET_CONFIG','Проверьте отображение бренда.');
        }
        if (!is_array($raw['colors']) || array_diff(array_keys($raw['colors']),array_keys(self::defaults()['colors']))) {
            throw new ApiError(422,'WIDGET_CONFIG','Проверьте цвета виджета.');
        }
        foreach (self::defaults()['colors'] as $key=>$fallback) {
            $color=$raw['colors'][$key]??$fallback;
            if (!is_string($color) || !preg_match('/^#[0-9a-f]{6}$/iD',$color)) throw new ApiError(422,'WIDGET_COLOR','Введите цвет HEX вида #536dfe.');
            $raw['colors'][$key]=strtolower($color);
        }
        $fields=self::defaults()['fields'];
        if (!is_array($raw['fields']) || array_diff(array_keys($raw['fields']),array_keys($fields))) throw new ApiError(422,'WIDGET_FIELDS','Проверьте отображаемые сведения.');
        foreach ($fields as $key=>$fallback) {
            $value=$raw['fields'][$key]??$fallback;
            if (!is_bool($value)) throw new ApiError(422,'WIDGET_FIELDS','Проверьте отображаемые сведения.');
            $raw['fields'][$key]=$value;
        }
        if (!is_array($raw['blocks']) || !array_is_list($raw['blocks']) || count($raw['blocks'])>count(self::BLOCKS)
            || array_filter($raw['blocks'],static fn($block)=>!is_string($block)||!in_array($block,self::BLOCKS,true))) {
            throw new ApiError(422,'WIDGET_BLOCKS','Проверьте порядок блоков виджета.');
        }
        $raw['blocks']=array_values(array_unique($raw['blocks']));
        if ($raw['type']==='combined' && !$raw['blocks']) throw new ApiError(422,'WIDGET_BLOCKS','Добавьте хотя бы один блок.');
        if ($raw['type']!=='combined') $raw['blocks']=[$raw['type']];
        if ($raw['background']!==null) {
            if (!is_array($raw['background']) || array_diff(array_keys($raw['background']),['version','mime','bytes','sha256','focusX','focusY','overlay','overlayMode'])) {
                throw new ApiError(422,'WIDGET_BACKGROUND','Проверьте фоновое изображение.');
            }
            $image=$raw['background'];
            if (!is_string($image['version']??null) || !preg_match('/^[a-f0-9-]{36}$/iD',$image['version'])
                || !in_array($image['mime']??null,['image/jpeg','image/png','image/webp'],true)
                || !is_int($image['bytes']??null) || $image['bytes']<1 || $image['bytes']>2_000_000
                || !is_string($image['sha256']??null) || !preg_match('/^[a-f0-9]{64}$/D',$image['sha256'])
                || !is_numeric($image['focusX']??null) || $image['focusX']<0 || $image['focusX']>1
                || !is_numeric($image['focusY']??null) || $image['focusY']<0 || $image['focusY']>1
                || !is_numeric($image['overlay']??null) || $image['overlay']<0 || $image['overlay']>0.75
                || !in_array($image['overlayMode']??null,['dark','light'],true)) {
                throw new ApiError(422,'WIDGET_BACKGROUND','Некорректные параметры фотографии.');
            }
            $raw['background']=['version'=>$image['version'],'mime'=>$image['mime'],'bytes'=>$image['bytes'],'sha256'=>$image['sha256'],
                'focusX'=>(float)$image['focusX'],'focusY'=>(float)$image['focusY'],'overlay'=>(float)$image['overlay'],'overlayMode'=>$image['overlayMode']];
        }
        return $raw;
    }

    public static function imagePath(string $user,string $widget,?string $version=null): string
    {
        $suffix=$version!==null&&preg_match('/^[a-f0-9-]{36}$/iD',$version)?'-'.$version:'';
        return \StudPulse\Config::storage().'/widgets/'.$user.'/'.$widget.$suffix.'.img';
    }

    public static function removeImage(string $user,string $widget,?array $background=null): void
    {
        $path=self::imagePath($user,$widget,$background['version']??null);
        if (is_file($path)) @unlink($path);
    }

    public static function purgeUserFiles(string $user): bool
    {
        if (!preg_match('/^[a-f0-9-]{36}$/iD',$user)) return false;
        $directory=\StudPulse\Config::storage().'/widgets/'.$user;
        if (!is_dir($directory)) return true;
        foreach (glob($directory.'/*',GLOB_NOSORT)?:[] as $path) {
            if (is_dir($path) && !is_link($path)) return false;
            if (!@unlink($path)) return false;
        }
        return @rmdir($directory) || !is_dir($directory);
    }
}
