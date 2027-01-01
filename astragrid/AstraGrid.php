<?php

declare(strict_types=1);

use AstraGrid\GridData;
use AstraGrid\DefinitionException;

require_once __DIR__ . '/GridData.php';

final class AstraGrid
{
    public const string VERSION = '1.0.0-rc.8';

    private static string $theme = 'light';
    private static string $language = 'fr';
    private static bool $assetsSent = false;
    private static array $defaults = [];

    private readonly GridData $grid;

    public function __construct(string $sql, string $key, string $name, array $values = [])
    {
        if (trim($name) === '') {
            throw new InvalidArgumentException('The grid name cannot be empty.');
        }
        $this->grid = new GridData($sql, $key, $name, $values, self::$language, self::$defaults);
    }

    public static function configure(
        string $theme = 'light',
        string $language = 'fr',
        bool $debug = false,
        int|float|bool ...$layout,
    ): void {
        if (!in_array($theme, ['light', 'light-blue', 'light-grey', 'dark'], true)
            || !in_array($language, ['fr', 'en'], true)) {
            throw new InvalidArgumentException('Unknown AstraGrid theme or language.');
        }
        self::$defaults = self::validateLayout($layout);
        self::$theme = $theme;
        self::$language = $language;
        GridData::$debug = $debug;
    }

    public static function assets(string $url): void
    {
        if (self::$assetsSent) {
            return;
        }
        self::$assetsSent = true;
        $base = self::escape(rtrim($url, '/'));
        $theme = self::$theme;
        // Preload without applying AstraGrid selectors to the host document.
        echo <<<HTML
        <link rel="preload" as="style" href="{$base}/astragrid.css">
        <link rel="preload" as="style" href="{$base}/themes/{$theme}.css">
        <script defer src="{$base}/astragrid.js" data-theme="{$theme}"></script>

        HTML;
    }

    public function layout(int|float|bool ...$settings): void
    {
        $this->grid->layout = self::validateLayout($settings) + $this->grid->layout;
    }

    private static function validateLayout(array $settings): array
    {
        foreach ($settings as $name => $value) {
            $valid = match ($name) {
                'striped' => is_bool($value),
                'lineHeight' => !is_bool($value) && is_finite($value) && $value >= 1 && $value <= 3,
                'pageSize', 'padding' => is_int($value) && $value >= 0,
                'width', 'fontSize', 'headerFontSize', 'rowHeight', 'headerHeight',
                'toolbarHeight', 'searchHeight', 'iconSize' => is_int($value) && $value > 0,
                default => false,
            };
            if (!$valid) {
                throw new InvalidArgumentException("Invalid AstraGrid layout setting: $name");
            }
        }
        return $settings;
    }

    public function column(
        string $field,
        ?string $title = null,
        ?int $width = null,
        string $align = 'center',
        ?string $formatter = null,
        array $labels = [],
        bool $export = true,
        ?string $excelType = null,
        ?string $excelFormat = null,
    ): void {
        if ($labels && ($formatter !== null || !in_array($excelType, [null, 'text'], true)
            || array_filter($labels, 'is_string') !== $labels)) {
            throw new InvalidArgumentException("Expected text labels or a formatter for $field.");
        }
        $this->grid->columns[$field] = self::settings($field, $title, $width, $align, $formatter, $export, $excelType, $excelFormat);
        $this->grid->labels[$field] = $labels;
    }

    public function addColumn(
        string $field,
        string $formatter,
        ?string $title = null,
        ?int $width = null,
        string $align = 'center',
        ?string $before = null,
        ?string $after = null,
        bool $export = true,
        ?string $excelType = null,
        ?string $excelFormat = null,
    ): void {
        if (isset($this->grid->added[$field]) || ($before !== null && $after !== null)) {
            throw new InvalidArgumentException("Invalid name or placement for $field.");
        }
        $column = ['dynamic' => true] + self::settings($field, $title, $width, $align, $formatter, $export, $excelType, $excelFormat);
        $this->grid->added[$field] = compact('column', 'before', 'after');
    }

    private static function settings(
        string $field, ?string $title, ?int $width, string $align, ?string $formatter,
        bool $export, ?string $excelType, ?string $excelFormat,
    ): array {
        if (trim($field) === '' || ($width !== null && $width < 1)
            || !in_array($excelType, [null, 'text', 'date', 'number'], true)
            || !in_array($align, ['left', 'center', 'right'], true) || $formatter === '') {
            throw new InvalidArgumentException("Invalid column settings: $field");
        }
        return compact('field', 'title', 'width', 'align', 'formatter', 'export', 'excelType', 'excelFormat');
    }

    public function exports(string|array ...$formats): void
    {
        $this->grid->pdfRepeat = $formats['pdfRepeat'] ?? null;
        $this->grid->inputs = $formats['inputs'] ?? [];
        unset($formats['pdfRepeat'], $formats['inputs']);
        foreach ($formats as $index => $format) {
            if (!is_int($index) || !in_array($format, ['pdf', 'xlsx'], true)) {
                throw new InvalidArgumentException('Expected pdf or xlsx.');
            }
        }
        $this->grid->formats = array_values(array_unique($formats));
    }

    public function onLoad(string $callback): void
    {
        $this->grid->onLoad = $callback;
    }

    public function writeTo(
        string $table,
        string $key,
        array $add = [],
        array $edit = [],
        array $addValues = [],
        array $rules = [],
        ?string $validate = null,
    ): void {
        if ($validate !== null && !is_callable($validate)) {
            throw new InvalidArgumentException('Load the named PHP validator in config.php.');
        }
        $this->grid->writes = $add || $edit
            ? compact('table', 'key', 'add', 'edit', 'addValues', 'rules', 'validate')
            : null;
    }

    public function hide(string $field, bool $expose = false): void
    {
        $this->grid->hidden[$field] = $expose;
    }

    public function display(): void
    {
        $name = self::escape($this->grid->name);
        $language = $this->grid->language;
        $fallback = $language === 'fr' ? 'Impossible de charger la grille.' : 'Unable to load the grid.';
        try {
            $instance = $this->grid->remember();
            $data = $this->grid->initial($instance);
        } catch (DefinitionException $error) {
            $instance = '';
            $data = json_encode(GridData::failure($error, $this->grid->name, 'definition'),
                JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_INVALID_UTF8_SUBSTITUTE);
        }
        echo <<<HTML
        <php-grid data-name="{$name}" data-instance="{$instance}" lang="{$language}">{$fallback}<script type="application/json">{$data}</script></php-grid>
        HTML;
    }

    private static function escape(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}

GridData::boot();
