# cURL examples

Licence: MIT. Replace nothing in the commands: they read your server and key from environment variables, so the
key never appears in your shell history or in a script.

## Setup

macOS, Linux (bash, zsh):

```sh
export EASYINVOICE_BASE_URL="https://your-easyinvoice-server.example"   # the server you were given
read -rs EASYINVOICE_API_KEY && export EASYINVOICE_API_KEY            # paste your DEMO key, then Enter
```

Windows PowerShell (use `curl.exe`, not the `curl` alias):

```powershell
$env:EASYINVOICE_BASE_URL = "https://your-easyinvoice-server.example"
$env:EASYINVOICE_API_KEY = Read-Host "DEMO API key" -MaskInput
```

## GET /me

```sh
curl --fail-with-body --silent --show-error --max-time 30 \
  --header "Authorization: Bearer $EASYINVOICE_API_KEY" \
  --header "Accept: application/json" \
  "$EASYINVOICE_BASE_URL/api/v1/demo/me"
```

```powershell
curl.exe --fail-with-body --silent --show-error --max-time 30 `
  --header "Authorization: Bearer $env:EASYINVOICE_API_KEY" `
  --header "Accept: application/json" `
  "$env:EASYINVOICE_BASE_URL/api/v1/demo/me"
```

Example reply: [../responses/me.json](../responses/me.json).

## GET /capabilities

```sh
curl --fail-with-body --silent --show-error --max-time 30 \
  --header "Authorization: Bearer $EASYINVOICE_API_KEY" \
  --header "Accept: application/json" \
  "$EASYINVOICE_BASE_URL/api/v1/demo/capabilities"
```

Example reply: [../responses/capabilities.json](../responses/capabilities.json).

## Seeing errors and the request id

Add `--include` to see the status line and the headers, including `X-Request-Id` (quote it when you contact
support) and, on `429`, `Retry-After`:

```sh
curl --include --silent --max-time 30 \
  --header "Authorization: Bearer $EASYINVOICE_API_KEY" \
  "$EASYINVOICE_BASE_URL/api/v1/demo/me"
```

An error reply is always the JSON error envelope; branch on `error.code`. Examples:
[unauthorized](../responses/error-unauthorized.json),
[environment mismatch](../responses/error-environment-mismatch.json),
[forbidden](../responses/error-forbidden.json),
[rate limited](../responses/error-rate-limited.json). See [error handling](../../docs/errors.md).

Notes:

- cURL does not follow redirects unless you pass `--location`. Do not pass it: a redirect must never carry your key
  to another host.
- `--fail-with-body` (cURL 7.76 or newer) makes cURL exit non-zero on an HTTP error and still print the error body.
- Use `/api/v1/prod/` only with a PROD key, and only when you intend to work on the company's real books.
