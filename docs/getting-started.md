# Getting started

> **Status: implemented.** Everything on this page works with the current contract: `GET /me` and
> `GET /capabilities`.

This page takes you from nothing to a first successful request against the DEMO environment.

## 1. What you need

- **An EasyInvoice company with the public API switched on.** The API is off by default for every company; the
  company's administrator switches it on in the EasyInvoice web application.
- **A DEMO API key.** The company administrator creates it in the web application (Settings → Integrations →
  API Keys). See [API key management](api-keys.md). Creating the first DEMO key also creates the company's DEMO
  environment, a sandbox separate from the real books.
- **The server's address**, for example `https://your-easyinvoice-server.example`.
- cURL, or any HTTP client. Ready-made scripts: [examples](../examples/README.md).

A DEMO key looks like this (the real one is longer and secret):

```text
inv_demo_<company>.<secret>
```

Treat it like a password. Put it in an environment variable, never in source code:

```sh
export EASYINVOICE_BASE_URL="https://your-easyinvoice-server.example"
read -rs EASYINVOICE_API_KEY && export EASYINVOICE_API_KEY     # paste the key, then Enter
```

## 2. Who am I? `GET /me`

```sh
curl --silent --show-error \
  --header "Authorization: Bearer $EASYINVOICE_API_KEY" \
  "$EASYINVOICE_BASE_URL/api/v1/demo/me"
```

The reply names your key, its environment and scopes, its integration and the company
([full example](../examples/responses/me.json)):

```json
{
  "key": { "id": 42, "label": "Webshop sync (DEMO)", "environment": "demo", "access_model": "integration",
           "scopes": [], "expires_at": null, "created_at": "2026-12-16T09:00:00Z" },
  "integration": { "id": 7, "name": "example-webshop" },
  "company": { "public_id": "a1b2c3d4e5", "name": "Example Trade d.o.o." },
  "api": { "version": "1", "contract": "2026-12-22.r41" }
}
```

Every request names its environment in the path: `/api/v1/demo/` or `/api/v1/prod/`. There is no default. A DEMO
key on a PROD path (or the reverse) is refused with `403 environment_mismatch`.

## 3. What can I do? `GET /capabilities`

```sh
curl --silent --show-error \
  --header "Authorization: Bearer $EASYINVOICE_API_KEY" \
  "$EASYINVOICE_BASE_URL/api/v1/demo/capabilities"
```

The reply lists, per capability, whether it is available **right now** for this company and key, whether your key
holds the scope, and if not available, why ([full example](../examples/responses/capabilities.json)). Ask this
before you build on an operation; see [capabilities](capabilities.md).

## 4. When something goes wrong

Every error is the same JSON envelope with a stable `code`:

```json
{ "error": { "code": "unauthorized", "message": "…", "request_id": "req_…" } }
```

Branch on `code`, show or log `message`, and keep `request_id` (also in the `X-Request-Id` header of every reply):
it identifies the request in the company's API log. The common first-day errors:

| Code | Meaning | Fix |
| --- | --- | --- |
| `unauthorized` (401) | no key, wrong key, revoked or expired key | check the header: `Authorization: Bearer <key>` |
| `environment_mismatch` (403) | the key belongs to the other environment | use `/api/v1/demo/` with a DEMO key |
| `environment_required` (404) | the path has no environment segment | use `/api/v1/demo/…` |
| `api_disabled` (503) | the API is switched off for the company or the platform | ask the company administrator |
| `ip_not_allowed` (403) | the key or company has an IP allowlist | call from an allowed address |
| `rate_limited` (429) | too many requests | wait `Retry-After` seconds |

All codes: [error handling](errors.md).

## 5. Next steps

- Read [DEMO and PROD](environments.md) before you go near real data.
- Read [authentication](authentication.md) and [API key management](api-keys.md) before you deploy.
- Look at the [endpoint reference](reference.md) to see what is implemented and what is planned.
- Load the [OpenAPI specification](../openapi/openapi.yaml) into your tool of choice.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
