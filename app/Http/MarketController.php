<?php

declare(strict_types=1);

namespace StudPulse\Http;

use StudPulse\Database\DB;
use StudPulse\Domain\{Access, Input, Market, MarketOrders, MarketStorage};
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

    public function contacts(Auth $auth): array
    {
        return ['contact' => Market::contact(Market::student($auth))];
    }

    public function saveContacts(Auth $auth, Request $request): array
    {
        return ['contact' => Market::saveContact(Market::student($auth, true), $request->body)];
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

    public function attachments(Auth $auth, Request $request, string $id): array
    {
        return Market::listingAttachments(Market::student($auth, true), $id, $request->body);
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

    public function deleteFile(Auth $auth, string $id): array
    {
        return Market::removeAttachment(Market::student($auth, true), $id);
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
        return MarketOrders::result(Market::student($auth, true), $id, $request->body);
    }

    public function avatar(Auth $auth, string $id): never
    {
        $viewer = Market::student($auth);
        if (
            $viewer !== $id
            && !DB::one(
                "SELECT id FROM users WHERE id=? AND status='active' AND university_verified_at IS NOT NULL AND (
            EXISTS (SELECT 1 FROM market_listings WHERE owner_user_id=? AND state='open') OR
            EXISTS (SELECT 1 FROM market_responses r JOIN market_listings l ON l.id=r.listing_id WHERE r.applicant_user_id=? AND l.owner_user_id=?) OR
            EXISTS (SELECT 1 FROM market_orders WHERE (customer_user_id=? AND performer_user_id=?) OR (customer_user_id=? AND performer_user_id=?)))",
                [
                    $id,
                    $id,
                    $id,
                    $viewer,
                    $viewer,
                    $id,
                    $id,
                    $viewer,
                ]
            )
        ) {
            Market::unavailable();
        }
        AvatarController::stream($id);
    }

    public function moderate(Auth $auth, Request $request, string $id): array
    {
        $auth->browserOnly(true);
        if (($auth->user['app_role'] ?? null) !== 'system_admin') {
            Market::unavailable();
        }
        $listing = Market::listing($id, true);
        if ($listing['state'] !== 'deleted' && $listing['state'] !== 'moderated') {
            DB::run("UPDATE market_listings SET state='moderated' WHERE id=?", [$id]);
            Access::audit($auth, 'market.moderate', 'market', $id, $request->correlationId);
        }
        return ['id' => $id];
    }
}
