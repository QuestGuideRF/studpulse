<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\{Auth, Crypto};

final class Orders
{
    /** No transaction spans a request to the library. Only hashes are persisted. */
    private static function claim(string $user, string $reader, string $id, string $key, string $path): bool
    {
        $request = Crypto::hash("ntb-order:$reader:$path");
        $intent = hash('sha256', "ntb-intent:$key");
        $book = Crypto::hash("ntb-reserve:$reader:$id");
        return DB::transaction(static function () use ($user, $request, $intent, $book): bool {
            foreach ([$intent, $book] as $hash) {
                // Both the client intent and the one-reader/notice guard are consumed before dispatch.
                $created = DB::run("INSERT IGNORE INTO idempotency_keys
                    (user_id,key_hash,request_hash,state,expires_at)
                    VALUES (?,?,?,'completed',DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 DAY))",
                    [$user, $hash, $request])->rowCount();
                if ($created === 1) continue;
                $seen = DB::one("SELECT request_hash, expires_at<=UTC_TIMESTAMP(6) AS expired
                    FROM idempotency_keys WHERE user_id=? AND key_hash=? FOR UPDATE", [$user, $hash]);
                if (!$seen) return false;
                if ($hash === $intent && !hash_equals($seen['request_hash'], $request)) {
                    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Параметры подтверждения изменились.');
                }
                if ($hash === $intent || !$seen['expired']) return false;
                DB::run("UPDATE idempotency_keys SET request_hash=?, expires_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 DAY)
                    WHERE user_id=? AND key_hash=?", [$request, $user, $hash]);
            }
            return true;
        });
    }

    private static function hasOrder(array $card, string $id): ?bool
    {
        $orders = $card['sections']['orders'];
        $complete = in_array($orders['state'], ['ok', 'empty'], true);
        foreach ($orders['items'] as $entry) {
            if (!$entry['id']) $complete = false;
            if ($entry['id'] === $id) {
                if (preg_match('/отмен[её]н|отклон[её]н|не выполнен/iu', $entry['status'])) return null;
                return true;
            }
        }
        return $complete ? false : null;
    }

    private static function result(string $outcome, array $card): array
    {
        unset($card['orders'], $card['loans']);
        return ['outcome' => $outcome, 'current' => ['state' => 'connected'] + $card];
    }

    public static function place(Auth $auth, array $body, string $key): array
    {
        $id = Catalog::id($body['id'] ?? null);
        $branch = $body['branch'] ?? null;
        $fund = $body['fund'] ?? null;
        if (($body['confirmed'] ?? null) !== true || !is_string($body['generation'] ?? null)
            || array_diff(array_keys($body), ['id','branch','fund','confirmed','generation'])
            || !is_string($branch) || !is_string($fund)
            || !preg_match('/^[1-9]\d{0,7}$/D', $branch) || !preg_match('/^[1-9]\d{0,7}$/D', $fund)
            || !preg_match('/^[A-Za-z0-9_-]{16,100}$/D', $key)) {
            throw new ApiError(422, 'NTB_ORDER_INPUT', 'Выберите фонд и подтвердите заказ.');
        }
        $row = Connection::find($auth) ?? throw Transport::expired();
        $result = Connection::withSession($row, static function (
            Transport $client, string $hash, string $name, string $scope
        ) use ($row, $body, $id, $branch, $fund, $key): array {
            if (!hash_equals($scope, $body['generation'])) {
                throw new ApiError(409, 'NTB_CONNECTION_CHANGED', 'Подключение изменилось. Проверьте билет.');
            }
            $read = static function () use ($client, $hash, $name) {
                if (!$client->session()) throw Transport::expired();
                return Reader::current($client->read('reader', timeout: 6), $hash, $name);
            };
            $before = $read();
            $existing = self::hasOrder($before, $id);
            if ($existing) return self::result('existing', $before);
            if ($existing === null) {
                throw new ApiError(503, 'NTB_ORDER_UNVERIFIED', 'Не удалось проверить все действующие заказы в OPAC.');
            }
            // Never use stale stock, client-supplied URLs or the generic "pool" link.
            $stock = Catalog::copies($client->read('copies', $id, timeout: 5), $id);
            $matches = array_filter($stock, static fn(array $item) =>
                $item['reserve'] > 0 && $item['order'] === ['branch' => $branch, 'fund' => $fund]);
            if (count($matches) !== 1) {
                throw new ApiError(409, 'NTB_STOCK', 'Заказ в этом фонде сейчас недоступен. Обновите наличие.');
            }
            $path = "$id/IdAnnexe:$branch/IdFonds:$fund";
            Connection::assertActive($row);
            if (!self::claim($row['user_id'], $hash, $id, $key, $path)) {
                return self::result('unknown', $before);
            }
            try {
                // The official stock table supplies a GET link. Opening it may itself place an order.
                $client->read('reserve', $path, timeout: 7);
            } catch (ApiError $e) {
                if (in_array($e->errorCode, ['NTB_LOGIN', 'NTB_READER_MISMATCH'], true)) throw $e;
                // Even a timeout can follow a completed reservation. Only read from here.
            }
            try {
                $after = $read();
                return self::result(self::hasOrder($after, $id) ? 'confirmed' : 'unknown', $after);
            } catch (ApiError $e) {
                if (in_array($e->errorCode, ['NTB_LOGIN','NTB_READER_MISMATCH'], true)) throw $e;
                // A failed verification must not persist a newly issued, unverified cookie.
                throw new ApiError(503, 'NTB_ORDER_UNKNOWN', 'Ответ OPAC не подтверждён. Проверьте заказы.');
            }
        });
        if (isset($result['current'])) $result['current']['generation'] = $result['generation'];
        return $result;
    }
}
