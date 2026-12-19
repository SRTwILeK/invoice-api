# Integration examples

Minimal, runnable examples for the operations implemented in the current contract: `GET /me` and
`GET /capabilities`, with API error handling. Licence: [MIT](../LICENSE).

| Language | File | Requirements |
| --- | --- | --- |
| cURL | [curl/README.md](curl/README.md) | cURL 7.76+ |
| JavaScript | [javascript/easyinvoice.mjs](javascript/easyinvoice.mjs) | Node.js 18+, no dependencies |
| Python | [python/easyinvoice.py](python/easyinvoice.py) | Python 3.9+, standard library only |
| PHP | [php/easyinvoice.php](php/easyinvoice.php) | PHP 8.1+ with the curl extension |

Every example:

- reads your server from `EASYINVOICE_BASE_URL`, your key from `EASYINVOICE_API_KEY`, and the environment from
  `EASYINVOICE_ENVIRONMENT` (`demo` by default; `prod` only with a PROD key);
- refuses a key that belongs to the other environment before sending anything;
- requires `https://` (plain `http://` only for a local test server on `localhost`);
- never follows a redirect, so the key cannot be sent to another host;
- prints `X-Request-Id` and, on an error, the error `code`, `message` and `request_id`, the `Retry-After` delay
  for `rate_limited`, and the missing scopes for `forbidden`;
- never prints the key.

```sh
export EASYINVOICE_BASE_URL="https://your-easyinvoice-server.example"
export EASYINVOICE_API_KEY="..."        # your own DEMO key; never commit it
node javascript/easyinvoice.mjs me
python3 python/easyinvoice.py capabilities
php php/easyinvoice.php me
```

## Webhook receivers (planned feature)

[webhooks/](webhooks/README.md) holds receivers in PHP and Node.js, each in a minimal and a recommended production
version. EasyInvoice does not send webhooks yet; the examples let you prepare.

## Example replies

[responses/](responses/) holds hand-written, synthetic example replies (invented company, ids and values). The
tests validate them against the release specification. A real server's reply can contain more fields: clients must
ignore fields they do not know.

## No real credentials

There is no real key, server name, company or customer anywhere in this folder, and there never may be (see
[SECURITY.md](../SECURITY.md)). Placeholders look like `inv_demo_<company>.<secret>` and
`https://your-easyinvoice-server.example`.
