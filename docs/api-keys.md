# API key management

> **Status: implemented**, in the EasyInvoice web application. Keys are managed by a company administrator in
> **Settings → Integrations → API Keys**. There is no API operation for key management.

## Who manages keys

Only a **company administrator**, in the EasyInvoice web application. Actions that create access or widen it
(create, rotate, add scopes) require strong authentication. Actions that take access away (narrow, revoke) are
always easy.

## Creating a key

The administrator chooses:

| Setting | Notes |
| --- | --- |
| Environment | DEMO or PROD; fixed for the key's lifetime. Start with DEMO. |
| Integration | the system that will use the key, for example `example-webshop`; fixed for the key's lifetime |
| Label | a human-readable name, shown in the key list |
| Scopes | an explicit list, deny by default; see [permissions](permissions.md). Presets in the key manager fill in a list for you; the stored list is what counts, so scopes added to the product later never reach an existing key on their own |
| Expiry | optional; an expired key is refused like a revoked one |
| IP allowlist | optional addresses and CIDR ranges; requests from elsewhere get `403 ip_not_allowed` |
| Access model and restrictions | `company` or `integration`, and optional limits such as the document kinds the key may create; see [permissions](permissions.md#access-models) |

**The key is shown once**, right after it is created. EasyInvoice stores only a hash of it and cannot show it
again. Copy it straight into your secret manager or deployment configuration. If it is lost, rotate it.

The first DEMO key of a company also creates the company's DEMO environment ([environments](environments.md)).

## Least privilege

- One key per integration and environment.
- Only the scopes the integration uses. `GET /capabilities` shows the scopes a key holds; compare them with what
  the integration needs.
- An expiry date for keys used in time-limited projects.
- An IP allowlist when the integration calls from fixed addresses.

## Rotating a key

Rotation replaces the secret without replacing the integration:

1. The administrator rotates the key. A **new key** is created with the same integration, environment, scopes,
   restrictions, expiry and IP allowlist.
2. The **old key keeps working for a grace period** (24 hours by default; the company can configure the period, or
   switch the grace period off). Both keys are listed and linked.
3. Deploy the new key to your integration.
4. When the grace period ends, the old key is refused (`401 unauthorized`) automatically. The administrator can
   revoke it earlier at any time.

Because external references and idempotency records belong to the integration, a request repeated with the new
key finds the same records: rotation does not break [idempotent retries](idempotency.md) or
[external references](external-references.md).

## Revoking a key

Revocation is immediate: the next request with the key is refused. The key stays in the list for the record and
can be deleted afterwards. Revoking does not undo business operations that already completed.

## If a key leaks

1. **Revoke it immediately** (not rotate: rotation would leave it valid for the grace period).
2. Create a new key and deploy it.
3. Review the company's API log for requests you do not recognise (each has a `request_id`).
4. Remove the key from wherever it leaked (repository, log, ticket). Removing it is not enough on its own: revoke
   first.

## What to store where

| Store | Never |
| --- | --- |
| a secret manager, or an environment variable of the server process | source code, a Git repository, a ticket, a chat |
| | a URL, a log line, an error report |
| | a browser, a mobile app, a desktop app shipped to users |

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
