<?php

declare(strict_types=1);

namespace AstraGrid;

use InvalidArgumentException;
use LogicException;
use mysqli;
use mysqli_result;
use RuntimeException;

/** Executes only the display query defined by the host. No browser-supplied SQL. */
final class ReadQuery
{
    private readonly string $ordered;
    private readonly string $countSql;
    private readonly array $values;
    private readonly array $countValues;
    private readonly string $source;
    private readonly array $bindings;
    private readonly string $where;
    private readonly bool $report;
    private ?array $fields = null;

    public function __construct(
        private readonly mysqli $db,
        string $sql,
        array $values,
        private readonly string $key,
        array $search = [],
        ?array $sort = null,
        array $hidden = [],
        private readonly array $labels = [],
    ) {
        $sql = trim($sql);
        if (str_ends_with($sql, ';')) {
            $sql = rtrim(substr($sql, 0, -1));
        }
        [$order, $orderParameters, $this->report] = self::outerOrder($sql);
        // Drop only the outer sort and its parameters for counts and interactive ordering.
        $this->source = $source = $order === null ? $sql : substr($sql, 0, $order);
        $this->bindings = $bindings = $orderParameters ? array_slice($values, 0, -$orderParameters) : $values;
        $tie = self::identifier($key);
        $ordered = $sql . ($order !== null ? "\n, " : "\nORDER BY ") . $tie;

        $where = '';
        $prefixes = [];
        $sortValues = [];
        if ($search || $sort !== null) {
            $fields = array_diff_key(array_column($this->metadata(), 'type', 'name'), $hidden);
            foreach ($labels as $name => $mapped) {
                if ($mapped && isset($fields[$name]) && in_array($fields[$name], [MYSQLI_TYPE_FLOAT, MYSQLI_TYPE_DOUBLE], true)) {
                    throw new LogicException('Use a stable text SQL alias for labels on FLOAT or DOUBLE fields.');
                }
            }
            [$where, $prefixes] = self::conditions($search, $fields, $labels);
            if ($sort !== null) {
                $field = $sort['field'] ?? null;
                $direction = $sort['direction'] ?? null;
                if (!is_string($field) || !isset($fields[$field]) || !in_array($direction, ['asc', 'desc'], true)) {
                    throw new InvalidArgumentException('Invalid sort column or direction.');
                }
                $by = self::displayValue($field, $labels, $sortValues) . ' ' . strtoupper($direction);
                if ($field !== $key || !empty($labels[$field])) {
                    $by .= ', ' . $tie;
                }
                $ordered = "SELECT * FROM (\n$source\n) AS grid_rows$where\nORDER BY $by";
                $values = $bindings;
            } elseif ($where !== '') {
                // A single derived source preserves its ORDER BY in MySQL, even on an
                // unselected expression. Keep the outer SELECT free of grouping or ordering.
                $ordered = "SELECT * FROM (\n$ordered\n) AS grid_rows$where";
            }
        }

        $this->ordered = $ordered;
        $this->where = $where;
        $this->values = array_merge($values, $prefixes, $sortValues);
        $this->countSql = "SELECT COUNT(*) FROM (\n$source\n) AS grid_rows$where";
        $this->countValues = array_merge($bindings, $prefixes);
    }

    public static function identifier(string $name): string
    {
        return '`' . str_replace('`', '``', $name) . '`';
    }

    /** Resolve names from the host SELECT without running it or trusting browser metadata. */
    private function metadata(): array
    {
        if ($this->fields !== null) {
            return $this->fields;
        }
        $statement = $this->db->prepare($this->source . "\nLIMIT 0");
        $metadata = $statement->result_metadata();
        $fields = [];
        $folded = [];
        foreach ($metadata->fetch_fields() as $field) {
            $name = $field->name;
            $lower = strtolower($name);
            if (isset($fields[$name]) || isset($folded[$lower])) {
                throw new LogicException('Expected distinct field names.');
            }
            $fields[$name] = $field;
            $folded[$lower] = true;
        }
        return $this->fields = $fields;
    }

    public function writeFields(): array
    {
        if ($this->report) {
            throw new LogicException('Grouped and combined results are read-only.');
        }
        return $this->metadata();
    }

    /** Recheck the original authorized result and lock the target in the same statement. */
    public function lockRecord(string $table, string $key, string $id): bool
    {
        $field = self::identifier($this->key);
        $sql = "SELECT target.$key FROM $table AS target
                JOIN (\n$this->source\n) AS allowed ON allowed.$field = target.$key
                WHERE target.$key = ? LIMIT 2 FOR UPDATE";
        return $this->execute($sql, [...$this->bindings, $id])->num_rows === 1;
    }

