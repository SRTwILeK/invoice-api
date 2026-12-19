<?php
// EasyInvoice webhook receiver, RECOMMENDED for production. Webhooks are planned, not available yet.
// PHP 8.1+ with pdo_sqlite (or use your own database).
//
//   php -S 127.0.0.1:4000 production.php        (a local try; in production, your web server with HTTPS)
//
// Settings, from the environment:
//   EASYINVOICE_WEBHOOK_SECRET      the endpoint's signing secret (whsec_...)
//   EASYINVOICE_WEBHOOK_SEND_CODE   the code EasyInvoice sends
//   EASYINVOICE_WEBHOOK_RECV_CODE   the code this receiver answers with
//   EASYINVOICE_WEBHOOK_STORE       the SQLite file for received events, OUTSIDE the web root

declare(strict_types=1);

const TOLERANCE_SECONDS = 300;
const MAX_BODY_BYTES = 131072; // an event is at most 64 KiB

function stop(int $status): never
{
    http_response_code($status);
    exit;
}

$secret = (string) getenv('EASYINVOICE_WEBHOOK_SECRET');
$send = (string) getenv('EASYINVOICE_WEBHOOK_SEND_CODE');
$recv = (string) getenv('EASYINVOICE_WEBHOOK_RECV_CODE');
$store = (string) getenv('EASYINVOICE_WEBHOOK_STORE');
if ($secret === '' || $send === '' || $recv === '' || $store === '') {
    error_log('webhook receiver: a setting is missing');
    stop(500); // an empty secret would accept forged requests
}

// The exact bytes received: verify these, and parse these.
$raw = (string) file_get_contents('php://input', false, null, 0, MAX_BODY_BYTES + 1);
if (strlen($raw) > MAX_BODY_BYTES) {
    stop(413);
}
$id = (string) ($_SERVER['HTTP_X_EASYINVOICE_EVENT_ID'] ?? '');
$timestamp = (string) ($_SERVER['HTTP_X_EASYINVOICE_TIMESTAMP'] ?? '');
$signatures = (string) ($_SERVER['HTTP_X_EASYINVOICE_SIGNATURE'] ?? '');

// 1. The signature. During a secret rotation the header holds two values; one match is enough.
$expected = 'v1=' . hash_hmac('sha256', "$id.$timestamp.$raw", $secret);
$signed = false;
foreach (explode(',', $signatures) as $value) {
    $signed = hash_equals($expected, trim($value)) || $signed;
}

// 2. The time: an old request may be a replay.
$fresh = preg_match('/^\d{1,12}$/D', $timestamp) === 1 && abs(time() - (int) $timestamp) <= TOLERANCE_SECONDS;
if (!$signed || !$fresh) {
    stop(400);
}

// 3. The event: meant for this receiver, and the same id as in the header.
$event = json_decode($raw, true);
if (!is_array($event) || !is_string($event['ack_hash'] ?? null) || !hash_equals($send, $event['ack_hash'])
    || ($event['id'] ?? null) !== $id || !is_string($event['type'] ?? null)) {
    stop(400);
}

// 4. Store it once, then acknowledge. A repeated event changes nothing and gets the same answer.
try {
    unset($event['ack_hash']); // the code is configuration, not part of the event
    $db = new PDO('sqlite:' . $store, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5]);
    $db->exec('CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, body TEXT NOT NULL, processed_at TEXT)');
    $db->prepare('INSERT INTO webhook_events (id, type, body) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING')
        ->execute([$id, $event['type'], json_encode($event, JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION)]);
} catch (Throwable $e) {
    error_log('webhook receiver: the event was not stored: ' . $e->getMessage());
    stop(503); // not stored, so not acknowledged: EasyInvoice sends it again later
}

header('Content-Type: application/json');
echo json_encode(['acknowledged' => true, 'event_id' => $id, 'ack_hash' => $recv]);

// 5. A separate job takes the rows without processed_at, reads the current state through the REST API and does the
//    business work. Never do that work before the answer: EasyInvoice waits at most 10 seconds.
