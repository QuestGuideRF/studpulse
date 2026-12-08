<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Auth;

/**
 * Собирает и проверяет резервные данные аккаунта перед экспортом или восстановлением.
 */
final class Backup
{
    public static function manifest(Auth $auth): array
    {
        $user = $auth->user['id'];
        $settings = DB::one('SELECT preferences FROM user_preferences WHERE user_id=?', [$user]);

        return [
            'format' => 'studpulse-personal',
            'version' => 2,
            'createdAt' => gmdate('c'),
            'ownerId' => $user,
            'settings' => array_replace(
                Preferences::defaults(),
                json_decode($settings['preferences'] ?? '{}', true, 32, JSON_THROW_ON_ERROR)
            ),
        ];
    }

    public static function preview(Auth $auth, array $manifest): array
    {
        if (
            ($manifest['format'] ?? '') !== 'studpulse-personal'
            || ($manifest['version'] ?? 0) !== 2
            || ($manifest['ownerId'] ?? '') !== $auth->user['id']
            || !is_array($manifest['settings'] ?? null)
        ) {
            throw new ApiError(
                422,
                'BACKUP_INVALID',
                'Подходит только резервная копия настроек текущего аккаунта StudPulse.'
            );
        }

        return [
            'settings' => Preferences::validate($manifest['settings']),
            'policy' => 'Восстанавливает настройки оформления и уведомлений. Блокноты восстанавливаются отдельно из Draw.',
        ];
    }

    public static function restore(Auth $auth, array $manifest): array
    {
        $plan = self::preview($auth, $manifest);
        $keys = [
            'theme',
            'accent',
            'neon',
            'lessonColors',
            'notifications',
        ];
        $settings = array_intersect_key($plan['settings'], array_flip($keys));
        DB::run(
            'INSERT INTO user_preferences(user_id,preferences) VALUES(?,?) AS incoming
                 ON DUPLICATE KEY UPDATE preferences=JSON_MERGE_PATCH(user_preferences.preferences,incoming.preferences),revision=revision+1',
            [$auth->user['id'], json_encode($settings, JSON_THROW_ON_ERROR)]
        );

        return ['restored' => true, 'message' => 'Настройки восстановлены.'];
    }
}
