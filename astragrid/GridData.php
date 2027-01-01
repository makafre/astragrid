<?php

declare(strict_types=1);

namespace AstraGrid;

use InvalidArgumentException;
use LogicException;
use mysqli;
use Throwable;

require_once __DIR__ . '/ReadQuery.php';

/** @internal Invalid settings for one grid; host setup failures stay separate. */
final class DefinitionException extends LogicException
{
}

/** @internal One grid definition, independent of the host page and the connection. */
final class GridData
{
    public static bool $debug = false;
    private static mysqli $db;
    private const int JSON = JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE;
    private const int HTML_JSON = self::JSON | JSON_HEX_TAG | JSON_HEX_AMP;
    private const int MAX_INSTANCES = 64;
    private const int MAX_BYTES = 1048576;

    public function __construct(
        public readonly string $sql,
        public readonly string $key,
        public readonly string $name,
        public readonly array $values,
        public readonly string $language,
        public array $layout,
        public array $columns = [],
        public array $labels = [],
        public array $added = [],
        public array $hidden = [],
        public ?string $onLoad = null,
        public array $formats = [],
        public array $inputs = [],
        public ?string $pdfRepeat = null,
        public ?array $writes = null,
    ) {
    }

    public static function boot(): void
    {
        if (!is_file(__DIR__ . '/config.php')) {
            throw new LogicException('Copy config.sample.php to config.php and return a mysqli connection.');
        }
        // The site can start its own session or end the request before grid data is read.
        $connection = require __DIR__ . '/config.php';
        if (!$connection instanceof mysqli) {
            throw new LogicException('AstraGrid config.php must return a mysqli connection.');
        }
        self::$db = $connection;
        if (session_status() !== PHP_SESSION_ACTIVE && (headers_sent() || !session_start())) {
            throw new LogicException('Load AstraGrid before sending HTML. A PHP session is required.');
        }
        if (!headers_sent()) {
            header('Cache-Control: private, no-store');
        }
    }

    public function remember(): string
    {
        if (session_status() !== PHP_SESSION_ACTIVE) {
            throw new LogicException('Keep the PHP session open through the last display() call.');
        }
        // Only promoted instance fields go into the session. No DB handles, rows or debug flag.
        $definition = get_object_vars($this);
        self::checkValues($definition);
        $bytes = strlen(serialize($definition));
        if ($bytes > self::MAX_BYTES) {
            throw new DefinitionException('The AstraGrid definition exceeds the session size limit.');
        }
        $entries = &$_SESSION['astragrid']['instances'];
        $entries ??= [];
        $used = array_sum(array_column($entries, 'bytes'));
        while (count($entries) >= self::MAX_INSTANCES || $used + $bytes > self::MAX_BYTES) {
            $used -= array_shift($entries)['bytes'];
        }
        $id = bin2hex(random_bytes(16));
        $entries[$id] = ['bytes' => $bytes, 'definition' => $definition];
        return $id;
    }

    private static function checkValues(array $settings, int $depth = 0): void
    {
        if ($depth > 12) {
            throw new DefinitionException('Grid settings are too deeply nested.');
        }
        foreach ($settings as $value) {
            if (is_array($value)) {
                self::checkValues($value, $depth + 1);
            } elseif ($value !== null && !is_scalar($value)) {
                throw new DefinitionException('Grid settings must contain only scalar values, arrays or null.');
            }
        }
    }

    public static function restore(string $instance, string $name): ?self
    {
        $definition = $_SESSION['astragrid']['instances'][$instance]['definition'] ?? null;
        if (($definition['name'] ?? null) !== $name) {
            return null;
        }
        return new self(...$definition);
    }

    public static function failure(Throwable $error, string $name, string $operation): array
    {
        $reference = bin2hex(random_bytes(6));
        $detail = "AstraGrid $name [$reference] $operation: {$error->getMessage()}";
        error_log($detail);
        return ['reference' => $reference, 'detail' => self::$debug ? $detail : null];
    }

    public function initial(string $instance): string
    {
        // The HTML parser must never see a closing script tag from a row or a label.
        try {
            return $this->handle(['operation' => 'page', 'count' => false], $instance, true);
        } catch (Throwable $error) {
            return json_encode(self::failure($error, $this->name, 'read'), self::HTML_JSON | JSON_INVALID_UTF8_SUBSTITUTE);
        }
    }

