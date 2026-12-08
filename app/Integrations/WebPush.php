<?php

declare(strict_types=1);

namespace StudPulse\Integrations;

use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;

/**
 * Ведёт подписки Web Push, формирует доставки уведомлений и обрабатывает ответы push-сервисов.
 */
final class WebPush
{
    private static ?array $keys = null;

    public static function publicKey(): string
    {
        return self::keys()[1];
    }

    public static function endpoint(mixed $value): string
    {
        if (!is_string($value) || strlen($value) > 2048 || preg_match('/[\x00-\x20\x7f\\\\]/', $value)) {
            throw new ApiError(422, 'PUSH_ENDPOINT', 'Недопустимая подписка браузера.');
        }

        $url = parse_url($value);
        $host = strtolower($url['host'] ?? '');
        $path = $url['path'] ?? '';
        $valid = match (true) {
            $host === 'fcm.googleapis.com' => preg_match('~^/(?:fcm/send|wp)/[^/]+~D', $path),
            $host === 'updates.push.services.mozilla.com' => str_starts_with($path, '/wpush/'),
            preg_match('/^[a-z0-9-]+\.push\.apple\.com$/D', $host) === 1 => strlen($path) > 1,
            preg_match('/^[a-z0-9-]+\.(?:notify|wns)\.windows\.com$/D', $host) === 1 => strlen($path) > 1,
            default => false,
        };
        if (
            !$valid
            || ($url['scheme'] ?? '') !== 'https'
            || ($url['port'] ?? 443) !== 443
            || isset($url['user'])
            || isset($url['pass'])
            || isset($url['fragment'])
        ) {
            throw new ApiError(422, 'PUSH_ENDPOINT', 'Сервис уведомлений браузера не поддерживается.');
        }

        return $value;
    }

    public static function subscriptionKeys(mixed $value): array
    {
        if ($value === null) {
            return [];
        }
        if (!is_array($value)) {
            throw self::invalidKeys();
        }

        foreach (['p256dh' => 65, 'auth' => 16] as $name => $length) {
            $key = $value[$name] ?? null;
            if (
                !is_string($key)
                || !preg_match('/^[A-Za-z0-9_-]{22,87}={0,2}$/D', $key)
                || strlen(base64_decode(strtr($key, '-_', '+/'), true) ?: '') !== $length
            ) {
                throw self::invalidKeys();
            }
        }

        return ['p256dh' => $value['p256dh'], 'auth' => $value['auth']];
    }

    private static function invalidKeys(): ApiError
    {
        return new ApiError(
            422,
            'PUSH_SUBSCRIPTION_KEYS',
            'В подписке нет корректных ключей Web Push. Включите уведомления заново.'
        );
    }

    private static function encryptedSignal(array $keys, array $notice): string
    {
        $client = base64_decode(strtr($keys['p256dh'], '-_', '+/'), true);
        $auth = base64_decode(strtr($keys['auth'], '-_', '+/'), true);
        if ($client[0] !== "\x04") {
            throw self::invalidKeys();
        }

        $spki = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $client;
        $peer = openssl_pkey_get_public("-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . "-----END PUBLIC KEY-----\n");
        if (!$peer) {
            throw self::invalidKeys();
        }

        $private = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        $ec = $private ? openssl_pkey_get_details($private)['ec'] ?? [] : [];
        $shared = $private ? openssl_pkey_derive($peer, $private, 32) : false;
        if ($shared === false || !isset($ec['x'], $ec['y'])) {
            throw new ApiError(503, 'PUSH_ENCRYPTION', 'PHP OpenSSL не смог зашифровать сигнал Web Push.');
        }

        $public = "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
        $salt = random_bytes(16);
        $ikm = hash_hkdf('sha256', $shared, 32, "WebPush: info\0" . $client . $public, $auth);
        $key = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
        $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
        $tag = '';
        $payload = json_encode(
            (object) $notice,
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE
        );
        $ciphertext = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $key, OPENSSL_RAW_DATA, $nonce, $tag);
        if ($ciphertext === false) {
            throw new ApiError(503, 'PUSH_ENCRYPTION', 'Не удалось зашифровать сигнал Web Push.');
        }

        return $salt . pack('NC', 4096, strlen($public)) . $public . $ciphertext . $tag;
    }

