<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Database\DB;
use StudPulse\Http\ApiError;
use StudPulse\Security\Crypto;

final class Selections
{
    /** Stored labels and positions are only ever returned by authenticated reads. */
    private static function decode(#[\SensitiveParameter] array $row): ?array
    {
        try {
            $book = json_decode(Crypto::decrypt($row['selection']), true, 16, JSON_THROW_ON_ERROR);
            if (!is_array($book) || ($book['id'] ?? null) !== $row['notice_id']
                || !is_string($book['title'] ?? null) || !is_array($book['marks'] ?? null)
                || !is_array($book['previousDocs'] ?? [])) {
                return null;
            }
            foreach (['title','author','year'] as $field) {
                if (isset($book[$field]) && !is_string($book[$field])) return null;
            }
            if (isset($book['doc']) && (!is_string($book['doc']) || !preg_match('/^[1-9]\d{0,11}$/D', $book['doc']))) return null;
            foreach ([$book, ...array_values($book['previousDocs'] ?? [])] as $edition) {
                if (!is_array($edition) || !is_array($edition['marks'] ?? [])) return null;
                if (isset($edition['page']) && (!is_int($edition['page']) || $edition['page'] < 1 || $edition['page'] > 99999)) return null;
                foreach ($edition['marks'] as $page => $label) {
                    if (!is_int($page) || $page < 1 || $page > 99999 || !is_string($label)) return null;
                }
            }
            return $book;
        } catch (\RuntimeException | \JsonException) {
            return null;
        }
    }

    private static function revision(string $user, #[\SensitiveParameter] array $row): string
    {
        return Crypto::hash('ntb-selection:' . $user . ':' . $row['notice_id'] . ':' . $row['selection']);
    }

    private static function listed(string $user, #[\SensitiveParameter] array $row): array
    {
        $revision = self::revision($user, $row);
        $book = self::decode($row);
        if (!$book) {
            return ['id' => $row['notice_id'], 'unavailable' => true, 'revision' => $revision];
        }
        // Never allow stored properties to supply this permission-sensitive revision.
        $book['revision'] = $revision;
        return $book;
    }

    public static function list(string $user, bool $extended = false): array
    {
        $rows = Metrics::measure('sql', static fn() => DB::all(
            'SELECT notice_id,selection FROM ntb_books WHERE user_id=? ORDER BY updated_at DESC, notice_id', [$user]
        ));
        if (!$extended) {
            return array_values(array_filter(array_map(self::decode(...), $rows)));
        }
        $items = array_map(static fn(array $row): array => self::listed($user, $row), $rows);
        return ['items' => $items, 'partial' => (bool)array_filter($items, static fn(array $book): bool => !empty($book['unavailable']))];
    }

    public static function one(string $user, string $id): array
    {
        $row = Metrics::measure('sql', static fn() => DB::one(
            'SELECT notice_id,selection FROM ntb_books WHERE user_id=? AND notice_id=?', [$user, $id]
        ));
        return ['book' => $row ? self::listed($user, $row) : null];
    }

    public static function change(string $user, array $input): array
    {
        $id = Catalog::id($input['id'] ?? null);
        $action = $input['action'] ?? '';
        if (!in_array($action, ['save', 'remove', 'position', 'mark', 'unmark', 'document'], true)) {
            throw self::invalid();
        }
        // Router executes this local mutation under Idempotency's active-account transaction.
        if (!DB::connection()->inTransaction()) {
            throw new \LogicException('A selection change requires the active-account transaction');
        }
        $row = DB::one('SELECT notice_id,selection FROM ntb_books WHERE user_id=? AND notice_id=? FOR UPDATE', [$user, $id]);
        $revision = $row ? self::revision($user, $row) : null;
        if (($input['view'] ?? null) === 'record'
            && (!array_key_exists('revision', $input) || $input['revision'] !== $revision)) {
            throw new ApiError(409, 'NTB_SELECTION_CHANGED', 'Избранное изменилось. Проверьте обновлённую запись.');
        }
        if ($action === 'remove') {
            if ($row) {
                DB::run('DELETE FROM ntb_books WHERE user_id=? AND notice_id=?', [$user, $id]);
            }
            return ['saved' => true, 'id' => $id, 'action' => $action, 'removed' => true, 'revision' => null];
        }

        $book = $row ? self::decode($row) : null;
        if ($row && !$book) {
            throw new ApiError(409, 'NTB_SELECTION_UNREADABLE', 'Не удалось прочитать запись в избранном.');
        }
        if (!$row) {
            $book = self::newBook($user, $id, $action, $input);
        }

        $before = $book;
        if ($action === 'document') {
            self::switchDocument($book, Catalog::id($input['doc'] ?? null));
        } elseif ($action !== 'save') {
            self::updatePosition($book, $action, $input);
        }

        if (!$row || $before !== $book) {
            $value = Crypto::encrypt(json_encode($book, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
            if (strlen($value) > 65535) {
                throw new ApiError(422, 'NTB_LIMIT', 'Слишком большой объём закладок в этой книге.');
            }
            if ($row) {
                DB::run('UPDATE ntb_books SET selection=? WHERE user_id=? AND notice_id=?', [$value, $user, $id]);
            } else {
                DB::run('INSERT INTO ntb_books (user_id,notice_id,selection) VALUES (?,?,?)', [$user, $id, $value]);
            }
            $revision = self::revision($user, ['notice_id' => $id, 'selection' => $value]);
        }
        return ['saved' => true, 'id' => $id, 'action' => $action, 'removed' => false, 'revision' => $revision];
    }

    private static function newBook(string $user, string $id, string $action, array $input): array
    {
        if ($action !== 'save' || !is_string($input['title'] ?? null) || trim($input['title']) === '') {
            throw self::invalid();
        }
        if ((int)DB::one('SELECT COUNT(*) AS n FROM ntb_books WHERE user_id=?', [$user])['n'] >= 500) {
            throw new ApiError(422, 'NTB_LIMIT', 'В избранном уже 500 книг.');
        }
        $book = ['id' => $id, 'marks' => [], 'page' => null, 'doc' => isset($input['doc']) ? Catalog::id($input['doc']) : null];
        foreach (['title' => 1000, 'author' => 400, 'year' => 20] as $key => $length) {
            $book[$key] = is_string($input[$key] ?? null) ? mb_substr(trim($input[$key]), 0, $length) : '';
        }
        return $book;
    }

    private static function switchDocument(array &$book, string $doc): void
    {
        $old = $book['doc'];
        if ($old === $doc) {
            return;
        }
        $previous = $book['previousDocs'] ?? [];
        $next = $previous[$doc] ?? ['page' => null, 'marks' => []];
        unset($previous[$doc]);
        if ($old && ($book['page'] !== null || $book['marks'])) {
            $previous[$old] = ['page' => $book['page'], 'marks' => $book['marks']];
        }
        if (count($previous) > 4) {
            throw new ApiError(422, 'NTB_LIMIT', 'В книге сохранены закладки для пяти документов.');
        }
        $book['previousDocs'] = $previous;
        $book['doc'] = $doc;
        $book['page'] = $next['page'];
        $book['marks'] = $next['marks'];
    }

    private static function updatePosition(array &$book, string $action, array $input): void
    {
        $page = $input['page'] ?? null;
        if (!$book['doc'] || ($input['doc'] ?? null) !== $book['doc'] || !is_int($page) || $page < 1 || $page > 99999) {
            throw self::invalid();
        }
        if ($action === 'position') {
            $book['page'] = $page;
        } elseif ($action === 'unmark') {
            unset($book['marks'][$page]);
        } else {
            $total = count($book['marks']);
            foreach ($book['previousDocs'] ?? [] as $older) {
                $total += count($older['marks']);
            }
            if (!isset($book['marks'][$page]) && $total >= 100) {
                throw new ApiError(422, 'NTB_LIMIT', 'В книге уже 100 закладок.');
            }
            $book['marks'][$page] = is_string($input['label'] ?? null) ? mb_substr(trim($input['label']), 0, 80) : '';
            ksort($book['marks']);
        }
    }

    private static function invalid(): ApiError
    {
        return new ApiError(422, 'NTB_CHOICE', 'Проверьте издание и номер страницы.');
    }
}