    public function handle(array $request, string $instance, bool $initial = false): string
    {
        $operation = $request['operation'] ?? 'page';
        $saving = $operation === 'save';
        $writable = $this->writes !== null && ($saving || $operation === 'page');
        if ($writable) {
            require_once __DIR__ . '/Write.php';
            $secret = Write::secret($instance);
        }
        if (!$initial) {
            session_write_close();
        }
        $query = new ReadQuery(
            self::$db, $this->sql, $this->values, $this->key,
            $request['search'] ?? [],
            $operation === 'count' ? null : ($request['sort'] ?? null),
            $this->hidden, $this->labels,
        );
        if ($operation === 'count') {
            return json_encode(['total' => $query->total()], self::JSON);
        }
        if ($operation === 'export') {
            $this->export($query, $request['format'] ?? '');
        }
        $writer = null;
        if ($writable) {
            $writer = new Write(self::$db, $query, $this->key, $this->language, $secret,
                $this->hidden, $this->labels, ...$this->writes);
        }
        if ($operation === 'page') {
            return json_encode($this->page($query, $writer, $request), $initial ? self::HTML_JSON : self::JSON);
        }
        if (!$saving || !$writer) {
            throw new InvalidArgumentException('This grid is read-only.');
        }
        $result = $writer->save($request);
        if (isset($result['errors'])) {
            return json_encode($result, self::JSON);
        }

        // The write has committed. A failed read or invalid row encoding must preserve its receipt.
        try {
            $request['saved'] = $result['saved'];
            $request['count'] = true;
            $request['locate'] = false;
            $result['refresh'] = $this->page($query, $writer, $request);
            return json_encode($result, self::JSON);
        } catch (Throwable $error) {
            return json_encode([
                'saved' => $result['saved'],
                'refreshError' => self::failure($error, $this->name, 'refresh'),
            ], self::JSON | JSON_INVALID_UTF8_SUBSTITUTE);
        }
    }

    private function page(ReadQuery $query, ?Write $writer, array $request): array
    {
        $page = $request['page'] ?? 1;
        $size = $this->layout['pageSize'] ?? 12;
        $saved = isset($request['saved']) ? $writer?->record($request['saved']) : null;
        if ($saved !== null && ($request['locate'] ?? false)) {
            $page = $query->pageOf($saved, $size) ?? $page;
        }
        $data = $query->page($page, $size, $request['count'] ?? true);
        $private = array_filter($this->hidden, static fn (bool $expose) => !$expose);
        $rows = [];
        foreach ($data['rows'] as $row) {
            $rows[] = self::browserRow(array_diff_key($row, $private));
        }
        return [
            'columns' => $this->visibleColumns($data['fields']),
            'write' => $writer?->page($data['rows'], $saved, !empty($request['search'])),
            'formats' => $this->formats,
            'onLoad' => $this->onLoad,
            'debug' => self::$debug,
            'rows' => $rows,
            'layout' => $this->layout,
            'pageSize' => $size,
            'page' => $data['page'],
            'total' => $data['total'],
        ];
    }

    private static function browserRow(array $row): object
    {
        foreach ($row as $name => $value) {
            if (is_int($value) && abs($value) > 9007199254740991) {
                $row[$name] = (string) $value; // Outside JavaScript's safe integer range.
            }
        }
        return (object) $row;
    }

