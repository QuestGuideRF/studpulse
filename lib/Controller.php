<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use PDOException;
use StudPulse\Http\{ApiError, Request};
use StudPulse\Security\{Auth, RateLimit};

final class Controller
{
    private function user(Auth $auth, Request $request): string
    {
        if (!headers_sent()) header('Cache-Control: private, no-store');
        $auth->browserOnly();
        $user = $auth->user['id'];
        if (!hash_equals($user, $request->header('X-NTB-Owner'))) {
            throw new ApiError(403, 'NTB_OWNER', 'Аккаунт StudPulse изменился. Обновите страницу.');
        }
        if ($request->path !== '/api/v1/ntb/ticket') self::limit('ntb:' . $user, 50, 'account');
        return $user;
    }

    private static function limit(string $key, int $count, string $scope): void
    {
        try {
            RateLimit::check($key, $count);
        } catch (ApiError $error) {
            if ($error->status !== 429) {
                throw $error;
            }
            throw new ApiError(429, $error->errorCode, $error->getMessage(), $error->details + ['scope' => $scope]);
        }
    }

    private function response(callable $action): array
    {
        try {
            return $action();
        } catch (PDOException $error) {
            if (ReaderCard::schemaMissing($error)) {
                throw ReaderCard::needsMigration();
            }
            throw $error;
        } finally {
            Metrics::header();
        }
    }

    public function options(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        return ['fields' => Catalog::FIELDS, 'types' => Catalog::TYPES, 'branches' => Catalog::BRANCHES];
    }

    public function search(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        self::limit('ntb-search:' . $user, 15, 'search');
        $form = Catalog::form($request->body);
        return $this->response(static function () use ($form): array {
            $xml = (new Transport())->read('search', form: $form);
            $summary = ($_GET['view'] ?? '') === 'summary';
            $result = Metrics::measure('parse', static fn() => Catalog::searchResult($xml));
            if ($summary) {
                foreach ($result['items'] as &$item) {
                    unset($item['shelf'], $item['isbn'], $item['available']);
                }
                unset($item);
            }
            Metrics::record('search', ['items' => count($result['items']), 'state' => $result['state'],
                'bytes' => strlen($xml), 'peakBytes' => memory_get_peak_usage(true)]);
            return $summary ? $result : $result['items'];
        });
    }

    public function book(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $id = Catalog::id($_GET['id'] ?? null);
        return $this->response(static function () use ($id): array {
            $details = static function () use ($id): array {
                $html = (new Transport())->read('book', $id);
                return Metrics::measure('parse', static fn() => Catalog::details($html, $id));
            };
            if (($_GET['view'] ?? '') !== 'metadata') {
                return $details();
            }
            $result = PublicCache::get('book', $id, static function () use ($details): array {
                $book = $details();
                unset($book['total'], $book['available']);
                return $book;
            });
            return $result['data'] + ['checkedAt' => gmdate(DATE_ATOM, $result['checkedAt']), 'stale' => $result['stale']];
        });
    }

    public function copies(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $id = Catalog::id($_GET['id'] ?? null);
        return $this->response(static function () use ($id): array {
            $read = static function () use ($id): array {
                $html = (new Transport())->read('copies', $id);
                return Metrics::measure('parse', static fn() => Catalog::copies($html, $id));
            };
            if (($_GET['view'] ?? '') !== 'stock') {
                return $read();
            }
            $result = PublicCache::get('copies', $id, $read, ($_GET['fresh'] ?? '') === '1');
            return ['items' => $result['data'], 'checkedAt' => gmdate(DATE_ATOM, $result['checkedAt']), 'stale' => $result['stale']];
        });
    }

    public function info(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $part = $_GET['part'] ?? '';
        if (!is_string($part)) {
            throw new ApiError(422, 'NTB_INFO_PART', 'Выберите раздел сведений о библиотеке.');
        }
        return $this->response(static fn() => Directory::get(new Transport(), $part));
    }

    public function selections(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        return $this->response(static fn() => array_key_exists('id', $_GET)
            ? Selections::one($user, Catalog::id($_GET['id']))
            : Selections::list($user, ($_GET['view'] ?? '') === 'list'));
    }

    public function change(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        return $this->response(static fn() => Metrics::measure('sql', static fn() => Selections::change($user, $request->body)));
    }

    public function ticket(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        RateLimit::check('ntb-login-ip:' . ($_SERVER['REMOTE_ADDR'] ?? ''), 20, 600);
        RateLimit::check('ntb-login:' . $user, 5, 600);
        return $this->response(static fn() => Connection::manage($auth, $request->body));
    }

    public function order(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        self::limit('ntb-order:' . $user, 5, 'order');
        return $this->response(static fn() => Orders::place($auth, $request->body, $request->header('Idempotency-Key')));
    }

    public function orderOptions(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        self::limit('ntb-order-options:' . $user, 12, 'order-options');
        $id = Catalog::id($_GET['id'] ?? null);
        return $this->response(static fn() => Orders::options($auth, $id));
    }

    public function connection(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        return $this->response(static fn() => Metrics::measure('sql',
            static fn() => Connection::status($auth, Connection::find($auth))));
    }

    private static function compact(array &$data): void
    {
        unset($data['loans'], $data['orders']);
        foreach ($data['sections'] as &$section) {
            foreach ($section['items'] as &$item) {
                unset($item['issued'], $item['returned'], $item['due'], $item['days']);
                $item = array_filter($item, static fn($value) => $value !== null && $value !== '' && $value !== []);
            }
        }
    }

    public function reader(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        return $this->response(static function () use ($auth): array {
            $row = Metrics::measure('sql', static fn() => Connection::find($auth));
            if (!$row) {
                return Connection::status($auth, null);
            }
            $currentOnly = ($_GET['part'] ?? '') === 'current';
            try {
                $data = Connection::read($row, includeHistory: !$currentOnly);
            } catch (ApiError $error) {
                if ($currentOnly && $error->errorCode === 'NTB_LOGIN' && Connection::find($auth) === null) {
                    return Connection::status($auth, null);
                }
                throw $error;
            }
            if ($currentOnly) {
                $data['hasSavedTicket'] = !empty($row['card_version']);
                self::compact($data);
            } else {
                unset($data['sections']);
            }
            return ['state' => 'connected', 'reminders' => $row['next_check'] !== null && \StudPulse\Config::bool('NTB_LOANS_VERIFIED')] + $data;
        });
    }

    public function history(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        return $this->response(static function () use ($auth): array {
            $row = Metrics::measure('sql', static fn() => Connection::find($auth)) ?? throw Transport::expired();
            $page = $_GET['page'] ?? '';
            if (!is_string($page)) throw Transport::unexpected();
            $data = Connection::history($row, $page);
            if (($_GET['view'] ?? '') === 'events') {
                self::compact($data);
            } else {
                unset($data['sections']);
            }
            return ['state' => 'connected'] + $data;
        });
    }
}
