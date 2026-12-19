# Webhook receiver examples

> **Status: planned.** EasyInvoice does not send webhooks yet. These examples follow the accepted webhook format
> (contract revision 2026-12-18.r21) and are tested with this repository's [webhook tester](../../packages/test-runner/README.md#webhook-tester).
> Guide: [Webhooks](../../docs/webhooks.md).

| File | For | Requirements |
| --- | --- | --- |
| [php/minimal.php](php/minimal.php) | a first try in DEMO; **no signature check, not for production** | PHP 8.1+ |
| [php/production.php](php/production.php) | recommended for production | PHP 8.1+ with `pdo_sqlite`, or your database |
| [node/minimal.mjs](node/minimal.mjs) | a first try in DEMO; **no signature check, not for production** | Node.js 18+ |
| [node/production.mjs](node/production.mjs) | recommended for production | Node.js 18+, no dependencies |

The production receivers check the signature over the raw body, the time, the SEND code and the event id, store each
event once, and only then acknowledge. Keep the store outside your web root, and process the stored events in a job
of your own.

## Try one on your computer

Use invented values for a local try. In the first terminal:

```sh
export EASYINVOICE_WEBHOOK_SECRET="a-secret-for-my-local-try"
export EASYINVOICE_WEBHOOK_SEND_CODE="my-send-code"
export EASYINVOICE_WEBHOOK_RECV_CODE="my-recv-code"
export EASYINVOICE_WEBHOOK_STORE="./received-events"     # PHP: a file, for example ./received-events.sqlite
node examples/webhooks/node/production.mjs
# or: php -S 127.0.0.1:4000 examples/webhooks/php/production.php
```

In a second terminal, with the same three values:

```sh
npm run webhook:test -- check --url http://127.0.0.1:4000/
```

Every check passes for the production receivers. The minimal receivers fail the checks for forged, changed and old
events: that is what the missing signature check means.

Licence: [MIT](../../LICENSE).
