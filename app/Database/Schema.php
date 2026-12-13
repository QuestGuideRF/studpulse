<?php
declare(strict_types=1);
namespace StudPulse\Database;
/**
 * Сверяет доступную серверную схему MySQL с требованиями приложения при диагностике установки.
 */
final class Schema
{
    // Миграция сохраняет старые необязательные поля, если в них есть уникальные данные.
    private const RETAINED_COLUMNS = [
        'market_settings.fee_bps' => ['smallint unsigned', false, '500'],
        'market_members.eligible_until' => ['datetime(6)', true, null],
        'market_members.payout_cipher' => ['text', true, null],
        'market_members.payout_mode' => ['varchar(12)', true, null],
        'market_members.payout_shop' => ['varchar(64)', true, null],
        'idempotency_keys.response_status' => ['smallint', true, null],
        'push_subscriptions.last_success_at' => ['datetime(6)', true, null],
        'push_subscriptions.last_mail_success_at' => ['datetime(6)', true, null],
    ];
    public static function differences(): array
    {
        [$columns, $indexes, $foreign, $checks] = self::expected();
        $actualColumns = $actualTables = [];
        foreach (
            DB::all(
                'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
            FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()'
            ) as $column
        ) {
            if (preg_match('/^legacy_market_(contacts|listings|responses|orders|order_events|files)$/D', $column['TABLE_NAME'])) {
                continue;
            }
            if (in_array($column['TABLE_NAME'],['market_ledger','market_operations','market_report_checks','market_accounts','market_provider_health'],true)) continue;
            $actualTables[$column['TABLE_NAME']] = true;
            $actualColumns[$column['TABLE_NAME'] . '.' . $column['COLUMN_NAME']] = [
                self::columnType($column['COLUMN_TYPE']),
                $column['IS_NULLABLE'] === 'YES',
                self::defaultValue($column['COLUMN_DEFAULT']),
            ];
        }
        $differences = [];
        array_push($differences,...self::triggerDifferences());
        foreach ($columns as $field => $definition) {
            if (!isset($actualColumns[$field])) {
                $differences[] = "$field (нет столбца)";
            } elseif ($actualColumns[$field] !== $definition) {
                [$type, $nullable, $default] = $definition;
                $null = $nullable ? 'NULL' : 'NOT NULL';
                $differences[] = "$field (ожидается $type $null, DEFAULT " . var_export($default, true) . ')';
            }
        }
        foreach (array_diff_key($actualColumns, $columns) as $field => $definition) {
            if ((self::RETAINED_COLUMNS[$field] ?? null) !== $definition) {
                $differences[] = "$field (лишнее поле)";
            }
        }
        $actualIndexes = [];
        foreach (
            DB::all(
                'SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SUB_PART, COLLATION
            FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
            ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX'
            ) as $index
        ) {
            $key = $index['TABLE_NAME'] . '.' . $index['INDEX_NAME'];
            $actualIndexes[$key][0] = !(int) $index['NON_UNIQUE'];
            $actualIndexes[$key][1][] = [
                $index['COLUMN_NAME'],
                $index['SUB_PART'] === null ? null : (int) $index['SUB_PART'],
                $index['COLLATION'],
            ];
        }
        foreach ($indexes as $key => $definition) {
            if (($actualIndexes[$key] ?? null) !== $definition) {
                $differences[] = "$key (состав или уникальность индекса)";
            }
        }
        $actualForeign = [];
        foreach (
            DB::all(
                'SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,
                k.REFERENCED_COLUMN_NAME,r.DELETE_RULE,r.UPDATE_RULE
            FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
              ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
            WHERE k.TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_SCHEMA=DATABASE()
            ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION'
            ) as $key
        ) {
            $name = $key['TABLE_NAME'] . '.' . $key['CONSTRAINT_NAME'];
            $actualForeign[$name][0] = $key['TABLE_NAME'];
            $actualForeign[$name][1][] = $key['COLUMN_NAME'];
            $actualForeign[$name][2] = $key['REFERENCED_TABLE_NAME'];
            $actualForeign[$name][3][] = $key['REFERENCED_COLUMN_NAME'];
            $actualForeign[$name][4] = self::rule($key['DELETE_RULE']);
            $actualForeign[$name][5] = self::rule($key['UPDATE_RULE']);
        }
        foreach ($foreign as $name => $definition) {
            if (!in_array($definition, $actualForeign, true)) {
                $differences[] = "$name (внешний ключ, состав или правило)";
            }
        }
        foreach ($checks as $table => $definitions) {
            if (!isset($actualTables[$table])) {
                continue; // Отсутствующие столбцы этой таблицы уже перечислены.
            }
            $ddl = DB::one('SHOW CREATE TABLE `' . str_replace('`', '``', $table) . '`')['Create Table'] ?? '';
            $actual = [];
            foreach (preg_split('/\R/', $ddl) as $line) {
                if ($check = self::checkDefinition(rtrim(trim($line), ','))) {
                    [$name, $clause, $enforced] = $check;
                    $actual[$name] = [$clause, $enforced];
                }
            }
            foreach ($definitions as $name => $definition) {
                if (($actual[$name] ?? null) !== $definition) {
                    $differences[] = "$table.$name (нет CHECK, другая формула или режим проверки)";
                }
            }
        }
        return $differences;
    }
    private static function triggerDifferences(): array
    {
        $sql=file_get_contents(ROOT.'/database/schema.sql');
        preg_match_all('/^CREATE TRIGGER (market_\w+) (BEFORE|AFTER) (UPDATE|DELETE|INSERT) ON (market_\w+) FOR EACH ROW ([^;]+);/m',
            (string)$sql,$expected,PREG_SET_ORDER);
        if (count($expected)!==3) throw new \RuntimeException('Market trigger definitions unreadable');
        $actual=array_column(DB::all('SELECT TRIGGER_NAME,ACTION_TIMING,EVENT_MANIPULATION,EVENT_OBJECT_TABLE,ACTION_STATEMENT,SQL_MODE
            FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()'),null,'TRIGGER_NAME');
        $normalize=static fn(string $body):string=>strtolower(preg_replace('/[\s`]+/','',trim($body)));
        $differences=[];
        foreach ($expected as [,$name,$timing,$event,$table,$body]) {
            $trigger=$actual[$name]??null;
            if (!$trigger || $trigger['ACTION_TIMING']!==$timing || $trigger['EVENT_MANIPULATION']!==$event ||
                $trigger['EVENT_OBJECT_TABLE']!==$table || $normalize($trigger['ACTION_STATEMENT'])!==$normalize($body)
                || (str_starts_with($body,'SET NEW.') && !preg_match('/\bSTRICT_(?:ALL|TRANS)_TABLES\b/',$trigger['SQL_MODE']))) {
                $differences[]="$name (отсутствует или отличается определение)";
            }
        }
        return $differences;
    }

    private static function expected(): array
    {
        $sql = file_get_contents(ROOT . '/database/schema.sql');
        if (
            $sql === false
            || !preg_match_all('/^CREATE TABLE `([^`]+)` \(\R(.*?)^\) ENGINE=/ms', $sql, $tables, PREG_SET_ORDER)
        ) {
            throw new \RuntimeException('database/schema.sql is unreadable');
        }
        preg_match_all('/^ALTER TABLE `([^`]+)`\R(.*?);/ms', $sql, $alterations, PREG_SET_ORDER);
        $columns = $indexes = $foreign = $checks = [];
        foreach ([...$tables, ...$alterations] as [, $table, $lines]) {
            foreach (preg_split('/,\R/', trim($lines)) as $line) {
                $definition = preg_replace('/^(?:ADD|MODIFY)\s+/i', '', trim($line));
                if (
                    preg_match(
                        '/^`([^`]+)`\s+([a-z]+(?:\([^)]*\))?(?:\s+unsigned)?)(.*)$/i',
                        $definition,
                        $column
                    )
                ) {
                    $attributes = $column[3];
                    preg_match(
                        "/\\bDEFAULT\\s+('(?:[^']|'')*'|CURRENT_TIMESTAMP(?:\\(\\d+\\))?|NULL|-?\\d+(?:\\.\\d+)?)/i",
                        $attributes,
                        $default
                    );
                    $value = $default[1] ?? null;
                    if ($value !== null && str_starts_with($value, "'")) {
                        $value = str_replace("''", "'", substr($value, 1, -1));
                    } elseif (strtoupper($value ?? '') === 'NULL') {
                        $value = null;
                    }
                    $columns[$table . '.' . $column[1]] = [
                        self::columnType($column[2]),
                        !preg_match('/\bNOT NULL\b/i', $attributes),
                        self::defaultValue($value),
                    ];
                } elseif (
                    preg_match(
                        '/^(PRIMARY KEY|UNIQUE KEY `([^`]+)`|KEY `([^`]+)`)\s*\(([^()]*)\)$/i',
                        $definition,
                        $index
                    )
                ) {
                    $name = ($index[2] ?: $index[3]) ?: 'PRIMARY';
                    $indexes[$table . '.' . $name] = [
                        $index[3] === '',
                        array_map(
                            static fn(string $column): array => [$column, null, 'A'],
                            self::identifiers($index[4])
                        ),
                    ];
                } elseif (
                    preg_match(
                        '/^(?:CONSTRAINT `([^`]+)`\s+)?FOREIGN KEY\s*\(([^()]+)\)\s+REFERENCES\s+`([^`]+)`\s*\(([^()]+)\)(.*)$/is',
                        $definition,
                        $key
                    )
                ) {
                    $fields = self::identifiers($key[2]);
                    preg_match('/\bON DELETE\s+(CASCADE|SET NULL|NO ACTION|RESTRICT)/i', $key[5], $delete);
                    preg_match('/\bON UPDATE\s+(CASCADE|SET NULL|NO ACTION|RESTRICT)/i', $key[5], $update);
                    $foreign[$table . '.' . ($key[1] ?: implode(',', $fields))] = [
                        $table,
                        $fields,
                        $key[3],
                        self::identifiers($key[4]),
                        self::rule($delete[1] ?? 'RESTRICT'),
                        self::rule($update[1] ?? 'RESTRICT'),
                    ];
                } elseif ($check = self::checkDefinition($definition)) {
                    [$name, $clause, $enforced] = $check;
                    $checks[$table][$name] = [$clause, $enforced];
                } else {
                    throw new \RuntimeException("Unsupported schema definition in $table");
                }
            }
        }
        return [$columns, $indexes, $foreign, $checks];
    }
    private static function checkDefinition(string $definition): ?array
    {
        if (!preg_match('/^CONSTRAINT\s+`?(\w+)`?\s+CHECK\s*\((.+)\)(?:\s+(?:\/\*!\d+\s+)?(NOT\s+)?ENFORCED(?:\s*\*\/)?)?$/iD', $definition, $parts)) {
            return null;
        }
        // MySQL добавляет скобки к отдельным сравнениям. Убираем их только в простом AND.
        $clause = trim($parts[2]);
        $comparison = '`?[a-z_]\w*`?\s*(?:>=|<=|<>|[<>=])\s*-?\d+(?:\.\d+)?';
        $term = "(?:\(\s*$comparison\s*\)|$comparison)";
        $conjunction = "$term(?:\s+AND\s+$term)*";
        if (preg_match("/^(?:$conjunction|\(\s*$conjunction\s*\))$/iD", $clause)) {
            preg_match_all("/$comparison/i", $clause, $comparisons);
            $clause = implode(' AND ', array_map(
                static fn(string $part): string => strtolower(str_replace('`', '', preg_replace('/\s+/', '', $part))),
                $comparisons[0]
            ));
        }
        return [$parts[1], $clause, empty($parts[3])];
    }
    private static function identifiers(string $list): array
    {
        preg_match_all('/`([^`]+)`/', $list, $names);
        return $names[1];
    }
    private static function defaultValue(?string $value): ?string
    {
        return $value !== null && preg_match('/^CURRENT_TIMESTAMP(?:\(\d+\))?$/i', $value) ? strtoupper($value) : $value;
    }
    private static function columnType(string $value): string
    {
        return strncasecmp($value, 'enum(', 5) === 0 ? 'enum' . substr($value, 4) : strtolower($value);
    }
    private static function rule(string $value): string
    {
        $rule = strtoupper($value);
        return $rule === 'NO ACTION' ? 'RESTRICT' : $rule;
    }
}