    public static function send(string $endpoint, array $keys = [], array $notice = []): int
    {
        $endpoint = self::endpoint($endpoint);
        $host = strtolower(parse_url($endpoint, PHP_URL_HOST));
        $origin = 'https://' . $host;
        $apple = str_ends_with($host, '.push.apple.com');
        if (!extension_loaded('curl') || !extension_loaded('openssl')) {
            throw new ApiError(
                503,
                'PUSH_PHP_EXTENSION',
                'Для отправки Web Push нужны расширения PHP curl и openssl.'
            );
        }

        $body = $keys ? self::encryptedSignal($keys, $notice) : '';
        if ($apple && $body === '') {
            throw new ApiError(
                409,
                'PUSH_SUBSCRIPTION_KEYS',
                'У старой подписки Apple нет ключей шифрования. Откройте StudPulse с экрана «Домой» и обновите подписку.'
            );
        }

        $headers = [
            'TTL: 1800',
            'Authorization: ' . self::authorization($origin),
            'Content-Length: ' . strlen($body),
        ];
        $type = $notice['type'] ?? '';
        if ($type === 'mpei_mail') {
            $headers[] = 'Urgency: high';
        }
        if (!$apple && !isset($notice['id']) && $type !== 'push_test') {
            $headers[] = $type === 'mpei_mail' ? 'Topic: studpulse-mail' : 'Topic: studpulse';
        }
        $headers = [
            ...$headers,
            ...$body === '' ? ['Content-Type:'] : ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm'],
        ];
        $ch = curl_init($endpoint);
        if ($ch === false) {
            throw new ApiError(503, 'PUSH_NETWORK', 'Не удалось открыть соединение с сервисом Web Push.');
        }

        $response = '';
        $apnsId = null;
        curl_setopt_array(
            $ch,
            [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $body,
                CURLOPT_HTTPHEADER => $headers,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_CONNECTTIMEOUT => 4,
                CURLOPT_TIMEOUT => 8,
                CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$apnsId): int {
                    if (preg_match('/^apns-id:\s*([a-f0-9-]{36})\s*$/iD', $line, $match)) {
                        $apnsId = $match[1];
                    }
                    return strlen($line);
                },
                CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$response): int {
                    $response .= substr($chunk, 0, max(0, 2048 - strlen($response)));

                    return strlen($chunk);
                },
            ]
        );
        $sent = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $curlCode = $sent === false ? curl_errno($ch) : 0;
        curl_close($ch);
        if ($sent === false) {
            $message = match ($curlCode) {
                6 => 'Сервер не смог найти адрес сервиса Web Push.',
                28 => 'Сервис Web Push не ответил вовремя.',
                35, 60, 77 => 'Не удалось проверить защищённое соединение с сервисом Web Push. Проверьте сертификаты PHP.',
                default => 'Сервер не смог связаться с сервисом Web Push.',
            };
            throw new ApiError(502, 'PUSH_NETWORK', "$message Код cURL: $curlCode.", ['curlCode' => $curlCode]);
        }
        if (!in_array($status, [404, 410], true) && ($status < 200 || $status >= 300)) {
            $reason = json_decode($response, true)['reason'] ?? null;
            $reason = $apple && in_array(
                $reason,
                [
                    'BadTtl',
                    'BadUrgency',
                    'BadWebPushRequest',
                    'BadWebPushTopic',
                    'VapidPkHashMismatch',
                    'BadAuthorizationHeader',
                    'BadJwtToken',
                    'BadVapidPublicKey',
                    'BadPath',
                    'PayloadTooLarge',
                    'TooManyRequests',
                    'IdleTimeout',
                    'InternalServerError',
                    'ServiceUnavailable',
                    'Shutdown',
                ],
                true
            ) ? $reason : null;
            [$code, $message] = match (true) {
                $reason === 'VapidPkHashMismatch' => [
                    'PUSH_VAPID_MISMATCH',
                    'Подписка создана с другим ключом Web Push. Выключите уведомления на этом устройстве и включите снова.',
                ],
                $reason === 'BadWebPushRequest' => [
                    'PUSH_FORMAT',
                    'Apple отклонила формат уведомления. Обновите подписку на iPhone и повторите проверку.',
                ],
                in_array($reason, ['BadAuthorizationHeader', 'BadJwtToken', 'BadVapidPublicKey'], true) => ['PUSH_AUTH', 'Apple отклонила параметры авторизации VAPID.'],
                $status === 401 || $status === 403 => [
                    'PUSH_AUTH',
                    'Сервис Web Push отклонил авторизацию. Обновите подписку и, если ошибка повторится, проверьте ключи VAPID на сервере.',
                ],
                $status === 429 => ['PUSH_QUOTA', 'Сервис Web Push ограничил частоту отправки. Попробуйте позже.'],
                $status >= 500 => ['PUSH_PROVIDER', 'Сервис Web Push временно недоступен.'],
                default => [
                    'PUSH_REJECTED',
                    $apple ? 'Apple отклонила запрос Web Push.' : 'Сервис Web Push отклонил запрос.',
                ],
            };
            $detail = ['upstreamStatus' => $status];
            if ($reason) {
                $detail['providerReason'] = $reason;
            }
            if ($apple && $apnsId) {
                $detail['providerRequestId'] = $apnsId;
            }
            $diagnostic = ($reason ? " Причина: $reason." : '') . ($apple && $apnsId ? " APNs ID: $apnsId." : '');
            throw new ApiError(502, $code, "$message HTTP $status.$diagnostic", $detail);
        }
        return $status;
    }

    public static function deliver(array $device, ?array $entry = null, bool $mail = false): bool
    {
        $keys = [$device['id'], $device['endpoint_ciphertext']];
        if (!extension_loaded('sodium')) {
            throw new ApiError(
                503,
                'PUSH_PHP_EXTENSION',
                'В PHP отсутствует расширение sodium для чтения подписки Web Push.'
            );
        }

        try {
            $cipher = $device['endpoint_ciphertext'];
            if (!str_contains($cipher, '.')) {
                throw new \RuntimeException('Invalid subscription envelope');
            }

            $endpoint = Crypto::decrypt($cipher);
            $storedKeys = json_decode(Crypto::decrypt($device['keys_encrypted']), true, 8, JSON_THROW_ON_ERROR);
        } catch (\RuntimeException | \SodiumException | \JsonException) {
            throw new ApiError(
                503,
                'PUSH_SUBSCRIPTION_UNREADABLE',
                'Сервер не смог прочитать подписку Web Push. Проверьте настройки шифрования сайта и планировщика.'
            );
        }

        $notice = $entry ? self::payload($entry) : self::testNotice();
        if (
            in_array(
                self::send($endpoint, $storedKeys ? self::subscriptionKeys($storedKeys) : [], $notice),
                [404, 410],
                true
            )
        ) {
            DB::run('DELETE FROM push_subscriptions WHERE id=? AND endpoint_ciphertext=?', $keys);

            return false;
        }
        if ($entry !== null) {
            DB::transaction(
                static function () use ($entry, $device, $keys, $mail): void {
                    $through = $entry['created_at'];
                    $column = $mail ? 'last_mail_success_at' : 'last_success_at';
                    if (!empty($entry['record_delivery'])) {
                        DB::run(
                            'INSERT IGNORE INTO push_deliveries(subscription_id,notification_id) SELECT id,? FROM push_subscriptions
                    WHERE id=? AND endpoint_ciphertext=? AND session_id=? AND enabled=1',
                            [$entry['id'], ...$keys, $device['session_id']]
                        );
                    }
                    if (
                        empty($entry['inline'])
                        && (empty($entry['record_delivery']) || (int) $entry['same_time'] === 1)
                    ) {
                        DB::run(
                            "UPDATE push_subscriptions SET $column=GREATEST(COALESCE($column,?),?)
                    WHERE id=? AND endpoint_ciphertext=? AND session_id=? AND enabled=1",
                            [$through, $through, ...$keys, $device['session_id']]
                        );
                    }
                }
            );
        }
        return true;
    }

    private static function payload(array $entry): array
    {
        $type = $entry['type'];
        $clean = static fn(string $value, int $max): string => mb_substr(trim(preg_replace('/[\x00-\x1f\x7f]/u', ' ', $value) ?? ''), 0, $max);
        if ($type === 'mpei_mail') {
            $subject = $clean($entry['title'], 110) ?: 'Без темы';
            $address = preg_replace('/\s*<[^<>]+>\s*$/u', '', $entry['body']);
            $sender = $clean($address ?: $entry['body'], 100) ?: 'Отправитель не указан';
            $mailCount = null;
            if (preg_match('/^mpei-mail:([a-f0-9]{64}):/D', $entry['dedupe_key'], $match)) {
                $mailCount = MpeiMailCache::unread([$entry['recipient_user_id'], $match[1], 'inbox']);
                if ($mailCount === null && !empty($entry['pending_count'])) {
                    $mailCount = (int) $entry['pending_count'];
                }
            }
            $details = (bool) $entry['details_allowed'] ? ['title' => $sender, 'body' => $subject] : [];

            return ['type' => $type, 'id' => $entry['id'], 'mailCount' => $mailCount] + $details;
        }
        $bars = str_starts_with($type, 'bars_');
        $route = $bars && in_array(
            $entry['related_type'] ?? '',
            [
                'thanks',
                'orders',
                'events',
                'rating-discipline',
                'attestations',
                'scholarships',
                'profile',
            ],
            true
        ) ? ['section' => $entry['related_type']] : [];
        if (preg_match('/^[a-f0-9-]{36}$/iD', (string) ($entry['related_id'] ?? ''))) {
            $route['target'] = $entry['related_id'];
        }
        if ($type === 'market') {
            $route['section'] = $entry['related_type'] === 'marketOrder' ? 'marketOrder' : 'marketListing';
            if (!(bool) $entry['details_allowed']) {
                return ['type' => $type, 'id' => $entry['id'], 'title' => 'СтудМаркет'] + $route;
            }
        }
        if ($bars && !(bool) $entry['details_allowed']) {
            return ['type' => $type, 'id' => $entry['id']] + $route;
        }

        return [
            'type' => $type,
            'id' => $entry['id'],
            'title' => $clean($entry['title'], 90),
            'body' => $clean($entry['body'], 160),
        ] + $route;
    }

    public static function testNotice(): array
    {
        return [
            'type' => 'push_test',
            'title' => 'Проверка уведомлений',
            'body' => 'Сообщу о новых оценках и пропусках',
        ];
    }

    /**
     * Обрабатывает ожидающие отправки после записи уведомлений. Итог доставки учитывает доступность
     * подписки и необходимость повторной попытки.
     */
    public static function deliverPending(?string $publication = null): array
    {
        $scheduled = $publication === null;
        $standard = "((n.read_at IS NULL OR (LEFT(n.type,5)='bars_')) AND (n.type='market' OR p.last_success_at IS NULL OR n.created_at>p.last_success_at))";
        $mail = "n.type='mpei_mail'";
        $idle = (int) Config::get('SESSION_IDLE_DAYS', '7');
        $pending = "((NOT ($mail) AND $standard) OR ($mail AND (p.last_mail_success_at IS NULL OR n.created_at>p.last_mail_success_at)))";
        $publicationFilter = $scheduled ? '' : ' AND n.dedupe_key=?';
        $excludeDelivered = " AND NOT EXISTS (SELECT 1 FROM push_deliveries d WHERE d.subscription_id=p.id AND d.notification_id=n.id)";
        $eligible = "FROM push_subscriptions p JOIN user_sessions s ON s.id=p.session_id AND s.user_id=p.user_id
            JOIN users u ON u.id=p.user_id AND u.status='active'
            LEFT JOIN user_preferences pref ON pref.user_id=u.id
            JOIN notifications n ON n.recipient_user_id=p.user_id AND n.created_at>=p.subscribed_at
            WHERE p.enabled=1 AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(6)
            AND s.last_seen_at>DATE_SUB(UTC_TIMESTAMP(6),INTERVAL $idle DAY)
            AND n.type<>'push_test'
            AND (n.type<>'market' OR n.dedupe_key NOT LIKE 'market-new:%' OR pref.preferences->>'$.notifications.marketNewTasks'='true')
            AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(pref.preferences,CASE n.type
                WHEN 'bars_grade' THEN '$.notifications.newGrades'
                WHEN 'bars_retake' THEN '$.notifications.retakes'
                WHEN 'bars_grade_change' THEN '$.notifications.gradeChanges'
                WHEN 'bars_absence' THEN '$.notifications.absences'
                WHEN 'bars_assessment' THEN '$.notifications.assessments'
                WHEN 'bars_thanks' THEN '$.notifications.barsThanks'
                WHEN 'bars_order' THEN '$.notifications.barsOrders'
                WHEN 'bars_discipline' THEN '$.notifications.barsDiscipline'
                WHEN 'bars_event' THEN '$.notifications.barsEvents'
                WHEN 'bars_status' THEN '$.notifications.barsStatus'
                WHEN 'bars_other' THEN '$.notifications.barsOther'
                WHEN 'mpei_mail' THEN '$.notifications.mail'
                WHEN 'material' THEN '$.notifications.materials'
                WHEN 'homework' THEN '$.notifications.homework'
                WHEN 'announcement' THEN '$.notifications.announcements'
                WHEN 'reminder' THEN '$.notifications.reminders'
                WHEN 'schedule_change' THEN '$.notifications.scheduleChanges'
                ELSE '$.notifications.always'
            END)),IF(LEFT(n.type,5)='bars_',pref.preferences->>'$.notifications.academicUpdates',NULL),'true')='true' AND $pending AND n.created_at>=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 DAY)
            AND (n.expires_at IS NULL OR n.expires_at>UTC_TIMESTAMP(6))
            AND (n.type<>'journal' OR EXISTS(SELECT 1 FROM headman_class_drafts d JOIN group_memberships gm
                ON gm.group_id=d.group_id AND gm.term_id=d.term_id AND gm.user_id=u.id
                WHERE d.id=n.related_id AND gm.role IN ('headman','deputy') AND gm.valid_from<=UTC_TIMESTAMP(6) AND gm.valid_to>UTC_TIMESTAMP(6)))$excludeDelivered$publicationFilter";
        $hasMail = $scheduled ? "MAX($mail)" : '0';
        $params = $scheduled ? [] : [$publication];
        $devices = DB::all(
            "SELECT p.id,$hasMail AS has_mail $eligible GROUP BY p.id
            ORDER BY has_mail DESC,SHA2(CONCAT(p.id,FLOOR(UNIX_TIMESTAMP()/60)),256) LIMIT 100",
            $params
        );
        $deadline = microtime(true) + ($scheduled ? 20 : 7);
        $result = [
            'sent' => 0,
            'mailSent' => 0,
            'failed' => 0,
            'expired' => 0,
            'candidates' => count($devices),
            'mailCandidates' => array_sum(array_column($devices, 'has_mail')),
            'errors' => [],
        ];
        foreach ($devices as ['id' => $id, 'has_mail' => $hasMail]) {
            if (microtime(true) >= $deadline) {
                break;
            }
            $lock = 'studpulse:push:' . $id;
            if (!(int) DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lock])['acquired']) {
                continue;
            }

            try {
                foreach ($hasMail ? [true, false] : [false] as $isMail) {
                    if (microtime(true) >= $deadline) {
                        break;
                    }
                    $typeFilter = $isMail ? " AND $mail" : " AND NOT ($mail)";
                    $device = DB::one(
                        "SELECT p.id,p.session_id,p.endpoint_ciphertext,p.keys_encrypted,
                        COALESCE(pref.preferences->>'$.notifications.pushDetails','true')='true' AS details_allowed,
                        n.id AS notice_id,n.type,n.title,n.body,n.related_type,n.related_id,n.dedupe_key,n.created_at,n.recipient_user_id,
                        SUM(n.read_at IS NULL) OVER () AS pending_count, COUNT(*) OVER (PARTITION BY n.created_at) AS same_time
                        $eligible$typeFilter AND p.id=? ORDER BY n.created_at,n.id LIMIT 1",
                        [...$params, $id]
                    );
                    if (!$device) {
                        continue;
                    }
                    $entry = array_replace(
                        $device,
                        [
                            'id' => $device['notice_id'],
                            'inline' => !$scheduled,
                            'record_delivery' => true,
                        ]
                    );

                    try {
                        if (!self::deliver($device, $entry, $isMail)) {
                            $result['expired']++;
                            break;
                        }
                        $result['sent']++;
                        if ($isMail) {
                            $result['mailSent']++;
                        }
                    } catch (ApiError $error) {
                        $result['failed']++;
                        $details = $error->details;
                        $key = implode(
                            '/',
                            array_filter(
                                [
                                    $error->errorCode,
                                    $details['upstreamStatus'] ?? $details['curlCode'] ?? null,
                                    $details['providerReason'] ?? null,
                                ],
                                static fn($value): bool => $value !== null
                            )
                        );
                        $result['errors'][$key] = ($result['errors'][$key] ?? 0) + 1;
                    }
                }
            } finally {
                DB::run('SELECT RELEASE_LOCK(?)', [$lock]);
            }
        }

        return $result;
    }

    public static function authorization(string $origin): string
    {
        [$key, $public] = self::keys();
        $claim = self::encode('{"typ":"JWT","alg":"ES256"}') . '.'
            . self::encode(
                json_encode(
                    [
                        'aud' => $origin,
                        'exp' => time() + 3600,
                        'sub' => rtrim(Config::get('APP_BASE_URL'), '/'),
                    ],
                    JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES
                )
            );
        if (!openssl_sign($claim, $der, $key, OPENSSL_ALGO_SHA256)) {
            throw new ApiError(503, 'PUSH_KEYS', 'Не удалось подписать запрос ключом Web Push.');
        }

        $signature = self::ecdsaSignature($der);

        return 'vapid t=' . $claim . '.' . self::encode($signature) . ', k=' . $public;
    }

    private static function keys(): array
    {
        if (!extension_loaded('openssl')) {
            throw new ApiError(503, 'PUSH_PHP_EXTENSION', 'В PHP отсутствует расширение OpenSSL для Web Push.');
        }
        if (self::$keys !== null) {
            return self::$keys;
        }

        $public = Config::get('WEB_PUSH_VAPID_PUBLIC_KEY');
        $private = Config::get('WEB_PUSH_VAPID_PRIVATE_KEY');
        if ($public !== '' || $private !== '') {
            $raw = base64_decode(strtr($private, '-_', '+/'), true);
            if ($raw === false || strlen($raw) !== 32 || $public === '') {
                throw new ApiError(503, 'PUSH_KEYS', 'Пара ключей Web Push настроена некорректно.');
            }

            $sec1 = hex2bin('30310201010420') . $raw . hex2bin('a00a06082a8648ce3d030107');
            $key = openssl_pkey_get_private("-----BEGIN EC PRIVATE KEY-----\n" . chunk_split(base64_encode($sec1), 64, "\n") . "-----END EC PRIVATE KEY-----\n");
        } else {
            if (!extension_loaded('sodium')) {
                throw new ApiError(
                    503,
                    'PUSH_PHP_EXTENSION',
                    'В PHP отсутствует расширение sodium для чтения ключа Web Push.'
                );
            }

            $key = self::installationKey();
        }
        $details = $key ? openssl_pkey_get_details($key) : false;
        $ec = $details['ec'] ?? [];
        if (($ec['curve_name'] ?? '') !== 'prime256v1' || !isset($ec['x'], $ec['y'])) {
            throw new ApiError(503, 'PUSH_KEYS', 'Не удалось загрузить ключ Web Push.');
        }

        $derived = self::encode("\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT));
        if ($public !== '' && !hash_equals(rtrim($public, '='), $derived)) {
            throw new ApiError(503, 'PUSH_KEYS', 'Ключи Web Push не совпадают.');
        }

        return self::$keys = [$key, $derived];
    }

    private static function installationKey(): \OpenSSLAsymmetricKey
    {
        $dir = Config::storage() . '/push';
        if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new ApiError(503, 'PUSH_STORAGE', 'Хранилище Web Push недоступно.');
        }

        $path = $dir . '/vapid.key';
        $file = @fopen($path, 'c+b');
        if (!$file) {
            throw new ApiError(503, 'PUSH_STORAGE', 'Хранилище Web Push недоступно.');
        }

        try {
            if (!flock($file, LOCK_EX)) {
                throw new ApiError(503, 'PUSH_STORAGE', 'Ключ Web Push занят. Повторите попытку.');
            }

            $saved = stream_get_contents($file);
            if ($saved === false) {
                throw new ApiError(503, 'PUSH_STORAGE', 'Не удалось прочитать хранилище ключа Web Push.');
            }
            if ($saved === '') {
                $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
                if (!$key || !openssl_pkey_export($key, $pem)) {
                    throw new ApiError(503, 'PUSH_KEYS', 'PHP OpenSSL не смог создать ключ Web Push.');
                }

                $encoded = Crypto::encrypt($pem);
                chmod($path, 0600);
                if (fwrite($file, $encoded) !== strlen($encoded) || !fflush($file)) {
                    ftruncate($file, 0);
                    throw new ApiError(503, 'PUSH_STORAGE', 'Не удалось сохранить ключ Web Push.');
                }
                return $key;
            }

            try {
                if (!str_contains($saved, '.')) {
                    throw new \RuntimeException('Invalid VAPID key envelope');
                }

                $key = openssl_pkey_get_private(Crypto::decrypt($saved));
            } catch (\RuntimeException | \SodiumException) {
                throw new ApiError(
                    503,
                    'PUSH_KEYS',
                    'Не удалось прочитать ключ Web Push. Проверьте конфигурацию шифрования сайта и планировщика.'
                );
            }

            if (!$key) {
                throw new ApiError(503, 'PUSH_KEYS', 'PHP OpenSSL не смог загрузить ключ Web Push.');
            }

            return $key;
        } finally {
            fclose($file);
        }
    }

    private static function ecdsaSignature(string $der): string
    {
        if (strlen($der) < 8 || $der[0] !== "\x30" || ord($der[1]) !== strlen($der) - 2) {
            throw new ApiError(503, 'PUSH_KEYS', 'PHP OpenSSL вернул некорректную подпись Web Push.');
        }

        $offset = 2;
        $result = '';
        for ($i = 0; $i < 2; ++$i) {
            if (($der[$offset] ?? '') !== "\x02" || !isset($der[$offset + 1])) {
                throw new ApiError(503, 'PUSH_KEYS', 'PHP OpenSSL вернул некорректную подпись Web Push.');
            }

            $length = ord($der[$offset + 1]);
            $integer = ltrim(substr($der, $offset + 2, $length), "\0");
            if ($length < 1 || $length > 33 || strlen($integer) > 32 || $offset + 2 + $length > strlen($der)) {
                throw new ApiError(503, 'PUSH_KEYS', 'PHP OpenSSL вернул некорректную подпись Web Push.');
            }

            $result .= str_pad($integer, 32, "\0", STR_PAD_LEFT);
            $offset += 2 + $length;
        }

        return $result;
    }

    private static function encode(string $value): string
    {
        return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    }
}
