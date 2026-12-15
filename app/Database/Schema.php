<?php
declare(strict_types=1);
namespace StudPulse\Database;
/**
 * Сверяет доступную серверную схему MySQL с требованиями приложения при диагностике установки.
 */
final class Schema
{
    // Именованные архивы прежнего СтудМаркета, сохранённые при замене рабочих таблиц.
    private const ARCHIVES = [
        'legacy_market_contacts', 'legacy_market_listings', 'legacy_market_responses',
        'legacy_market_orders', 'legacy_market_order_events', 'legacy_market_files', 'market_order_archive',
    ];
    public static function differences(): array
    {
        $sql = file_get_contents(ROOT . '/database/schema.sql');
        if ($sql === false) throw new \RuntimeException('database/schema.sql is unreadable');
        [$expectedTables, $columns, $indexes, $foreign, $checks] = self::expected($sql);
        $actualTables = [];
        foreach (DB::all("SELECT t.TABLE_NAME,t.ENGINE,t.TABLE_COLLATION,c.CHARACTER_SET_NAME
            FROM information_schema.TABLES t LEFT JOIN information_schema.COLLATIONS c ON c.COLLATION_NAME=t.TABLE_COLLATION
            WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_TYPE='BASE TABLE'") as $table) {
            if (!in_array($table['TABLE_NAME'], self::ARCHIVES, true)) {
                $actualTables[$table['TABLE_NAME']] = [$table['ENGINE'], $table['CHARACTER_SET_NAME'], $table['TABLE_COLLATION']];
            }
        }
        $actualColumns = [];
        foreach (
            DB::all(
                "SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA,GENERATION_EXPRESSION,
                        CHARACTER_SET_NAME,COLLATION_NAME
                 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()"
            ) as $column
        ) {
            if (!isset($expectedTables[$column['TABLE_NAME']], $actualTables[$column['TABLE_NAME']])) {
                continue;
            }
            $actualColumns[$column['TABLE_NAME'] . '.' . $column['COLUMN_NAME']] = [
                self::columnType($column['COLUMN_TYPE']),
                $column['IS_NULLABLE'] === 'YES',
                self::columnDefault($column['COLUMN_DEFAULT'], $column['COLUMN_TYPE']),
                preg_match('/\b(VIRTUAL|STORED) GENERATED\b/', $column['EXTRA'], $generated)
                    ? [$generated[1], self::expression($column['GENERATION_EXPRESSION'], true)] : null,
                self::onUpdate($column['EXTRA']),
                $column['CHARACTER_SET_NAME'],
                $column['COLLATION_NAME'],
                str_contains($column['EXTRA'], 'auto_increment'),
            ];
        }
        $differences = self::triggerDifferences($sql);
        foreach ($expectedTables as $table => $definition) {
            if (!isset($actualTables[$table])) {
                $differences[] = self::difference($table, 'таблица', $definition, null);
                continue;
            }
            foreach (['движок', 'кодировка', 'collation'] as $i => $attribute) {
                if ($definition[$i] !== $actualTables[$table][$i]) {
                    $differences[] = self::difference($table, $attribute, $definition[$i], $actualTables[$table][$i]);
                }
            }
        }
        foreach (array_diff_key($actualTables, $expectedTables) as $table => $definition) {
            $differences[] = self::difference($table, 'лишняя таблица', null, $definition);
        }
        foreach ($columns as $field => $definition) {
            $table = strstr($field, '.', true);
            if (!isset($actualTables[$table])) continue;
            if (!isset($actualColumns[$field])) {
                $differences[] = self::difference($field, 'столбец', $definition, null);
                continue;
            }
            foreach (['тип', 'допустимость NULL', 'DEFAULT', 'вычисляемый столбец', 'ON UPDATE', 'кодировка', 'collation', 'AUTO_INCREMENT'] as $i => $attribute) {
                if ($definition[$i] !== $actualColumns[$field][$i]) {
                    $differences[] = self::difference($field, $attribute, $definition[$i], $actualColumns[$field][$i]);
                }
            }
        }
        foreach (array_diff_key($actualColumns, $columns) as $field => $definition) {
            $differences[] = self::difference($field, 'лишний столбец', null, $definition);
        }
        $actualIndexes = [];
        foreach (
            DB::all(
                'SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SUB_PART, COLLATION, INDEX_TYPE, IS_VISIBLE, EXPRESSION
            FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()
            ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX'
            ) as $index
        ) {
            if (!isset($expectedTables[$index['TABLE_NAME']])) continue;
            $key = $index['TABLE_NAME'] . '.' . $index['INDEX_NAME'];
            $actualIndexes[$key]['attributes'] = [!(int) $index['NON_UNIQUE'], $index['INDEX_TYPE'], $index['IS_VISIBLE'] === 'YES'];
            $actualIndexes[$key]['parts'][] = [
                $index['COLUMN_NAME'],
                $index['SUB_PART'] === null ? null : (int) $index['SUB_PART'],
                $index['COLLATION'],
                $index['EXPRESSION'] === null ? null : self::expression($index['EXPRESSION'], true),
            ];
        }
        foreach ($indexes as $key => $definition) {
            if (!isset($actualTables[strstr($key, '.', true)])) continue;
            if (!isset($actualIndexes[$key])) {
                $differences[] = self::difference($key, 'индекс', $definition, null);
            } elseif ($actualIndexes[$key] !== $definition) {
                $differences[] = self::difference($key, 'определение индекса', $definition, $actualIndexes[$key]);
            }
        }
        $actualForeign = [];
        foreach (
            DB::all(
                'SELECT k.TABLE_NAME,k.CONSTRAINT_NAME,k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,
                IF(k.REFERENCED_TABLE_SCHEMA=DATABASE(),NULL,k.REFERENCED_TABLE_SCHEMA) AS EXTERNAL_SCHEMA,
                k.REFERENCED_COLUMN_NAME,r.DELETE_RULE,r.UPDATE_RULE
            FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
              ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
            WHERE k.TABLE_SCHEMA=DATABASE()
            ORDER BY k.TABLE_NAME,k.CONSTRAINT_NAME,k.ORDINAL_POSITION'
            ) as $key
        ) {
            if (!isset($expectedTables[$key['TABLE_NAME']])) continue;
            $name = $key['TABLE_NAME'] . '.' . $key['CONSTRAINT_NAME'];
            $actualForeign[$name][0] = $key['TABLE_NAME'];
            $actualForeign[$name][1][] = $key['COLUMN_NAME'];
            $actualForeign[$name][2] = $key['REFERENCED_TABLE_NAME'];
            $actualForeign[$name][3][] = $key['REFERENCED_COLUMN_NAME'];
            $actualForeign[$name][4] = self::rule($key['DELETE_RULE']);
            $actualForeign[$name][5] = self::rule($key['UPDATE_RULE']);
            $actualForeign[$name][6] = $key['EXTERNAL_SCHEMA'];
        }
        array_push($differences, ...self::compareConstraints($actualTables, $foreign, $actualForeign, 'внешний ключ', '_ibfk_'));
        foreach (array_diff_key($actualIndexes, $indexes) as $key => $index) {
            $fk = $actualForeign[$key] ?? null;
            if (!$fk) {
                [$table, $name] = explode('.', $key, 2);
                foreach ($actualForeign as $foreignKey => $definition) {
                    if ($definition[0] === $table && $definition[1][0] === $name
                        && preg_match('/^' . preg_quote($table . '.' . $table . '_ibfk_', '/') . '\d+$/D', $foreignKey)
                        && in_array($definition, $foreign, true)) {
                        $fk = $definition;
                        break;
                    }
                }
            }
            // Имя не считается достаточным: сверяем согласованный FK и единственный покрывающий индекс.
            $implicit = $fk && in_array($fk, $foreign, true)
                && $index['attributes'] === [false, 'BTREE', true]
                && $index['parts'] === array_map(static fn(string $column): array => [$column, null, 'A', null], $fk[1]);
            if ($implicit) {
                foreach ($actualIndexes as $otherKey => $other) {
                    if ($otherKey !== $key && str_starts_with($otherKey, $fk[0] . '.')
                        && $other['attributes'][1] === 'BTREE' && $other['attributes'][2]
                        && array_slice($other['parts'], 0, count($fk[1])) === $index['parts']) {
                        $implicit = false;
                        break;
                    }
                }
            }
            if (!$implicit) $differences[] = self::difference($key, 'лишний индекс', null, $index);
        }
        $actualChecks = [];
        foreach (DB::all("SELECT t.TABLE_NAME,t.CONSTRAINT_NAME,t.ENFORCED,c.CHECK_CLAUSE
            FROM information_schema.TABLE_CONSTRAINTS t LEFT JOIN information_schema.CHECK_CONSTRAINTS c
              ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME
            WHERE t.TABLE_SCHEMA=DATABASE() AND t.CONSTRAINT_TYPE='CHECK'") as $check) {
            if (!isset($expectedTables[$check['TABLE_NAME']])) continue;
            if ($check['CHECK_CLAUSE'] === null) throw new \RuntimeException('MySQL CHECK metadata is incomplete');
            $actualChecks[$check['TABLE_NAME'].'.'.$check['CONSTRAINT_NAME']] = [
                $check['TABLE_NAME'], self::expression($check['CHECK_CLAUSE']), $check['ENFORCED'] === 'YES',
            ];
        }
        array_push($differences, ...self::compareConstraints($actualTables, $checks, $actualChecks, 'CHECK', '_chk_'));
        return $differences;
    }
    private static function difference(string $object, string $attribute, mixed $expected, mixed $actual): string
    {
        $format = static fn(mixed $value): string => json_encode($value, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
        return "$object ($attribute) — ожидается " . $format($expected) . ', фактически ' . $format($actual);
    }
    private static function compareConstraints(array $tables, array $expected, array $actual, string $kind, string $suffix): array
    {
        $differences = [];
        foreach ($expected as $name => $definition) {
            if (!isset($tables[$definition[0]])) continue;
            if (isset($actual[$name])) {
                if ($actual[$name] !== $definition) {
                    $differences[] = self::difference($name, $kind, $definition, $actual[$name]);
                }
                unset($actual[$name]);
                continue;
            }
            $pattern = '/^' . preg_quote($definition[0].'.'.$definition[0].$suffix, '/') . '\d+$/D';
            foreach ($actual as $key => $candidate) {
                if ($candidate === $definition && preg_match($pattern, $key)) {
                    unset($actual[$key]);
                    continue 2;
                }
            }
            $differences[] = self::difference($name, $kind, $definition, null);
        }
        foreach ($actual as $name => $definition) {
            $differences[] = self::difference($name, "лишний $kind", null, $definition);
        }
        return $differences;
    }
    private static function triggerDifferences(string $sql): array
    {
        preg_match_all('/^CREATE\s+TRIGGER\s+\x60?(\w+)\x60?\s+(BEFORE|AFTER)\s+(UPDATE|DELETE|INSERT)\s+ON\s+\x60?(\w+)\x60?'
            . '\s+FOR\s+EACH\s+ROW\s+(?:(FOLLOWS|PRECEDES)\s+\x60?(\w+)\x60?\s+)?([^\r\n]+);\h*\r?$/im',
            $sql, $expected, PREG_SET_ORDER);
        if (preg_match_all('/^CREATE\s+TRIGGER\b/im', $sql) !== count($expected)) {
            throw new \RuntimeException('Unsupported trigger definition in database/schema.sql');
        }
        $actual=array_column(DB::all('SELECT TRIGGER_NAME,ACTION_TIMING,EVENT_MANIPULATION,EVENT_OBJECT_TABLE,ACTION_STATEMENT,SQL_MODE,ACTION_ORDER
            FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()'),null,'TRIGGER_NAME');
        $differences=[];
        $orders = [];
        foreach ($expected as [, $name, $timing, $event, $table, $placement, $relative]) {
            $group = $table.'.'.strtoupper($timing.'.'.$event);
            $order = $orders[$group] ?? [];
            if ($placement !== '') {
                $position = array_search($relative, $order, true);
                if ($position === false) throw new \RuntimeException("Unknown trigger order for $name");
                array_splice($order, $position + (int)(strtoupper($placement) === 'FOLLOWS'), 0, [$name]);
            } else {
                $order[] = $name;
            }
            $orders[$group] = $order;
        }
        foreach ($expected as [, $name, $timing, $event, $table, , , $body]) {
            $trigger=$actual[$name]??null;
            $order = array_search($name, $orders[$table.'.'.strtoupper($timing.'.'.$event)], true) + 1;
            $expectedDefinition=[$table,strtoupper($timing),strtoupper($event),$order,$body];
            $actualDefinition=$trigger?[$trigger['EVENT_OBJECT_TABLE'],$trigger['ACTION_TIMING'],$trigger['EVENT_MANIPULATION'],
                (int)$trigger['ACTION_ORDER'],$trigger['ACTION_STATEMENT']]:null;
            if (!$trigger || array_slice($actualDefinition,0,4)!==array_slice($expectedDefinition,0,4)
                || self::expression(rtrim(trim($trigger['ACTION_STATEMENT']),';'))!==self::expression($body)) {
                $differences[]=self::difference($name,'триггер',$expectedDefinition,$actualDefinition);
            }
            // The order trigger's NULL assignment is rejected by the non-null price column;
            // the enforced price CHECK is verified separately and also constrains UPDATE IGNORE.
            if ($trigger && preg_match('/\b(?:ANSI_QUOTES|NO_BACKSLASH_ESCAPES|PIPES_AS_CONCAT|PAD_CHAR_TO_FULL_LENGTH)\b/',$trigger['SQL_MODE'])) {
                $differences[]=self::difference($name,'режим SQL триггера','режим эталона',$trigger['SQL_MODE']);
            }
            unset($actual[$name]);
        }
        foreach ($actual as $name=>$trigger) {
            if (!in_array($trigger['EVENT_OBJECT_TABLE'],self::ARCHIVES,true)) {
                $differences[]=self::difference($name,'лишний триггер',null,$trigger);
            }
        }
        return $differences;
    }
    private static function expected(string $sql): array
    {
        $parsed = preg_match_all('/^CREATE TABLE `([^`]+)` \(\R(.*?)^\) ENGINE=(\w+) DEFAULT CHARSET=(\w+) COLLATE=(\w+);/ms', $sql, $tables, PREG_SET_ORDER);
        if (!$parsed || preg_match_all('/^CREATE TABLE\b/im', $sql) !== $parsed) {
            throw new \RuntimeException('Unsupported table definition in database/schema.sql');
        }
        preg_match_all('/^ALTER TABLE `([^`]+)`\R(.*?);/ms', $sql, $alterations, PREG_SET_ORDER);
        $expectedTables = [];
        foreach ($tables as [, $table, , $engine, $charset, $collation]) {
            $expectedTables[$table] = [$engine,$charset,$collation];
        }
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
                    $attributes = self::generation($column[3], $generation);
                    $charset = $collation = null;
                    if (preg_match('/^(?:char\b|varchar\b|(?:tiny|medium|long)?text\b|enum\b|set\b)/i', $column[2])) {
                        preg_match('/\bCHARACTER SET\s+(\w+)/i', $attributes, $encoding);
                        preg_match('/\bCOLLATE\s+(\w+)/i', $attributes, $sorting);
                        $charset = $encoding[1] ?? ($sorting ? strstr($sorting[1], '_', true) : $expectedTables[$table][1]);
                        $collation = $sorting[1] ?? $expectedTables[$table][2];
                        if ($charset !== $expectedTables[$table][1] && !$sorting) {
                            throw new \RuntimeException("Missing reference collation for $table.".$column[1]);
                        }
                    }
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
                        self::columnDefault($value, $column[2]),
                        $generation,
                        self::onUpdate($attributes),
                        $charset,
                        $collation,
                        (bool) preg_match('/\bAUTO_INCREMENT\b/i',$attributes),
                    ];
                } elseif ($index = self::indexDefinition($definition)) {
                    [$name, $attributes, $parts] = $index;
                    $indexes[$table . '.' . $name] = ['attributes' => $attributes, 'parts' => $parts];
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
                        null,
                    ];
                } elseif ($check = self::checkDefinition($definition)) {
                    [$name, $clause, $enforced] = $check;
                    $checks[$table.'.'.$name] = [$table, $clause, $enforced];
                } else {
                    throw new \RuntimeException("Unsupported schema definition in $table");
                }
            }
        }
        return [$expectedTables, $columns, $indexes, $foreign, $checks];
    }
    private static function generation(string $attributes, ?array &$generation): string
    {
        $generation = null;
        if (preg_match('/^(.*?)\s+(?:GENERATED\s+ALWAYS\s+)?AS\s*\((.+)\)(?:\s+(VIRTUAL|STORED))?(.*)$/isD', $attributes, $match)) {
            $generation = [strtoupper($match[3] ?: 'VIRTUAL'), self::expression($match[2])];
            return $match[1] . $match[4];
        }
        return $attributes;
    }
    private static function indexDefinition(string $definition): ?array
    {
        if (!preg_match('/^(?:(PRIMARY)\s+KEY|(?:(UNIQUE|FULLTEXT|SPATIAL)\s+)?(?:KEY|INDEX)\s+' .
            '\x60([^\x60]+)\x60)(?:\s+USING\s+(BTREE|HASH))?\s*\((.*)\)' .
            '(?:\s+USING\s+(BTREE|HASH))?(?:\s+(VISIBLE|INVISIBLE))?$/iD', $definition, $match)) {
            return null;
        }
        [, $primary, $kind, $name, $using, $list] = array_pad($match, 6, '');
        $kind = strtoupper($kind);
        $type = strtoupper($using ?: ($match[6] ?? '')) ?: match ($kind) {
            'FULLTEXT' => 'FULLTEXT', 'SPATIAL' => 'RTREE', default => 'BTREE',
        };
        $direction = $type === 'BTREE' ? 'A' : null;
        $pattern = '/\G\s*(\x60([^\x60]+)\x60(?:\s*\(\s*(\d+)\s*\))?|' .
            '(?<expression>\((?:' . self::sqlTokenPattern() . '|(?&expression)|[^()\x60\x27\x22]+)*\)))\s*(ASC|DESC)?\s*(,|$)/ix';
        $parts = [];
        $offset = 0;
        while ($offset < strlen($list)) {
            if (!preg_match($pattern, $list, $part, PREG_UNMATCHED_AS_NULL, $offset)) {
                throw new \RuntimeException("Unsupported key part in $name");
            }
            $parts[] = [
                $part[2],
                $part[3] === null ? null : (int) $part[3],
                $part[5] ? strtoupper($part[5])[0] : $direction,
                $part['expression'] === null ? null : self::expression($part['expression']),
            ];
            $offset += strlen($part[0]);
        }
        return [$primary ? 'PRIMARY' : $name, [$primary !== '' || $kind === 'UNIQUE', $type, strtoupper($match[7] ?? '') !== 'INVISIBLE'], $parts];
    }
    private static function sqlTokenPattern(): string
    {
        return <<<'REGEX'
            \x60(?:\x60\x60|[^\x60])*\x60 | '(?:''|\\.|[^'\\])*' | "(?:""|\\.|[^"\\])*"
            REGEX;
    }
    private static function expression(string $value, bool $metadata = false): array
    {
        if ($metadata) {
            // INFORMATION_SCHEMA экранирует уже сериализованное SQL-выражение ещё одним слоем.
            $value = strtr($value, ["\\'" => "'", "\\\\" => "\\", '\\"' => '"', '\n' => "\n", '\r' => "\r",
                '\0' => "\0", '\Z' => "\x1a"]);
        }
        $pattern = '/' . self::sqlTokenPattern() .
            ' | [a-z_$][a-z0-9_$]* | (?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)? | <=>|->>|->|<<|>>|<=|>=|<>|!=|<|>|\|\||&&|[^\s]/ixs';
        preg_match_all($pattern, $value, $matches);
        $tokens = [];
        foreach ($matches[0] as $word) {
            if ($word[0] === "'" || $word[0] === '"') {
                $prefix = end($tokens);
                if (is_string($prefix) && preg_match('/^(?:_[a-z0-9_]+|[bnx])$/D', $prefix)) {
                    array_pop($tokens);
                } else {
                    $prefix = '_utf8mb4';
                }
                $content = preg_replace_callback('/\\\\(.)|(' . $word[0] . $word[0] . ')/s',
                    static fn(array $escape): string => isset($escape[2]) ? $escape[2][0] : match ($escape[1]) {
                        '0' => "\0", 'b' => "\x08", 'n' => "\n", 'r' => "\r", 't' => "\t", 'Z' => "\x1a",
                        '%', '_' => '\\' . $escape[1],
                        default => $escape[1],
                    }, substr($word, 1, -1));
                $tokens[] = 'literal:' . $prefix . ':' . bin2hex($content);
            } elseif ($word[0] === chr(96)) {
                $name = strtolower(str_replace(str_repeat(chr(96), 2), chr(96), substr($word, 1, -1)));
                $tokens[] = preg_match('/^[a-z_$][a-z0-9_$]*$/D', $name)
                    && !in_array($name, ['null', 'true', 'false', 'default', 'and', 'or', 'xor', 'not', 'is', 'div', 'mod',
                        'case', 'when', 'then', 'else', 'end', 'between', 'like', 'in', 'collate', 'interval',
                        'current_timestamp', 'current_date', 'current_time', 'localtime', 'localtimestamp'], true) ? $name : $word;
            } else {
                $tokens[] = $word === '!=' ? '<>' : strtolower($word);
            }
        }
        $position = 0;
        return self::expressionList(self::groups($tokens, $position));
    }
    private static function groups(array $tokens, int &$position): array
    {
        $group = [];
        while (isset($tokens[$position])) {
            $token = $tokens[$position++];
            if ($token === ')') break;
            $group[] = $token === '(' ? self::groups($tokens, $position) : $token;
        }
        return $group;
    }
    private static function expressionList(array $tokens): array
    {
        $parts = $part = [];
        foreach ($tokens as $token) {
            if ($token === ',') {
                $parts[] = self::expressionPart($part);
                $part = [];
            } else {
                $part[] = $token;
            }
        }
        $parts[] = self::expressionPart($part);
        return $parts;
    }
    private static function expressionPart(array $tokens): array
    {
        if (count($tokens) === 1 && is_array($tokens[0])) {
            $list = self::expressionList($tokens[0]);
            return count($list) === 1 ? $list[0] : ['tuple', $list];
        }
        // В обычных бинарных выражениях скобки MySQL отражают приоритет операций.
        // Для прочего синтаксиса сохраняем структуру вложенных групп.
        $precedence = [
            'or'=>1, 'xor'=>2, 'and'=>3, '&&'=>3, '='=>4, '<=>'=>4, '<>'=>4, '<'=>4, '>'=>4, '<='=>4, '>='=>4,
            '|'=>5, '&'=>6, '<<'=>7, '>>'=>7, '+'=>8, '-'=>8, '*'=>9, '/'=>9, '%'=>9, 'div'=>9, 'mod'=>9, '^'=>10,
        ];
        $split = null;
        $lowest = PHP_INT_MAX;
        $operand = $valid = true;
        foreach ($tokens as $i => $token) {
            if ($operand) {
                if (!is_array($token) && (isset($precedence[$token])
                    || !preg_match('/^(?:[a-z_$][a-z0-9_$]*|\x60[^\x60]+\x60|[\d.][\da-z.+-]*|literal:\w+:[a-f0-9]*)$/D', $token))) {
                    $valid = false;
                    break;
                }
                $operand = false;
                continue;
            }
            if (is_array($token) && is_string($tokens[$i - 1]) && preg_match('/^[a-z_$][a-z0-9_$]*$/D', $tokens[$i - 1])) continue;
            if (!is_string($token) || !isset($precedence[$token])) {
                $valid = false;
                break;
            }
            if ($precedence[$token] <= $lowest) {
                $lowest = $precedence[$token];
                $split = $i;
            }
            $operand = true;
        }
        if ($split !== null && !$operand && $valid) {
            return ['binary', $tokens[$split], self::expressionPart(array_slice($tokens, 0, $split)),
                self::expressionPart(array_slice($tokens, $split + 1))];
        }
        return array_map(static fn($token) => is_array($token) ? self::expressionList($token) : $token, $tokens);
    }
    private static function checkDefinition(string $definition): ?array
    {
        if (!preg_match('/^CONSTRAINT\s+`?(\w+)`?\s+CHECK\s*\((.+)\)(?:\s+(?:\/\*!\d+\s+)?(NOT\s+)?ENFORCED(?:\s*\*\/)?)?$/iD', $definition, $parts)) {
            return null;
        }
        return [$parts[1], self::expression($parts[2]), empty($parts[3])];
    }
    private static function identifiers(string $list): array
    {
        preg_match_all('/`([^`]+)`/', $list, $names);
        return $names[1];
    }
    private static function defaultValue(?string $value): ?string
    {
        if ($value !== null && preg_match('/^CURRENT_TIMESTAMP(?:\((\d*)\))?$/iD', $value, $timestamp)) {
            $precision = (int) ($timestamp[1] ?? 0);
            return $precision ? "CURRENT_TIMESTAMP($precision)" : 'CURRENT_TIMESTAMP';
        }
        return $value;
    }
    private static function columnDefault(?string $value, string $type): ?string
    {
        return preg_match('/^(?:datetime|timestamp)\b/i', $type) ? self::defaultValue($value) : $value;
    }
    private static function onUpdate(string $attributes): ?string
    {
        return preg_match('/\bON UPDATE\s+(CURRENT_TIMESTAMP(?:\s*\(\s*\d*\s*\))?)/i', $attributes, $value)
            ? self::defaultValue(preg_replace('/\s+/', '', $value[1])) : null;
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
