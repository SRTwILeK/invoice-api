<?php
// EasyInvoice webhook receiver, MINIMAL: for a first try in DEMO only. Webhooks are planned, not available yet.
// It checks the SEND code and acknowledges. It does NOT check the signature: never use it in production.
//
//   php -S 127.0.0.1:4000 minimal.php

declare(strict_types=1);

$send = (string) getenv('EASYINVOICE_WEBHOOK_SEND_CODE');
$recv = (string) getenv('EASYINVOICE_WEBHOOK_RECV_CODE');
if ($send === '' || $recv === '') {
    http_response_code(500);
    exit;
}

$event = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($event) || !is_string($event['ack_hash'] ?? null) || !hash_equals($send, $event['ack_hash'])
    || !is_string($event['id'] ?? null) || !is_string($event['type'] ?? null)) {
    http_response_code(400);
    exit;
}
error_log('received ' . json_encode([$event['type'], $event['id']]));

header('Content-Type: application/json');
echo json_encode(['acknowledged' => true, 'event_id' => $event['id'], 'ack_hash' => $recv]);
