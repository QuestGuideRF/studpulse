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

    private static function current(Transport $client, string $hash, string $name, int $deadline): array
    {
        return Reader::current($client->read('reader', timeout: 6, deadline: $deadline), $hash, $name);
    }

    private static function form(Transport $client, string $id, string $hash, string $name, int $deadline): ReservationForm
    {
        $verifiedCookie = $client->session();
        $html = $client->read('reservationForm', $id, timeout: 6, deadline: $deadline);
        $form = ReservationForm::parse($html, $id);
        if ($client->session() !== $verifiedCookie) {
            $formCookie = $client->session();
            self::current($client, $hash, $name, $deadline);
            if ($client->session() !== $formCookie) throw Transport::unexpected();
        }
        return $form;
    }

    private static function snapshotGeneration(array $result): array
    {
        if (isset($result['current'])) $result['current']['generation'] = $result['generation'];
        return $result;
    }

    public static function options(Auth $auth, string $id): array
    {
        $row = Connection::find($auth) ?? throw Transport::expired();
        return self::snapshotGeneration(Connection::withSession($row, static function (
            Transport $client, string $hash, string $name,
        ) use ($id): array {
            $deadline = Transport::deadline(14);
            $card = self::current($client, $hash, $name, $deadline);
            $existing = self::hasOrder($card, $id);
            if ($existing) return self::result('existing', $card);
            if ($existing === null) throw self::unverified();
            $form = self::form($client, $id, $hash, $name, $deadline);
            return ['outcome' => 'options', 'branches' => $form->branches(), 'shelves' => $form->shelves];
        }));
    }

    private static function unverified(): ApiError
    {
        return new ApiError(503, 'NTB_ORDER_UNVERIFIED', 'Не удалось проверить все действующие заказы в OPAC.');
    }

    public static function place(Auth $auth, array $body, string $key): array
    {
        $id = Catalog::id($body['id'] ?? null);
        $branch = $body['branch'] ?? null;
        $fund = $body['fund'] ?? null;
        $shelf = $body['shelf'] ?? null;
        if (($body['confirmed'] ?? null) !== true || !is_string($body['generation'] ?? null)
            || array_diff(array_keys($body), ['id','branch','fund','shelf','confirmed','generation'])
            || !ReservationForm::validOption($branch) || !ReservationForm::validOption($fund)
            || !preg_match('/^[A-Za-z0-9_-]{16,100}$/D', $key)) {
            throw new ApiError(422, 'NTB_ORDER_INPUT', 'Не удалось прочитать параметры заказа. Откройте форму заново.');
        }
        if (!array_key_exists('shelf', $body)) {
            throw new ApiError(422, 'NTB_ORDER_FORM_VERSION',
                'Обновите страницу библиотеки и заново откройте заказ. В форме должно быть поле «Бронеполка». Заказ не отправлен.');
        }
        if (!ReservationForm::validOption($shelf)) {
            throw new ApiError(422, 'NTB_ORDER_SHELF_REQUIRED', 'Выберите бронеполку, где заберёте книгу.');
        }
        $row = Connection::find($auth) ?? throw Transport::expired();
        $result = Connection::withSession($row, static function (
            Transport $client, string $hash, string $name, string $scope
        ) use ($row, $body, $id, $branch, $fund, $shelf, $key): array {
            if (!hash_equals($scope, $body['generation'])) {
                throw new ApiError(409, 'NTB_CONNECTION_CHANGED', 'Подключение изменилось. Проверьте билет.');
            }
            $deadline = Transport::deadline(25);
            $before = self::current($client, $hash, $name, $deadline);
            $existing = self::hasOrder($before, $id);
            if ($existing) return self::result('existing', $before);
            if ($existing === null) throw self::unverified();
            $stock = Catalog::copies($client->read('copies', $id, timeout: 5, deadline: $deadline), $id);
            $matches = array_filter($stock, static fn(array $item) =>
                $item['reserve'] > 0 && $item['order'] === ['branch' => $branch, 'fund' => $fund]);
            if (count($matches) !== 1) {
                throw new ApiError(409, 'NTB_STOCK', 'Заказ в этом фонде сейчас недоступен. Обновите наличие.');
            }
            $form = self::form($client, $id, $hash, $name, $deadline)->submission($branch, $shelf);
            if ($deadline - hrtime(true) < 2_000_000_000) {
                throw new ApiError(503, 'NTB_ORDER_PREPARE', 'OPAC слишком долго готовил форму. Заказ ещё не отправлен.');
            }
            Connection::assertActive($row);
            if (!self::claim($row['user_id'], $hash, $id, $key, "$id:$branch:$fund:$shelf")) {
                return self::result('unknown', $before);
            }
            $verifiedCookie = $client->session();
            $confirmed = false;
            try {
                $response = $client->read('reservationSubmit', $id, form: $form, timeout: 7, deadline: $deadline);
                $confirmed = ReservationForm::confirmed($response);
            } catch (ApiError $e) {
                if (in_array($e->errorCode, ['NTB_LOGIN', 'NTB_READER_MISMATCH'], true)) throw $e;
            }
            try {
                $after = self::current($client, $hash, $name, $deadline);
                if (self::hasOrder($after, $id)) return self::result('confirmed', $after);
                return ['outcome' => $confirmed ? 'confirmed' : 'unknown'];
            } catch (ApiError $e) {
                if (in_array($e->errorCode, ['NTB_LOGIN','NTB_READER_MISMATCH'], true)) throw $e;
                if ($confirmed && $verifiedCookie === $client->session()) return ['outcome' => 'confirmed'];
                throw new ApiError(503, 'NTB_ORDER_UNKNOWN', 'Ответ OPAC не подтверждён. Проверьте заказы.');
            }
        });
        return self::snapshotGeneration($result);
    }
}
