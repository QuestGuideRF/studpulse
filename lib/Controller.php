<?php
declare(strict_types=1);

namespace StudPulse\Ntb;

use StudPulse\Http\{ApiError,Request};
use StudPulse\Security\{Auth,RateLimit};

final class Controller
{
    private function user(Auth $auth, Request $request): string
    {
        $auth->browserOnly();
        $user = $auth->user['id'];
        if (!hash_equals($user, $request->header('X-NTB-Owner'))) {
            throw new ApiError(403, 'NTB_OWNER', 'Аккаунт StudPulse изменился. Обновите страницу.');
        }
        RateLimit::check('ntb:' . $user, 50);
        return $user;
    }

    public function options(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        return ['fields'=>Catalog::FIELDS,'types'=>Catalog::TYPES,'branches'=>Catalog::BRANCHES];
    }

    public function search(Auth $auth, Request $request): array
    {
        $user = $this->user($auth, $request);
        RateLimit::check('ntb-search:' . $user, 15);
        $form = Catalog::form($request->body);
        return Catalog::records((new Transport())->read('search', form: $form));
    }

    public function book(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $id = Catalog::id($_GET['id'] ?? null);
        return Catalog::details((new Transport())->read('book', $id), $id);
    }

    public function copies(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $id = Catalog::id($_GET['id'] ?? null);
        return Catalog::copies((new Transport())->read('copies', $id), $id);
    }

    public function info(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        return Directory::get(new Transport());
    }

    public function selections(Auth $auth, Request $request): array
    {
        return Selections::list($this->user($auth, $request));
    }

    public function change(Auth $auth, Request $request): array
    {
        Selections::change($this->user($auth, $request), $request->body);
        return ['saved'=>true];
    }

    public function connection(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        if (!Connection::allowed()) {
            return ['state'=>'official'];
        }
        if (Connection::find($auth)) {
            return ['state'=>'connected'];
        }
        return [
            'state'=>'login',
            'csrf'=>$auth->csrf(),
            'remindersAllowed'=>\StudPulse\Config::bool('NTB_LOANS_VERIFIED'),
        ];
    }

    public function reader(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $row = Connection::find($auth);
        if (!$row) {
            return ['state'=>Connection::allowed() ? 'login' : 'official'];
        }
        $data = Connection::read($row, timeout: 8, includeHistory: true);
        $reminders = $row['next_check'] !== null && \StudPulse\Config::bool('NTB_LOANS_VERIFIED');
        return ['state'=>'connected', 'reminders'=>$reminders] + $data;
    }

    public function history(Auth $auth, Request $request): array
    {
        $this->user($auth, $request);
        $data = Connection::read(Connection::find($auth) ?? throw Transport::expired(), timeout: 8, includeHistory: true);
        return $data['history'] ?? throw Transport::unexpected();
    }
}