    private function export(ReadQuery $query, string $format): never
    {
        if (!in_array($format, $this->formats, true)) {
            throw new InvalidArgumentException('Export format disabled.');
        }
        $result = $query->result();
        $metadata = $result->fetch_fields();
        $names = array_map(static fn ($field): string => (string) $field->name, $metadata);
        $fields = array_combine($names, $metadata);
        $columns = $this->visibleColumns($names);
        $columns = array_values(array_filter($columns, static fn ($c) => $c['export'] ?? true));
        $allowed = [];
        foreach ($columns as $i => $column) {
            $name = $column['field'];
            if (isset($fields[$name])) {
                $allowed[$name] = true;
                if ($format === 'xlsx' && empty($column['formatter']) && empty($column['labels'])) {
                    $columns[$i]['excelType'] ??= $name === $this->key ? 'text' : match ($fields[$name]->type) {
                        MYSQLI_TYPE_DATE, MYSQLI_TYPE_DATETIME, MYSQLI_TYPE_TIMESTAMP => 'date',
                        MYSQLI_TYPE_TINY, MYSQLI_TYPE_SHORT, MYSQLI_TYPE_LONG, MYSQLI_TYPE_LONGLONG,
                        MYSQLI_TYPE_INT24, MYSQLI_TYPE_FLOAT, MYSQLI_TYPE_DOUBLE, MYSQLI_TYPE_NEWDECIMAL => 'number',
                        default => 'text',
                    };
                    if ($fields[$name]->type === MYSQLI_TYPE_NEWDECIMAL && $fields[$name]->decimals) {
                        $columns[$i]['excelFormat'] ??= '0.' . str_repeat('0', $fields[$name]->decimals);
                    }
                }
            }
        }
        foreach ($this->inputs as $name) {
            if (!isset($fields[$name]) || ($this->hidden[$name] ?? true) === false) {
                throw new LogicException('Invalid formatter input.');
            }
            $allowed[$name] = true;
        }
        $repeat = $format === 'pdf' ? $this->pdfRepeat : null;
        if (!$columns || ($repeat !== null && !in_array($repeat, array_column($columns, 'field'), true))) {
            throw new LogicException('Expected a visible data column for export.');
        }

        // One ordered SELECT. Encode each row as it is read, without building a second result in PHP.
        $flags = JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE;
        echo '{"columns":', json_encode($columns, $flags), ',"repeat":', json_encode($repeat, $flags),
            ',"total":', $result->num_rows, ',"rows":[';
        $separator = '';
        while ($row = $result->fetch_assoc()) {
            echo $separator, json_encode(self::browserRow(array_intersect_key($row, $allowed)), $flags);
            $separator = ',';
        }
        echo ']}';
        exit;
    }

    private function visibleColumns(array $fields): array
    {
        $visible = array_diff($fields, array_keys($this->hidden));
        if (array_diff(array_keys($this->columns + $this->hidden), $fields) || (!$visible && !$this->added)) {
            throw new LogicException('Expected visible columns and valid field names.');
        }
        $before = $after = $end = [];
        foreach ($this->added as ['column' => $column, 'before' => $left, 'after' => $right]) {
            $anchor = $left ?? $right;
            if (in_array($column['field'], $fields, true)
                || ($anchor !== null && !in_array($anchor, $visible, true))) {
                throw new LogicException('Expected a unique column name and a visible placement field.');
            }
            if ($left !== null) {
                $before[$left][] = $column;
            } elseif ($right !== null) {
                $after[$right][] = $column;
            } else {
                $end[] = $column;
            }
        }
        $columns = [];
        foreach ($visible as $field) {
            $options = $this->columns[$field] ?? ['field' => $field];
            if (!empty($this->labels[$field])) {
                $options['labels'] = (object) $this->labels[$field];
            }
            array_push($columns, ...($before[$field] ?? []));
            $columns[] = $options;
            array_push($columns, ...($after[$field] ?? []));
        }
        array_push($columns, ...$end);
        foreach ($columns as $i => $column) {
            $columns[$i]['title'] ??= self::automaticTitle($column['field']);
        }
        return $columns;
    }

    private static function automaticTitle(string $field): string
    {
        $text = str_replace('_', ' ', $field);
        $upper = [
            'à' => 'À', 'â' => 'Â', 'ä' => 'Ä', 'æ' => 'Æ', 'ç' => 'Ç',
            'é' => 'É', 'è' => 'È', 'ê' => 'Ê', 'ë' => 'Ë', 'î' => 'Î',
            'ï' => 'Ï', 'ô' => 'Ô', 'ö' => 'Ö', 'œ' => 'Œ', 'ù' => 'Ù',
            'û' => 'Û', 'ü' => 'Ü', 'ÿ' => 'Ÿ',
        ];
        return preg_replace_callback('/^./us', static fn ($match) => $upper[$match[0]] ?? strtoupper($match[0]), $text) ?? $text;
    }
}
