<?php

declare(strict_types=1);

use AstraGrid\GridData;

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: private, no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    http_response_code(405);
    exit('{}');
}
if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
    http_response_code(415);
    exit('{}');
}

$limit = ini_parse_quantity(ini_get('post_max_size'));
if ($limit > 0 && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $limit) {
    http_response_code(413);
    exit('{}');
}
// Count the raw bytes even without Content-Length. One extra byte distinguishes an exact fit.
$maxRead = $limit > 0 && $limit < PHP_INT_MAX ? $limit + 1 : null;
$body = (string) file_get_contents('php://input', length: $maxRead);
if ($limit > 0 && strlen($body) > $limit) {
    http_response_code(413);
    exit('{}');
}

$operation = 'read';
try {
    $body = ltrim($body);
    $request = json_decode($body, true, 16, JSON_THROW_ON_ERROR);
    if (!str_starts_with($body, '{') || !is_array($request)
        || !in_array($request['operation'] ?? 'page', ['page', 'count', 'save', 'export'], true)
        || !is_int($request['page'] ?? 1) || ($request['page'] ?? 1) < 1
        || !is_bool($request['count'] ?? true) || !is_bool($request['locate'] ?? false)
        || !is_array($request['search'] ?? []) || !is_array($request['sort'] ?? [])
        || !is_string($request['saved'] ?? '') || !is_string($request['format'] ?? '')
        || !is_string($request['record'] ?? '')) {
        throw new InvalidArgumentException();
    }
} catch (JsonException|InvalidArgumentException) {
    http_response_code(400);
    exit('{}');
}

try {
    require_once __DIR__ . '/AstraGrid.php';
    $instance = $_SERVER['HTTP_X_GRID_INSTANCE'] ?? '';
    $grid = GridData::restore($instance, rawurldecode($_SERVER['HTTP_X_GRID_NAME'] ?? ''));
    if (!$grid) {
        http_response_code(410);
        exit('{}');
    }
    if (($request['operation'] ?? null) === 'save') {
        $operation = 'save';
    }
    echo $grid->handle($request, $instance);
} catch (Throwable $error) {
    $failure = GridData::failure($error, $grid->name ?? 'setup', $operation);
    if (!headers_sent()) {
        http_response_code($error instanceof InvalidArgumentException ? 400 : 500);
        echo json_encode($failure, JSON_INVALID_UTF8_SUBSTITUTE);
    }
}
