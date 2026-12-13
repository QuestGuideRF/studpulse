<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Database\DB;
use StudPulse\Integrations\MpeiMailConnections;
use StudPulse\Security\Auth;
use StudPulse\Security\Crypto;
/**
 * Связывает ключ операции с владельцем, содержимым запроса и подтверждённым ответом.
 */
final class Idempotency
{
    /**
     * Связывает ключ с телом запроса, контрольными суммами вложений и контекстом прав. При повторе отдаёт
     * сохранённый результат, а несовпадение запроса считается конфликтом.
     * Обычная операция и запись результата выполняются в одной транзакции. Для внешних эффектов и операций
     * СтудМаркета используется именованная блокировка, чтобы конкурентный повтор получил явный статус
     * выполнения.
     * Ответы с одноразовыми секретами очищаются перед сохранением. Ответы черновиков почты дополнительно
     * связаны с сессией и шифруются.
     */
    public static function execute(Auth $a, Request $r, callable $handler, ?array $journal = null, bool $external = false): mixed
    {
        $key = $r->header('Idempotency-Key');
        if (!preg_match('/^[A-Za-z0-9_-]{16,100}$/', $key)) {
            throw new ApiError(400, 'IDEMPOTENCY_REQUIRED', 'Укажите Idempotency-Key (16–100 символов)');
        }
        $fileFingerprints = [];
        foreach (Request::uploadedFiles() as $upload) {
            $temporaryPath = $upload['tmp_name'] ?? null;
            $checksum = is_string($temporaryPath) && is_uploaded_file($temporaryPath) ? Request::uploadHash($temporaryPath) : null;
            if (isset($_FILES['file'])) {
                $fileFingerprints['file'] = $checksum;
            } else {
                $fileFingerprints[] = [$upload['name'] ?? null, $checksum, $upload['error'] ?? null];
            }
        }
        $market = str_starts_with($r->path, '/api/v1/market/');
        $membership = $market ? null : $journal ?? $a->membership;
        $permissionContext = [
            $membership['id'] ?? null,
            $membership['group_id'] ?? null,
            $membership['term_id'] ?? null,
            $membership['role'] ?? null,
            $membership['valid_to'] ?? null,
            $a->apiToken['id'] ?? 'browser',
        ];
        $payload = $r->method . $r->path . json_encode($r->body, JSON_THROW_ON_ERROR) . json_encode($fileFingerprints, JSON_THROW_ON_ERROR)
            . json_encode($permissionContext, JSON_THROW_ON_ERROR);
        $privateBrowserRequest = str_starts_with($r->path, '/api/v1/mail/') || $r->path === '/api/v1/attendance/qr' || $r->path === '/api/v1/push/config'
            || $r->path === '/api/v1/market/settings' || ($market && str_ends_with($r->path, '/contacts'));
        if ($privateBrowserRequest) {
            $a->browserOnly();
        }
        $requestHash = $privateBrowserRequest ? Crypto::hash($a->session['id'] . ':' . $payload) : hash('sha256', $payload);
        $keyHash = hash('sha256', $key);
        $executeOnce = function () use ($a, $r, $handler, $keyHash, $requestHash) {
            $created = DB::run(
                'INSERT IGNORE INTO idempotency_keys(user_id,key_hash,request_hash,expires_at) VALUES(?,?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 DAY))',
                [$a->user['id'], $keyHash, $requestHash]
            )->rowCount();
            $receipt = $created ? null : DB::one(
                'SELECT request_hash,response_json FROM idempotency_keys WHERE user_id=? AND key_hash=? FOR UPDATE',
                [$a->user['id'], $keyHash]
            );
            if (!$created && (!$receipt || !hash_equals($receipt['request_hash'], $requestHash))) {
                throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Этот ключ уже использован для другого запроса');
            }
            if (isset($receipt['response_json'])) {
                $cachedResponse = json_decode($receipt['response_json'], true, 32, JSON_THROW_ON_ERROR);
                if (str_starts_with($r->path, '/api/v1/mail/drafts/') && isset($cachedResponse['sealed'])) {
                    $reply = json_decode(Crypto::decrypt($cachedResponse['sealed']), true, 32, JSON_THROW_ON_ERROR);
                    if (($reply['hash'] ?? '') !== $keyHash) {
                        throw new \RuntimeException('Invalid draft operation binding');
                    }
                    if (!MpeiMailConnections::find($a->session['id'])) {
                        throw new ApiError(403, 'MPEI_MAIL_CONNECT', 'Подключение к почте уже завершено.');
                    }
                    return $reply['result'];
                }
                return $cachedResponse;
            }
            if ($r->path === '/api/v1/mail/send') {
                DB::run(
                    'UPDATE idempotency_keys SET response_json=? WHERE user_id=? AND key_hash=?',
                    [
                        json_encode(['sent' => false, 'deliveryUnknown' => true], JSON_THROW_ON_ERROR),
                        $a->user['id'],
                        $keyHash,
                    ]
                );
            }
            $result = $handler();
            $cachedResponse = $result;
            if (
                in_array($r->path, ['/api/v1/widgets', '/api/v1/widgets/access'], true)
                && is_array($cachedResponse)
            ) {
                unset($cachedResponse['accessKey'], $cachedResponse['token']);
            }
            if ($r->path === '/api/v1/tokens' && is_array($cachedResponse)) {
                unset($cachedResponse['token']);
                $cachedResponse['message'] = 'Токен уже был показан один раз. Создайте новый, если не сохранили его.';
            }
            if ($r->path === '/api/v1/calendar/subscriptions' && is_array($cachedResponse)) {
                unset($cachedResponse['url']);
                $cachedResponse['message'] = 'Ссылка уже была показана один раз. Создайте новую, если не сохранили её.';
            }
            if ($r->path === '/api/v1/integrations/google/connect' && is_array($cachedResponse)) {
                unset($cachedResponse['url']);
                $cachedResponse['message'] = 'OAuth ссылка уже выдана. Начните новое подключение при необходимости.';
            }
            if (str_starts_with($r->path, '/api/v1/mail/drafts/')) {
                $cachedResponse = ['sealed' => Crypto::encrypt(json_encode(['hash' => $keyHash, 'result' => $result], JSON_THROW_ON_ERROR))];
            }
            DB::run(
                'UPDATE idempotency_keys SET response_json=? WHERE user_id=? AND key_hash=?',
                [json_encode($cachedResponse, JSON_THROW_ON_ERROR), $a->user['id'], $keyHash]
            );
            return $result;
        };
        if (!$external && !$market) {
            return DB::transaction($executeOnce);
        }
        $lockName = 'idem:' . substr(hash('sha256', $a->user['id'] . $keyHash), 0, 59);
        if (!(int) DB::one('SELECT GET_LOCK(?,0) AS acquired', [$lockName])['acquired']) {
            throw new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Запрос ещё выполняется');
        }
        try {
            if ($external) return $executeOnce();
            $attempts=$market && !$fileFingerprints && empty($r->body['uploadBatch'])?3:1;
            for ($attempt=1;;++$attempt) {
                try {
                    return DB::transaction($executeOnce);
                } catch (\PDOException $error) {
                    if (!$market || !in_array((int)($error->errorInfo[1]??0),[1205,1213],true)) throw $error;
                    if ($attempt>=$attempts) {
                        throw new ApiError(409,'IDEMPOTENCY_IN_PROGRESS','Запрос пересёкся с другой операцией. Повторите с тем же ключом.');
                    }
                    usleep(random_int(20000,90000)*$attempt);
                }
            }
        } finally {
            DB::run('SELECT RELEASE_LOCK(?)', [$lockName]);
        }
    }
}
