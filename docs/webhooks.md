# Webhooks

> **Status: planned, not available on any server yet.** The format is part of contract revision 2026-12-18.r21, so you
> can build and test a receiver now. The [preview specification](../openapi/openapi-preview.yaml) describes it in its
> `webhooks` section, marked planned; the release specification has no webhooks.
> After the server release, webhooks stay switched off until they are activated. Until then, follow an operation by
> [polling it](operations.md#following-an-operation).

A webhook tells your system that something happened in EasyInvoice, so it does not have to keep asking. EasyInvoice
sends an HTTPS `POST` with a small JSON event to a URL you configure, called an **endpoint**. Your receiver checks the
request, stores the event and answers with a short JSON **acknowledgement**.

- **An event is a notification, not the document.** Read the current state through the REST API; the API is always right.
- **The same event can arrive more than once.** Process each event `id` once.
- **Events can arrive in any order**, even for one document.
- An endpoint belongs to one integration and one environment, DEMO or PROD.

Events and their fields: [Webhook events](webhook-events.md). Ready receivers:
[PHP and Node.js examples](../examples/webhooks/README.md).

## Quick start

1. In EasyInvoice, open Settings → Integrations & API. Choose an integration that has an active **DEMO** key with the
   read scope of the events you want ([scopes](webhook-events.md#overview)).
2. Open **Webhooks** (company administrators only) and add an endpoint: a name, the integration, the environment, your
   HTTPS URL and the event types.
3. Copy three values into your receiver's configuration, never into its code:

   | Value | Example setting | What it is for |
   | --- | --- | --- |
   | Signing secret (`whsec_…`) | `EASYINVOICE_WEBHOOK_SECRET` | proves that the request comes from EasyInvoice, unchanged |
   | SEND code | `EASYINVOICE_WEBHOOK_SEND_CODE` | arrives in every event; shows that the event is meant for this receiver |
   | RECV code | `EASYINVOICE_WEBHOOK_RECV_CODE` | goes into your answer; shows that your receiver, not just any web server, answered |

4. Start from the [recommended receiver](../examples/webhooks/README.md), and check it on your own computer:

   ```sh
   npm run webhook:test -- check --url http://127.0.0.1:4000/
   ```

5. Select **Verify endpoint**. EasyInvoice sends a `webhook.test` event; after a valid acknowledgement the endpoint
   is active. Before that it receives no business events.
6. Issue a document in DEMO. Your receiver gets `invoice.issued`, for example:

   ```json
   {
     "ack_hash": "my-send-code",
     "id": "evt_0EXAMP1E000000000000000000",
     "type": "invoice.issued",
     "created_at": "2026-12-18T16:00:00Z",
     "contract": "2026-12-18.r21",
     "environment": "demo",
     "integration_id": null,
     "data": {
       "invoice_id": 1042, "kind": "invoice", "type_code": "380", "number": "17-1-1", "date_issued": "2026-12-18",
       "issued_at": "2026-12-18T15:59:58Z", "currency": "EUR", "parent_id": null
     }
   }
   ```

   It answers with status `200` and:

   ```json
   {"acknowledged": true, "event_id": "evt_0EXAMP1E000000000000000000", "ack_hash": "my-recv-code"}
   ```

7. Read the document: `GET /invoices/1042`.

## What a receiver does

1. Read the **raw body**, before any JSON parsing.
2. Check the [signature](#signature) and the time.
3. Parse the JSON. Check that `ack_hash` is your SEND code and that `id` equals the event id header.
4. Store the event under its `id`. If it is already stored, change nothing.
5. [Acknowledge](#acknowledgement), also for a repeated event.
6. Do the business work afterwards, in a job of your own: read the document through the API, then update your system.

Refuse a request that fails steps 2 or 3 with `400`. If you cannot store the event, answer `503`: EasyInvoice sends it again
later. The whole answer must arrive within 10 seconds.

## Signature

| Header | Value |
| --- | --- |
| `Content-Type` | `application/json` |
| `User-Agent` | `EasyInvoice-Webhooks/1` |
| `X-EasyInvoice-Event-Id` | the event id, the same as `id` in the body |
| `X-EasyInvoice-Timestamp` | Unix time in seconds of this attempt |
| `X-EasyInvoice-Signature` | `v1=<hex>`, or two values separated by a comma during a secret rotation |

`<hex>` is the lower-case hexadecimal **HMAC-SHA256** of this text, keyed with the whole signing secret including `whsec_`:

```text
<event id>.<timestamp>.<raw body>
```

- Use the bytes exactly as received. JSON that was parsed and written again can differ, and then no signature matches.
- The signature covers the whole body, `ack_hash` included.
- Compare in constant time. Accept the request when **any** `v1` value matches.
- Refuse a timestamp more than **5 minutes** from your clock, in either direction. Keep your server's clock synchronised.

**Example to test your code with.** The values are invented:

```text
secret     whsec_TEST-vector-not-a-real-secret-000000000000
event id   evt_0TESTVECT0R000000000000000
timestamp  1797609600
body       {"ack_hash":"send-TEST-vector-01","id":"evt_0TESTVECT0R000000000000000","type":"invoice.issued","created_at":"2026-12-18T16:00:00Z","contract":"2026-12-18.r21","environment":"demo","integration_id":null,"data":{"invoice_id":1042,"kind":"invoice","type_code":"380","number":"17-1-1","date_issued":"2026-12-18","issued_at":"2026-12-18T15:59:58Z","currency":"EUR","parent_id":null}}
signature  v1=040230ddfb45c8b77b1d263241603d671120ea7d4bbb09c4262225725f5b434f
```

**Changing the secret.** After *Rotate secret*, EasyInvoice signs with the new and the previous secret for 0 to 72
hours (24 by default), the new one first. Give your receiver the new secret within that time.

## Acknowledgement

A delivery succeeds only when your receiver answers with a `2xx` status **and** a JSON object of at most 4096 bytes:

| Field | Value |
| --- | --- |
| `acknowledged` | `true`, the JSON boolean, not the text `"true"` |
| `event_id` | the `id` of the received event |
| `ack_hash` | your **RECV** code, not the SEND code |

Other fields are ignored. **A plain `200 OK`, an empty `204`, `{}` or an HTML page is a failure** and suspends the
endpoint.

The two codes are plain texts you configure, although the field is called `ack_hash`: nothing is calculated. Each has
8 to 128 printable ASCII characters, without a space at either end; they differ from each other and are compared
exactly. They do not replace the signature: only the signature proves who sent the request and that nothing was changed.

The acknowledgement means "I have the event", not "I have processed it".

## Verification and suspension

| State | Meaning |
| --- | --- |
| **Unverified** | new, or its URL or a code was changed; receives no business events until it is verified |
| **Active** | receives the events it subscribes to |
| **Suspended** | after a wrong answer or repeated failures; receives nothing, waiting deliveries are kept |
| **Disabled** | switched off by an administrator; enabling it does not clear a suspension |

**Suspended at once:** a `2xx` without a valid acknowledgement, any redirect, any `4xx` except `408` and `429`, or
an address that is not public HTTPS.

**Suspended after three failures in a row:** `408`, `429`, `5xx`, a network error or a timeout, counted over all
events of the endpoint.

**To recover:** fix the receiver, then select **Fixed – verify endpoint again**. After a valid acknowledgement the
waiting deliveries continue, if they are less than 24 hours old. A failed verification is not repeated by itself.

Nothing is sent afterwards for events that happened while the endpoint was unverified, suspended or disabled, or
before it subscribed to the event type. After a gap, read the changes through the API
([`updated_since`](pagination.md)). Changing the URL cancels the deliveries waiting for the old one.

## Delivery and retries

- **Timeouts:** 3 seconds to connect, 10 seconds in total.
- **Address:** public HTTPS on port 443 only. Redirects are never followed.
- **Retries** after `408`, `429`, `5xx`, a network error or a timeout: 5 min, 15 min, 30 min, 1 h, 3 h, 6 h and
  12 h, each after the previous attempt. `Retry-After` can make a delay longer (up to 12 h), never shorter.
- **End:** no automatic attempt later than 24 hours after the event was created. Usually the suspension after three
  failures in a row comes first.
- **Pause:** after such a failure the whole endpoint waits 1, 5, then 15 minutes before the next request.
- **Each attempt** has the same event `id`, with a new timestamp and signature.
- **Sending again by hand:** an administrator can repeat a delivery of the last 30 days from the delivery history.
- **History:** attempts and results are kept for 30 days.
- **Size:** an event is at most 64 KiB. **Endpoints:** at most 10 per integration and environment.

## Limits

The limits protect receivers and the platform. They cover every request, in DEMO and PROD, test events included. A request
over a limit **waits**; it does not count as a failure. These are the defaults; the platform operator can change them.

| Limit | Default |
| --- | --- |
| to one endpoint | 60 per minute |
| from one company | 300 per minute |
| to one host | 120 per minute, 4 at the same time |
| to one IP address | 300 per minute |
| verifications of one endpoint | 1 per minute |
| verifications of one company | 10 per hour |
| verifications to one host | 10 per hour |
| verifications to one IP address | 20 per hour |

Limits count calendar minutes and hours. A burst around the change of a minute can therefore bring up to twice the limit
within 60 seconds: size your receiver for that.

Deliveries go out about once a minute, around 50 per company each time. A large backlog therefore takes a while.

## Who receives what

- An endpoint receives an event only when **one** active key of its integration, in the same environment, has the
  event's scope and can read the document. A subscription gives no new rights.
- A key restricted to its integration's documents brings only the events of those documents.
- Delivery stops when the key is revoked or expires, the integration is disabled, or the API or the webhook feature is
  switched off. Events from that time are not sent later.
- Your own external reference is **never** in an event. Read it through the API: `GET /invoices/{id}` shows it to the
  integration that set it ([external references](external-references.md)).

## DEMO and PROD

Both send real HTTPS requests. A DEMO endpoint gets events of invented DEMO data only, and fiscalization and eRačun are
simulated there. A DEMO event never goes to a PROD endpoint. A DEMO reset deletes the DEMO data and its undelivered
events; keys and endpoints stay.

## Troubleshooting

The delivery history shows a result code for each failed attempt. The [webhook tester](../packages/test-runner/README.md#webhook-tester)
shows the same codes.

| Code | What to do |
| --- | --- |
| `ack_missing` | the answer was empty: send the acknowledgement |
| `ack_invalid_json` | the answer was not JSON |
| `ack_missing_fields` | send `acknowledged`, `event_id` and `ack_hash` |
| `ack_not_acknowledged` | `acknowledged` must be the boolean `true` |
| `ack_event_mismatch` | return the `id` of this event |
| `ack_hash_mismatch` | return the RECV code, not the SEND code |
| `ack_too_large` | answer with the short object only |
| `redirect_refused` | configure the final URL |
| `http_400`, `http_401`, `http_404`, other `4xx` | your server refused the request: check the secret, the route, the firewall and the clock |
| `http_408`, `http_429`, `http_5xx` | your server was busy or failed; EasyInvoice tries again |
| `timeout` | answer first, work afterwards |
| `connect_failed`, `dns_failed`, `connection_lost`, `network_error` | check that the receiver can be reached from the internet |
| `tls_failed`, `tls_certificate` | check the certificate and its whole chain |
| `destination_blocked`, `destination_invalid` | use a public HTTPS address on port 443 |

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
