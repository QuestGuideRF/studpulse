<?php

declare(strict_types=1);

namespace StudPulse\Domain;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;

/**
 * Проверяет и хранит изображения профиля, используемые в интерфейсе и СтудМаркете.
 */
final class UserAvatar
{
    public const MAX_BYTES = 524288;

    public static function version(string $user): ?string
    {
        return DB::one('SELECT avatar_version FROM user_profiles WHERE user_id=?', [$user])['avatar_version'] ?? null;
    }

    public static function save(string $user, string $jpeg): string
    {
        $jpeg = self::withoutMetadata($jpeg);
        $version = DB::id();
        DB::run(
            'INSERT INTO user_profiles(user_id,avatar_jpeg,avatar_version) VALUES(?,?,?) AS incoming
                ON DUPLICATE KEY UPDATE avatar_jpeg=incoming.avatar_jpeg,avatar_version=incoming.avatar_version',
            [$user, $jpeg, $version]
        );

        return $version;
    }

    public static function erase(string $user): void
    {
        DB::run(
            'UPDATE user_profiles SET avatar_jpeg=NULL,avatar_version=NULL WHERE user_id=?',
            [$user]
        );
    }

    private static function withoutMetadata(string $jpeg): string
    {
        $size = strlen($jpeg);
        $image = $size <= self::MAX_BYTES ? @getimagesizefromstring($jpeg) : false;
        $invalid = new ApiError(422, 'AVATAR_IMAGE', 'Выберите фото JPEG, PNG или WebP, которое браузер может открыть.');
        if (
            !$image
            || $image[2] !== IMAGETYPE_JPEG
            || $image[0] > 512
            || $image[1] > 512
            || !str_starts_with($jpeg, "\xff\xd8")
            || !str_ends_with($jpeg, "\xff\xd9")
        ) {
            throw $invalid;
        }

        $clean = "\xff\xd8";
        $offset = 2;
        while ($offset < $size - 2) {
            if ($jpeg[$offset] !== "\xff") {
                throw $invalid;
            }

            while ($offset < $size && $jpeg[$offset] === "\xff") {
                $offset++;
            }
            if ($offset >= $size - 2) {
                throw $invalid;
            }

            $marker = ord($jpeg[$offset++]);
            if ($marker === 0xd9) {
                throw $invalid;
            }
            if ($offset + 2 > $size) {
                throw $invalid;
            }

            $length = unpack('n', substr($jpeg, $offset, 2))[1];
            if ($length < 2 || $offset + $length >= $size) {
                throw $invalid;
            }
            if ($marker < 0xe0 || $marker > 0xef && $marker !== 0xfe) {
                $clean .= "\xff" . chr($marker) . substr($jpeg, $offset, $length);
            }
            $offset += $length;
            if ($marker !== 0xda) {
                continue;
            }
            $start = $offset;
            while (($next = strpos($jpeg, "\xff", $offset)) !== false && $next + 1 < $size) {
                $code = ord($jpeg[$next + 1]);
                if ($code === 0xff) {
                    $offset = $next + 1;
                } elseif ($code === 0 || $code >= 0xd0 && $code <= 0xd7) {
                    $offset = $next + 2;
                } else {
                    $clean .= substr($jpeg, $start, $next - $start);
                    if ($code === 0xd9 && $next === $size - 2) {
                        return $clean . "\xff\xd9";
                    }

                    $offset = $next;
                    break;
                }
            }
            if ($next === false) {
                throw $invalid;
            }
        }
        throw $invalid;
    }
}