    public function contains(string $id, bool $filtered): bool
    {
        $where = $filtered ? $this->where : '';
        $values = $filtered ? $this->countValues : $this->bindings;
        $where .= ($where === '' ? ' WHERE ' : ' AND ') . self::identifier($this->key) . ' = ?';
        $sql = "SELECT 1 FROM (\n$this->source\n) AS grid_rows$where LIMIT 1";
        return $this->execute($sql, [...$values, $id])->num_rows === 1;
    }

    /** Only on explicit View record. Stream one key at a time in the actual display order. */
    public function pageOf(string $id, int $size): ?int
    {
        if (!$size) {
            return 1;
        }
        $key = self::identifier($this->key);
        $statement = $this->db->prepare("SELECT $key FROM (\n$this->ordered\n) AS grid_rows");
        $statement->execute($this->values);
        $statement->bind_result($value);
        $index = 0;
        while ($statement->fetch()) {
            if ((string) $value === $id) {
                return intdiv($index, $size) + 1;
            }
            ++$index;
        }
        return null;
    }

    /** Match codes exactly as JavaScript does. Compare the resulting text using the connection's collation. */
    private static function displayValue(string $name, array $labels, array &$values): string
    {
        $field = self::identifier($name);
        if (empty($labels[$name])) {
            return $field;
        }
        $text = "CAST($field AS CHAR)";
        $expression = "CASE CAST($text AS BINARY)";
        foreach ($labels[$name] as $code => $label) {
            $expression .= ' WHEN CAST(? AS BINARY) THEN ?';
            array_push($values, (string) $code, $label);
        }
        return "$expression ELSE $text END";
    }

    private static function conditions(array $search, array $fields, array $labels): array
    {
        $conditions = [];
        $values = [];
        foreach ($search as $name => $prefix) {
            if (!isset($fields[$name]) || !is_string($prefix)) {
                throw new InvalidArgumentException('Invalid search field or value.');
            }
            if ($prefix === '') {
                continue;
            }
            $field = self::displayValue((string) $name, $labels, $values);
            $type = $fields[$name];
            if (empty($labels[$name]) && in_array($type, [MYSQLI_TYPE_DATE, MYSQLI_TYPE_DATETIME, MYSQLI_TYPE_TIMESTAMP], true)) {
                $range = self::dateRange($prefix);
                if ($range !== null) {
                    $conditions[] = "($field >= ? AND $field < ?)";
                    array_push($values, ...$range);
                    continue;
                }
            }
            $conditions[] = "$field LIKE ? ESCAPE '!'";
            $values[] = strtr($prefix, ['!' => '!!', '%' => '!%', '_' => '!_']) . '%';
        }
        return [$conditions ? "\nWHERE " . implode(' AND ', $conditions) : '', $values];
    }

    /** Use an indexable range for a whole year, month or day. Partial input still uses LIKE. */
    private static function dateRange(string $prefix): ?array
    {
        if (!preg_match('/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/D', $prefix, $parts)) {
            return null;
        }
        $year = (int) $parts[1];
        $month = (int) ($parts[2] ?? 1);
        $day = (int) ($parts[3] ?? 1);
        if ($year < 1000 || $year >= 9999 || !checkdate($month, $day, $year)) {
            return null;
        }
        $start = new \DateTimeImmutable("$year-$month-$day", new \DateTimeZone('UTC'));
        $interval = [4 => '+1 year', 7 => '+1 month', 10 => '+1 day'][strlen($prefix)];
        return [$start->format('Y-m-d'), $start->modify($interval)->format('Y-m-d')];
    }

    public function total(): int
    {
        return (int) $this->execute($this->countSql, $this->countValues)->fetch_row()[0];
    }

