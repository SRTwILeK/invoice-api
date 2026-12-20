# Authentication

> **Status: implemented.** Applies to every operation.

## The API key

Every request carries an API key as a bearer token:

```http
GET /api/v1/demo/me HTTP/1.1
Host: your-easyinvoice-server.example
Authorization: Bearer inv_demo_<company>.<secret>
```

A key has four parts:

| Part | Example | Meaning |
| --- | --- | --- |
| `inv_` | `inv_` | marks an EasyInvoice API key, so it is recognisable in logs and secret scanners |
| environment | `demo` or `prod` | the environment the key was created for |
| company | `a1b2c3d4e5` | the company's public id |
| secret | `.` + 43 characters | 256 random bits, base64url |

The **bearer header is the only accepted way** to present a key: not a query parameter, not a cookie, not HTTP
basic authentication. A key in a URL would end up in logs and browser histories.

## What a key is bound to

Fixed when the key is created, and never changeable:

- **one company**: a key never sees another company;
- **one environment**: DEMO or PROD (see [environments](environments.md)); a key works only on its own environment's
  path, otherwise `403 environment_mismatch`;
- **one integration**: the named integration the key belongs to (for example `example-webshop`). External
  references and idempotency records belong to the integration, not to the key, so they survive a key rotation.

Configurable by the company administrator: label, [scopes](permissions.md), expiry, IP allowlist, and the access
model with optional restrictions. See [API key management](api-keys.md).

## Deny by default

A key holds exactly the scopes it was given, nothing more. A key without any scope can call `GET /me` and
`GET /capabilities` and nothing else. Scopes never imply each other. Details: [permissions](permissions.md).

## How a request is checked

The server checks every request in a fixed order and answers with the first failure. The order matters for you in
one way: **nothing company-specific is revealed before the key is verified.**

1. **Platform-wide checks**, the same for everyone: maintenance (`503 maintenance`), the platform API switch
   (`503 api_disabled`), the URL shape (`404 environment_required`, `404 not_found`), the body size
   (`413 payload_too_large`), and a throttle on repeated failed authentication from one IP address
   (`429 rate_limited`). While a backup of the company runs, `503 maintenance` also comes before the key check.
2. **The key itself.** Every credential failure gives the same answer, `401 unauthorized` with
   `WWW-Authenticate: Bearer`: missing, malformed, unknown, revoked, expired or past its rotation grace period.
   The reply deliberately does not say which.
3. **Company-specific checks**, only after a valid key: a pending update of the company's database (`503 maintenance` with
   `Retry-After`; nothing was executed, so repeat the request, a write with the same `Idempotency-Key`), the company's API feature (`403 feature_disabled`), the
   company's API switch (`503 api_disabled`), the environment (`403 environment_mismatch`), IP allowlists
   (`403 ip_not_allowed`), the integration (`403 integration_disabled`), the company state
   (`403 company_state`), rate limits (`429 rate_limited`), the route (`404 not_found`, `405 method_not_allowed`),
   the route's feature (`403 feature_disabled`), scopes (`403 forbidden`), and for writes the acceptance of the
   current terms (`403 legal_pending`).

Then the operation runs its own validation. All codes: [error handling](errors.md).

## Changes take effect immediately

The server reads the key's state on every request; there is no cache. A revoked, expired or rescoped key is
refused on its very next request. An operation that was already running when its key was revoked completes its
current step, and its reply is still delivered.

## Rules for your code

- Read the key from an environment variable or a secret manager (the examples use `EASYINVOICE_API_KEY`). Never
  put it in source code, a repository, a URL, a log line, an error report or a browser.
- Call the API from a server you control. A key in a mobile app, desktop app or web page is a leaked key.
- **Do not follow redirects automatically** when you send the key. A redirect to another host would send it there.
  The [examples](../examples/README.md) show how to switch redirects off.
- Verify TLS certificates. Never switch verification off to "make it work".
- Use one key per integration and environment, with only the scopes it needs.

There is **no API operation that creates, widens or rotates keys**: a leaked key cannot be used to make more keys.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
