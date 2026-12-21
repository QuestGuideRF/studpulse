<?php
declare(strict_types=1);
namespace StudPulse\Domain;
use StudPulse\Config;
use StudPulse\Database\DB;
use StudPulse\Security\Crypto;
final class MarketAudit
{
    public static function audit( ? string $actor, string $action, string $target, array $data = []): void
    {
        DB::transaction(static function () use ($actor, $action, $target, $data): void {
            $head = DB::one('SELECT * FROM market_audit_head WHERE id=1 FOR UPDATE');
            $key = Config::get('MARKET_AUDIT_ACTIVE_KEY') ?: 'legacy';
            $record = [
                'actor_user_id' => $actor, 'action' => $action, 'target' => $target,
                'detail' => json_encode($data, JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR),
                'created_at' => (new \DateTimeImmutable('now', new \DateTimeZone('UTC')))->format('Y-m-d H:i:s.u'),
                'chain_seq' => (int) $head['chain_seq'] + 1, 'key_id' => $key,
                'previous_signature' => $head['signature'],
            ];
            $signature = self::auditSignature($record) ?? throw new \RuntimeException('Market audit key unavailable');
            DB::run('INSERT INTO market_audit(actor_user_id,action,target,detail,created_at,chain_seq,key_id,previous_signature,signature)
                VALUES(?,?,?,?,?,?,?,?,?)', [...array_values($record), $signature]);
            DB::run('UPDATE market_audit_head SET chain_seq=?,signature=? WHERE id=1', [$record['chain_seq'], $signature]);
        });
    }
    private static function auditSignature(array $row): ? string
    {
        $fields = [$row['actor_user_id'], $row['action'], $row['target'], $row['detail'], $row['created_at']];
        if ($row['chain_seq'] === null) return Crypto::hash(implode('|', $fields));
        $message = json_encode([...$fields, (int) $row['chain_seq'], $row['key_id'], $row['previous_signature']], JSON_THROW_ON_ERROR);
        if ($row['key_id'] === 'legacy') return Crypto::hash($message);
        $keys = json_decode(Config::get('MARKET_AUDIT_KEYS'), true);
        $secret = $keys[$row['key_id']] ?? null;
        if (!is_string($secret) || !preg_match('/^[a-f0-9]{64}$/iD', $secret)) return null;
        return hash_hmac('sha256', $message, hex2bin($secret));
    }
    public static function validAudit(array $row): bool
    {
        $expected = self::auditSignature($row);
        return $expected !== null && hash_equals($expected, $row['signature'])
            && ($row['chain_seq'] === null || hash_equals($row['previous_signature'], $row['predecessor'] ?? ''));
    }
    public static function auditCheckpoint(): array
    {
        $row = DB::one("SELECT h.*,(SELECT COUNT(*) FROM market_audit WHERE chain_seq IS NULL) legacy_rows,
            (SELECT COUNT(chain_seq) FROM market_audit WHERE chain_seq IS NOT NULL) chain_rows,
            (SELECT signature FROM market_audit WHERE chain_seq=h.chain_seq) last_signature FROM market_audit_head h WHERE h.id=1");
        $row['intact'] = (int) $row['legacy_count'] === (int) $row['legacy_rows']
            && (int) $row['chain_seq'] === (int) $row['chain_rows']
            && hash_equals($row['signature'], $row['last_signature'] ?? str_repeat('0', 64));
        return $row;
    }
}
