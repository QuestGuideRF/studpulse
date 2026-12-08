<?php

declare(strict_types=1);

namespace StudPulse\Database;

/**
 * Сверяет доступную серверную схему MySQL с требованиями приложения при диагностике установки.
 */
final class Schema
{
    public static function differences(): array
    {
        [$columns, $indexes, $foreign] = self::expected();
        $actualColumns = [];
        foreach (
            DB::all(
                'SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT
            FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()'
            ) as $column
        ) {
            $actualColumns[$column['TABLE_NAME'] . '.' . $column['COLUMN_NAME']] = [
                self::columnType($column['COLUMN_TYPE']),
                $column['IS_NULLABLE'] === 'YES',
                self::defaultValue($column['COLUMN_DEFAULT']),
            ];
        }

        $differences = [];
        foreach ($columns as $field => $definition) {
            if (!isset($actualColumns[$field])) {
                $differences[] = "$field (нет столбца)";
            } elseif ($actualColumns[$field] !== $definition) {
                [$type, $nullable, $default] = $definition;
                $null = $nullable ? 'NULL' : 'NOT NULL';
                $differences[] = "$field (ожидается $type $null, DEFAULT " . var_export($default, true) . ')';
            }
        }
        foreach (array_diff_key($actualColumns, $columns) as $field => $_) {
            $differences[] = "$field (лишнее поле)";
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
        $columns = $indexes = $foreign = [];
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
                } else {
                    throw new \RuntimeException("Unsupported schema definition in $table");
                }
            }
        }

        return [$columns, $indexes, $foreign];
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
