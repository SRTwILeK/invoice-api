# Pagination and filtering

> **Status: implemented** for the list operations of the current contract revision (2026-12-22.r41, released):
> `GET /contacts`, `GET /items`, `GET /invoices`, `GET /reference-data/{set}` and `GET /operations`.
> `GET /bank/transactions` is page-based instead (`page`, `limit`, with `total` and `has_more` in the reply).

## Cursor pagination

List operations return a page of items and a cursor for the next page:

```json
{
  "items": [ { "id": 1001 }, { "id": 1002 } ],
  "next_cursor": "eyJhZnRlciI6MTAwMn0"
}
```

| Parameter | Meaning |
| --- | --- |
| `limit` | items per page, 1 to 200, default 50. The maximum is also in `limits.page_size_max` of [capabilities](capabilities.md). |
| `cursor` | the `next_cursor` of the previous page. Omit it for the first page. |

- `next_cursor` is `null` on the last page.
- A cursor is **opaque**: do not build, parse or modify it; pass it back unchanged with the same filters.
- For an `integration` key, lists contain only what the key may see ([access models](permissions.md#access-models));
  filtering happens before paging, so counts never reveal other data.

```text
GET /invoices?status=issued&limit=100
GET /invoices?status=issued&limit=100&cursor=eyJhZnRlciI6MTAwMn0
…until next_cursor is null
```

## Filtering

Each list operation defines its own filters; the [endpoint reference](reference.md) and the
[preview specification](../openapi/openapi-preview.yaml) list them. Common patterns:

| Filter | Example | Meaning |
| --- | --- | --- |
| `updated_since` | `updated_since=2026-12-16T00:00:00Z` | records changed at or after this time: use it to synchronise incrementally |
| `external_ref` | `external_ref=booking:4711` | the record with this [external reference](external-references.md) |
| `external_ref_prefix` | `external_ref_prefix=booking:` | records whose external reference starts with this text |
| `q` | `q=example` | free-text search (for contacts: name, OIB, VAT id, e-mail) |
| list values | `kind=invoice,advance` | several values of one filter, comma-separated in one parameter |

Invoice-specific filters include `kind`, `status` (`draft`, `issued`), `paid_status` (needs `payments.read`),
`contact_id`, `number`, `issued_from` and `issued_to`.

Dates are `YYYY-MM-DD`; timestamps are RFC 3339 in UTC. Values must be URL-encoded.

## Incremental synchronisation

A robust pattern for mirroring data:

1. Remember the time `T` at which a full synchronisation started.
2. Read every page with your filters.
3. Next time, read with `updated_since=T` (minus a small safety margin), and remember the new start time.

Records are identified by their `id` and, where you set one, their `external_ref`. Ignore fields you do not know.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
