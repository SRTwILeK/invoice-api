# Rate limiting

> **Status: implemented.** The operation-class limits apply to planned operations and take effect with them.

## Limits

Requests are counted per calendar minute. Several limits apply at once; the first one reached refuses the request.

| Limit | Default | Notes |
| --- | --- | --- |
| per key | 60 requests / minute | the company can change it within the platform's maximum |
| per integration | twice the per-key limit | over all keys of the integration |
| per company | 300 requests / minute | over all keys of the company: creating more keys never raises it |
| platform | a platform-wide total | protects every company on the server |
| document issuing | 60 / minute per company | operation class `document_issue` (planned operations) |
| PDF rendering | 30 / minute per company | operation class `pdf_render` (planned operations) |
| reports | 10 / minute per key | operation class `reports` (planned operations) |
| failed authentication | per IP address | repeated `401` replies from one address are throttled |

The effective values for your key are in the `limits` object of [`GET /capabilities`](capabilities.md). They are
configuration, not a performance guarantee, and can change.

Other size limits: a request body is at most 1 MiB (`413 payload_too_large`, planned with the first write
operation), and a page of a list is at most 200 items (`limits.page_size_max`; see [pagination](pagination.md)).

## When a limit is reached

The server answers `429 rate_limited` with a `Retry-After` header (seconds) and the same value in
`error.retry_after`. The error can also say which limit was reached.

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 12
X-Request-Id: req_0example0000000000000003
Content-Type: application/json

{"error":{"code":"rate_limited","message":"…","request_id":"req_0example0000000000000003","retry_after":12}}
```

What to do:

1. Wait at least `Retry-After` seconds before the next request with this key.
2. Then retry. A read can simply be repeated. A write must be repeated **with the same `Idempotency-Key`**
   ([idempotency](idempotency.md)).
3. If you hit the limit often, spread your requests: queue work, avoid polling in tight loops, use
   `updated_since` filters instead of re-reading everything (planned list operations).

Do not create more keys to get around a limit: the company limit counts all keys together.

## Fail-safe behaviour

If the server cannot keep count reliably, it refuses requests with `503 maintenance` and `Retry-After` rather than
letting them through uncounted. Treat it like any other `503`: wait and retry.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
