<?php
declare(strict_types=1);
namespace StudPulse\Http;
use StudPulse\Domain\{Input, Market, MarketChat, MarketAdmin, MarketPayments, MarketProfiles, MarketOrders, MarketStorage};
use StudPulse\Security\Auth;
/**
 * Обслуживает каталог, отклики, заказы и вложения СтудМаркета через проверки студенческого доступа.
 */
final class MarketController
{
    public function catalog(Auth $auth): array
    {
        return Market::catalog(Market::student($auth), $_GET);
    }
    public function listing(Auth $auth, string $id): array
    {
        return Market::detail(Market::student($auth), $id);
    }
    public function create(Auth $auth, Request $request): array
    {
        return Market::create(Market::student($auth, true), $request->body);
    }
    public function update(Auth $auth, Request $request, string $id): array
    {
        return Market::modify(Market::student($auth, true), $id, $request->body);
    }
    public function delete(Auth $auth, string $id): array
    {
        return Market::modify(Market::student($auth, true), $id, [], 'delete');
    }
    public function publication(Auth $auth, Request $request, string $id): array
    {
        return Market::modify(Market::student($auth, true), $id, [], Input::text($request->body, 'action', 16));
    }
    public function beginUpload(Auth $auth, Request $request): array
    {
        $user = Market::student($auth, true);
        return \StudPulse\Domain\MarketUploads::begin(MarketStorage::uploadDirectory(), $user, $request->body);
    }
    public function uploadChunk(Auth $auth, Request $request, string $batch, string $id): array
    {
        $user = Market::student($auth, true);
        return \StudPulse\Domain\MarketUploads::append(MarketStorage::uploadDirectory(), $user, $batch, $id, $request);
    }
    public function file(Auth $auth, string $id): never
    {
        MarketStorage::download(Market::student($auth), $id, ($_GET['preview'] ?? null) === '1');
    }
    public function respond(Auth $auth, Request $request, string $id): array
    {
        return Market::respond(Market::student($auth, true), $id, $request->body);
    }
    public function responses(Auth $auth, string $id): array
    {
        return Market::responses(Market::student($auth), $id, $_GET);
    }
    public function myResponses(Auth $auth): array
    {
        return Market::responses(Market::student($auth), null, $_GET);
    }
    public function withdraw(Auth $auth, string $id): array
    {
        return Market::withdraw(Market::student($auth, true), $id);
    }
    public function choose(Auth $auth, string $id): array
    {
        return MarketOrders::choose(Market::student($auth, true), $id);
    }
    public function requestService(Auth $auth, Request $request, string $id): array
    {
        return MarketOrders::requestService(Market::student($auth, true), $id, $request->body, $request->header('Idempotency-Key'));
    }
    public function orders(Auth $auth): array
    {
        return MarketOrders::list(Market::student($auth), $_GET);
    }
    public function order(Auth $auth, string $id): array
    {
        return MarketOrders::detail(Market::student($auth), $id);
    }
    public function action(Auth $auth, Request $request, string $id): array
    {
        return MarketOrders::action(Market::student($auth, true), $id, $request->body);
    }
    public function result(Auth $auth, Request $request, string $id): array
    {
        return MarketOrders::action(Market::student($auth, true), $id, ['action' => 'result'] + $request->body);
    }
    public function avatar(Auth $auth, string $id): never
    {
        Market::student($auth);
        Market::member($id);
        AvatarController::stream($id);
    }
    public function home(Auth $auth): array
    {
        $user = Market::student($auth);
        $home = Market::home($user, ($_GET['categories'] ?? '') !== '0');
        if (($_GET['include'] ?? '') === 'catalog') {
            $home['catalog'] = Market::catalog($user, $_GET);
        }
        return $home;
    }
    public function profile(Auth $auth, string $id): array
    {
        $user = Market::student($auth);
        return Market::profile($user, $id, $_GET);
    }
    public function favorites(Auth $auth): array
    {
        $user = Market::student($auth);
        return Market::paginate("SELECT u.id,u.display_name name FROM market_favorites f JOIN users u ON u.id=f.target
            WHERE f.user_id=? AND f.kind='person' AND u.status='active' AND u.university_verified_at IS NOT NULL ORDER BY f.created_at DESC", [$user], $_GET);
    }
    public function favorite(Auth $auth, Request $request, string $id): array
    {
        $user = Market::student($auth, true);
        return Market::favorite($user, $id, $request->body);
    }
    public function reportReview(Auth $auth, Request $request, string $id): array
    {
        $user = Market::student($auth, true);
        return Market::report($user, $id, Input::text($request->body, 'reason', 500), 'review');
    }
    public function messages(Auth $auth, string $id): array
    {
        $user = Market::student($auth);
        return MarketChat::messages($user, $id, $_GET);
    }
    public function send(Auth $auth, Request $request, string $id): array
    {
        $user = Market::student($auth, true);
        return MarketChat::send($user, $id, $request->body);
    }
    public function presence(Auth $auth, Request $request, string $id): array
    {
        $user = Market::student($auth, true);
        return MarketChat::presence($user, $id, $request->body);
    }
    public function settings(Auth $auth): array
    {
        $details = ($_GET['details'] ?? '') === '1';
        return MarketProfiles::settings(Market::student($auth), $details);
    }
    public function saveSettings(Auth $auth, Request $request): array
    {
        return MarketProfiles::save(Market::student($auth, true), $request->body);
    }
    public function clearSettings(Auth $auth): array
    {
        MarketProfiles::erase(Market::student($auth, true));
        return ['ok' => true];
    }
    public function share(Auth $auth, Request $request, string $id): array
    {
        return MarketProfiles::share(Market::student($auth, true), $id, $request->body);
    }
    public function reveal(Auth $auth, string $id): array
    {
        return MarketProfiles::reveal(Market::student($auth), $id);
    }
    public function settlement(Auth $auth, Request $request, string $id): array
    {
        return MarketPayments::action(Market::student($auth, true), $id, $request->body);
    }
    public function reportTarget(Auth $auth, Request $request, string $id): array
    {
        $kind = Input::text($request->body, 'kind', 12);
        if (!in_array($kind, ['person', 'order', 'listing'], true)) Market::invalid('Проверьте тип жалобы.');
        return Market::report(Market::student($auth, true), $id, Input::text($request->body, 'reason', 500), $kind);
    }
    public function panel(Auth $auth): array
    {
        $user = Market::student($auth);
        return MarketAdmin::panel($user, $_GET);
    }
    public function admin(Auth $auth, Request $request): array
    {
        $sensitive = in_array($request->body['action'] ?? null, ['role', 'resolve', 'resolvePayment', 'settlementNote', 'supportClose', 'block'], true);
        $auth->browserOnly(true, $sensitive ? 300 : 900);
        $user = Market::student($auth, true);
        return MarketAdmin::command($user, $request->body, $request->header('Idempotency-Key'));
    }
}