    /** Locate top-level clauses only. Ignore quoted text, comments and nested SELECTs. */
    private static function outerOrder(string $sql): array
    {
        $pattern = <<<'REGEX'
        ~'(?:[^'\\]++|\\.|'')*'|"(?:[^"\\]++|\\.|"")*"|`(?:[^`]++|``)*`|/\*.*?\*/|(?:--(?=\s)|\#)[^\n]*|[();?]|[\w$]+~s
        REGEX;
        if (preg_match_all($pattern, $sql, $matches, PREG_OFFSET_CAPTURE) === false) {
            throw new InvalidArgumentException('Unable to inspect query.');
        }
        $depth = 0;
        $previous = null;
        $order = null;
        $orderParameters = 0;
        $select = false;
        $report = false;
        foreach ($matches[0] as [$token, $offset]) {
            if ($token === '?' && $order !== null) {
                ++$orderParameters;
            }
            if (str_starts_with($token, '/*!')) {
                throw new InvalidArgumentException('Executable SQL comments are unsupported.');
            }
            if (str_starts_with($token, '/*') || str_starts_with($token, '--') || $token[0] === '#') {
                continue;
            }
            if ($token === '(') {
                ++$depth;
            } elseif ($token === ')') {
                --$depth;
            } elseif ($depth === 0) {
                $word = strtoupper($token);
                if (in_array($word, ['GROUP', 'HAVING', 'UNION', 'INTERSECT', 'EXCEPT'], true)) {
                    $report = true;
                }
                if (($previous === null && !in_array($word, ['SELECT', 'WITH'], true))
                    || (!$select && in_array($word, ['UPDATE', 'DELETE', 'INSERT', 'REPLACE'], true))
                    || in_array($word, [';', 'INTO', 'LIMIT', 'FOR', 'LOCK'], true)) {
                    throw new InvalidArgumentException('Expected one read-only query without outer pagination.');
                }
                if ($word === 'SELECT') {
                    $select = true;
                }
                if ($word === 'BY' && $previous === 'ORDER') {
                    $order = $previousOffset;
                }
                $previous = $word;
                $previousOffset = $offset;
            }
        }
        if (!$select || $depth !== 0) {
            throw new InvalidArgumentException('Expected a SELECT query.');
        }
        return [$order, $orderParameters, $report];
    }

    private function execute(string $sql, array $values): mysqli_result
    {
        $result = $this->db->execute_query($sql, $values);
        if (!$result instanceof mysqli_result) {
            throw new RuntimeException($this->db->error ?: 'Expected a result set.');
        }
        return $result;
    }

    public function result(int $size = 0, int $offset = 0): mysqli_result
    {
        $limit = $size > 0 ? "\nLIMIT $size OFFSET $offset" : '';
        $result = $this->execute($this->ordered . $limit, $this->values);
        $metadata = $result->fetch_fields();
        $fields = array_map(static fn ($field): string => (string) $field->name, $metadata);
        if (!in_array($this->key, $fields, true) || count(array_unique(array_map('strtolower', $fields))) !== count($fields)) {
            throw new LogicException('Expected distinct field names and the row key.');
        }
        foreach ($metadata as $field) {
            if (!empty($this->labels[$field->name]) && in_array($field->type, [MYSQLI_TYPE_FLOAT, MYSQLI_TYPE_DOUBLE], true)) {
                throw new LogicException('Use a stable text SQL alias for labels on FLOAT or DOUBLE fields.');
            }
        }
        return $result;
    }

    public function page(int $page, int $size, bool $count): array
    {
        if ($size < 0 || $page < 1 || $page > intdiv(PHP_INT_MAX, max($size, 1))) {
            throw new InvalidArgumentException('Invalid page.');
        }
        if ($size === 0) {
            $page = 1;
        }
        $offset = ($page - 1) * $size;
        $result = $this->result($size, $offset);
        $fields = array_map(static fn ($field): string => (string) $field->name, $result->fetch_fields());
        // A short, nonempty final page establishes the total without a second query.
        $total = null;
        if ($size === 0 || ($result->num_rows < $size && ($page === 1 || $result->num_rows > 0))) {
            $total = $offset + $result->num_rows;
        } elseif ($count || !$result->num_rows) {
            $total = $this->total();
            if ($page > 1 && $offset >= $total) {
                $page = max(1, (int) ceil($total / $size));
                $offset = ($page - 1) * $size;
                $result = $this->result($size, $offset);
            }
        }
        $rows = $result->fetch_all(MYSQLI_ASSOC);
        $seen = [];
        foreach ($rows as $row) {
            $value = $row[$this->key];
            $identity = match (true) {
                is_float($value) => 'f:' . bin2hex(pack('E', $value == 0.0 ? 0.0 : $value)),
                is_int($value) => 'i:' . $value,
                default => 's:' . (string) $value,
            };
            if ($value === null || isset($seen[$identity])) {
                throw new LogicException('Expected a unique, non-null row key.');
            }
            $seen[$identity] = true;
        }
        return compact('fields', 'rows', 'page', 'total');
    }
}
