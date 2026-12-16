<?php
// EasyInvoice API example: GET /me and GET /capabilities, with API error handling.
// PHP 8.1 or newer with the curl extension. Licence: MIT.
//
//   export EASYINVOICE_BASE_URL="https://your-easyinvoice-server.example"   # the server you were given
//   export EASYINVOICE_API_KEY="inv_demo_<company>.<secret>"                # your own DEMO key
//   php easyinvoice.php me
//   php easyinvoice.php capabilities
//
// EASYINVOICE_ENVIRONMENT selects demo (default) or prod; it must match your key.

declare(strict_types=1);

function fail(string $message): never
{
    fwrite(STDERR, $message . PHP_EOL);
    exit(2);
}

$baseUrl = getenv('EASYINVOICE_BASE_URL') ?: '';
$apiKey = getenv('EASYINVOICE_API_KEY') ?: '';
$environment = getenv('EASYINVOICE_ENVIRONMENT') ?: 'demo';
$operation = $argv[1] ?? 'me';

if ($baseUrl === '') fail('Set EASYINVOICE_BASE_URL to your EasyInvoice server, for example https://your-easyinvoice-server.example');
if ($apiKey === '') fail('Set EASYINVOICE_API_KEY to your API key (never hard-code it).');
if (!in_array($environment, ['demo', 'prod'], true)) fail('EASYINVOICE_ENVIRONMENT must be demo or prod.');
if (!str_starts_with($apiKey, "inv_{$environment}_")) fail("The key is not a {$environment} key. A key works only in its own environment.");
if (!in_array($operation, ['me', 'capabilities'], true)) fail('Usage: php easyinvoice.php me|capabilities');

$server = parse_url($baseUrl);
$scheme = $server['scheme'] ?? '';
$host = $server['host'] ?? '';
$loopback = in_array($host, ['localhost', '127.0.0.1', '[::1]'], true);
if ($scheme !== 'https' && !($loopback && $scheme === 'http')) fail('Use https:// (plain http is accepted only for a local test server).');
$origin = $scheme . '://' . $host . (isset($server['port']) ? ':' . $server['port'] : '');

$responseHeaders = [];
$curl = curl_init("{$origin}/api/v1/{$environment}/{$operation}");
curl_setopt_array($curl, [
    CURLOPT_HTTPHEADER => ["Authorization: Bearer {$apiKey}", 'Accept: application/json'],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false, // never send the key to another host
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2,
    CURLOPT_TIMEOUT => 30,
    CURLOPT_HEADERFUNCTION => function ($curl, string $line) use (&$responseHeaders): int {
        $parts = explode(':', $line, 2);
        if (count($parts) === 2) $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
        return strlen($line);
    },
]);
$text = curl_exec($curl);
if ($text === false) fail('Request failed before a reply arrived: ' . curl_error($curl));
$status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);

$requestId = $responseHeaders['x-request-id'] ?? '(none)';
if ($status >= 300 && $status < 400) {
    fail("The server answered with a redirect ({$status}) to " . ($responseHeaders['location'] ?? '?') . '; not followed. Check EASYINVOICE_BASE_URL.');
}

$body = $text === '' ? null : json_decode($text, true);
if ($text !== '' && json_last_error() !== JSON_ERROR_NONE) fail("HTTP {$status}: the reply is not JSON (request id {$requestId}).");

if ($status >= 400) {
    // Every API error uses the same envelope; branch on error.code, never on the message text.
    $error = $body['error'] ?? [];
    fwrite(STDERR, "HTTP {$status} " . ($error['code'] ?? 'unknown_error') . ': ' . ($error['message'] ?? '') . PHP_EOL);
    fwrite(STDERR, 'request id: ' . ($error['request_id'] ?? $requestId) . PHP_EOL);
    if (($error['code'] ?? '') === 'rate_limited') {
        fwrite(STDERR, 'retry after: ' . ($responseHeaders['retry-after'] ?? $error['retry_after'] ?? '?') . ' seconds' . PHP_EOL);
    }
    if (isset($error['required_scopes']) && is_array($error['required_scopes'])) {
        fwrite(STDERR, 'missing scopes: ' . implode(', ', $error['required_scopes']) . PHP_EOL);
    }
    if (($error['code'] ?? '') === 'environment_mismatch') fwrite(STDERR, 'The key belongs to the other environment.' . PHP_EOL);
    exit(1);
}

echo "request id: {$requestId}" . PHP_EOL;
echo json_encode($body, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . PHP_EOL;
