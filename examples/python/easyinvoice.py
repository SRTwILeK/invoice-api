"""EasyInvoice API example: GET /me and GET /capabilities, with API error handling.

Python 3.9 or newer, standard library only. Licence: MIT.

    export EASYINVOICE_BASE_URL="https://your-easyinvoice-server.example"   # the server you were given
    export EASYINVOICE_API_KEY="inv_demo_<company>.<secret>"                # your own DEMO key
    python3 easyinvoice.py me
    python3 easyinvoice.py capabilities

EASYINVOICE_ENVIRONMENT selects demo (default) or prod; it must match your key.
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow redirects: the Authorization header must not reach another host."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fail(message: str) -> None:
    print(message, file=sys.stderr)
    sys.exit(2)


def main() -> int:
    base_url = os.environ.get("EASYINVOICE_BASE_URL")
    api_key = os.environ.get("EASYINVOICE_API_KEY")
    environment = os.environ.get("EASYINVOICE_ENVIRONMENT", "demo")
    operation = sys.argv[1] if len(sys.argv) > 1 else "me"

    if not base_url:
        fail("Set EASYINVOICE_BASE_URL to your EasyInvoice server, for example https://your-easyinvoice-server.example")
    if not api_key:
        fail("Set EASYINVOICE_API_KEY to your API key (never hard-code it).")
    if environment not in ("demo", "prod"):
        fail("EASYINVOICE_ENVIRONMENT must be demo or prod.")
    if not api_key.startswith(f"inv_{environment}_"):
        fail(f"The key is not a {environment} key. A key works only in its own environment.")
    if operation not in ("me", "capabilities"):
        fail("Usage: python3 easyinvoice.py me|capabilities")

    server = urllib.parse.urlsplit(base_url)
    loopback = server.hostname in ("localhost", "127.0.0.1", "::1")
    if server.scheme != "https" and not (loopback and server.scheme == "http"):
        fail("Use https:// (plain http is accepted only for a local test server).")

    url = f"{server.scheme}://{server.netloc}/api/v1/{environment}/{operation}"
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {api_key}", "Accept": "application/json"})
    opener = urllib.request.build_opener(NoRedirect)

    try:
        with opener.open(request, timeout=30) as response:
            status, headers, text = response.status, response.headers, response.read().decode("utf-8")
    except urllib.error.HTTPError as error:
        status, headers, text = error.code, error.headers, error.read().decode("utf-8")
    except urllib.error.URLError as error:
        fail(f"Request failed before a reply arrived: {error.reason}")
        return 2

    request_id = headers.get("X-Request-Id", "(none)")
    if 300 <= status < 400:
        fail(f"The server answered with a redirect ({status}) to {headers.get('Location')}; not followed. Check EASYINVOICE_BASE_URL.")

    try:
        body = json.loads(text) if text else None
    except json.JSONDecodeError:
        fail(f"HTTP {status}: the reply is not JSON (request id {request_id}).")
        return 2

    if status >= 400:
        # Every API error uses the same envelope; branch on error.code, never on the message text.
        error = (body or {}).get("error", {})
        print(f"HTTP {status} {error.get('code', 'unknown_error')}: {error.get('message', '')}", file=sys.stderr)
        print(f"request id: {error.get('request_id', request_id)}", file=sys.stderr)
        if error.get("code") == "rate_limited":
            print(f"retry after: {headers.get('Retry-After', error.get('retry_after', '?'))} seconds", file=sys.stderr)
        if isinstance(error.get("required_scopes"), list):
            print(f"missing scopes: {', '.join(error['required_scopes'])}", file=sys.stderr)
        if error.get("code") == "environment_mismatch":
            print("The key belongs to the other environment.", file=sys.stderr)
        return 1

    print(f"request id: {request_id}")
    print(json.dumps(body, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
