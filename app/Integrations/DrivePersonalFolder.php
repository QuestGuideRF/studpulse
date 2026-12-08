<?php

declare(strict_types=1);

namespace StudPulse\Integrations;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;

/**
 * Обслуживает удаление принадлежащих аккаунту служебных папок Google Drive с проверкой владельца.
 */
final class DrivePersonalFolder
{
    public static function trash(string $user, string $account, string $id, callable $request): string
    {
        if (
            DB::one(
                "SELECT 1 FROM drive_sync_roots r
            WHERE (r.folder_id=? OR EXISTS (
                SELECT 1 FROM google_drive_folders f WHERE f.user_id=? AND f.account_key=? AND f.drive_id=r.folder_id
            )) LIMIT 1",
                [$id, $user, $account]
            )
        ) {
            return 'shared';
        }

        $url = DriveHttp::API . 'files/' . rawurlencode($id) . '?fields=id,mimeType,ownedByMe,appProperties,trashed';
        $reply = $request('GET', $url);
        if (in_array($reply['status'], [404, 410], true)) {
            return 'unavailable';
        }
        if ($reply['status'] !== 200 || !is_array($reply['json'])) {
            throw new ApiError(
                502,
                'DRIVE_FOLDER_CHECK',
                'Google не подтвердил данные папки StudPulse. Повторите отключение.'
            );
        }

        $folder = $reply['json'];
        if (
            ($folder['id'] ?? null) !== $id
            || ($folder['mimeType'] ?? null) !== 'application/vnd.google-apps.folder'
            || ($folder['ownedByMe'] ?? false) !== true
            || ($folder['appProperties']['studpulse'] ?? null) !== hash('sha256', 'folder:' . $user . ':root')
        ) {
            return 'unverified';
        }
        if (empty($folder['trashed'])) {
            $reply = $request('PATCH', $url, ['Content-Type: application/json'], '{"trashed":true}');
            if (
                $reply['status'] !== 200
                || ($reply['json']['id'] ?? null) !== $id
                || ($reply['json']['trashed'] ?? false) !== true
            ) {
                throw new ApiError(
                    502,
                    'DRIVE_FOLDER_TRASH_UNCONFIRMED',
                    'Google не подтвердил перенос папки StudPulse в корзину. Повторите отключение.'
                );
            }
        }
        DB::run(
            "UPDATE google_drive_copies c JOIN google_drive_folders f
            ON f.user_id=c.recipient_user_id AND f.account_key=c.account_key AND f.drive_id=c.folder_drive_id
            SET c.status='pending',c.web_view_link=NULL,c.upload_session_encrypted=NULL,c.upload_offset=0
            WHERE c.recipient_user_id=? AND c.account_key=? AND c.status<>'deleted'",
            [$user, $account]
        );
        DB::run('DELETE FROM google_drive_folders WHERE user_id=? AND account_key=?', [$user, $account]);

        return 'trashed';
    }
}
