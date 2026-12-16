// EasyInvoice API example: GET /me and GET /capabilities, with API error handling.
// Node.js 18 or newer, no dependencies. Licence: MIT.
//
//   export EASYINVOICE_BASE_URL="https://your-easyinvoice-server.example"   # the server you were given
//   export EASYINVOICE_API_KEY="inv_demo_<company>.<secret>"                # your own DEMO key
//   node easyinvoice.mjs me
//   node easyinvoice.mjs capabilities
//
// EASYINVOICE_ENVIRONMENT selects demo (default) or prod; it must match your key.

const baseUrl = process.env.EASYINVOICE_BASE_URL;
const apiKey = process.env.EASYINVOICE_API_KEY;
const environment = process.env.EASYINVOICE_ENVIRONMENT ?? "demo";
const operation = process.argv[2] ?? "me";

function fail(message) {
  console.error(message);
  process.exit(2);
}

if (!baseUrl) fail("Set EASYINVOICE_BASE_URL to your EasyInvoice server, for example https://your-easyinvoice-server.example");
if (!apiKey) fail("Set EASYINVOICE_API_KEY to your API key (never hard-code it).");
if (environment !== "demo" && environment !== "prod") fail("EASYINVOICE_ENVIRONMENT must be demo or prod.");
if (!apiKey.startsWith(`inv_${environment}_`)) {
  fail(`The key is not a ${environment} key. A key works only in its own environment.`);
}
if (!["me", "capabilities"].includes(operation)) fail("Usage: node easyinvoice.mjs me|capabilities");

const server = new URL(baseUrl);
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(server.hostname);
if (server.protocol !== "https:" && !(loopback && server.protocol === "http:")) {
  fail("Use https:// (plain http is accepted only for a local test server).");
}

const url = new URL(`/api/v1/${environment}/${operation}`, server);

let response;
try {
  response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    // Never follow redirects: the Authorization header must not reach another host.
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
} catch (error) {
  fail(`Request failed before a reply arrived: ${error.message}`);
}

const requestId = response.headers.get("x-request-id") ?? "(none)";

if (response.status >= 300 && response.status < 400) {
  fail(`The server answered with a redirect (${response.status}) to ${response.headers.get("location")}; not followed. Check EASYINVOICE_BASE_URL.`);
}

const text = await response.text();
let body;
try {
  body = text === "" ? null : JSON.parse(text);
} catch {
  fail(`HTTP ${response.status}: the reply is not JSON (request id ${requestId}).`);
}

if (!response.ok) {
  // Every API error uses the same envelope; branch on error.code, never on the message text.
  const error = body?.error ?? {};
  console.error(`HTTP ${response.status} ${error.code ?? "unknown_error"}: ${error.message ?? ""}`);
  console.error(`request id: ${error.request_id ?? requestId}`);
  if (error.code === "rate_limited") {
    console.error(`retry after: ${response.headers.get("retry-after") ?? error.retry_after ?? "?"} seconds`);
  }
  if (Array.isArray(error.required_scopes)) console.error(`missing scopes: ${error.required_scopes.join(", ")}`);
  if (error.code === "environment_mismatch") console.error("The key belongs to the other environment.");
  process.exit(1);
}

console.log(`request id: ${requestId}`);
console.log(JSON.stringify(body, null, 2));
