// Example code for a prepared request, in cURL, PHP, Python and JavaScript. It is generated from the Core's
// redacted inspection form, so it can never contain the key: the key is read from EASYINVOICE_API_KEY at run time.

import type { PreparedRequest } from "@easyinvoice/api-core";
import type { CodeSamples } from "./types.ts";

interface Parts {
  readonly method: string;
  readonly url: string;
  /** Headers to send, without Authorization (added from the environment variable). */
  readonly headers: ReadonlyArray<readonly [string, string]>;
  /** Whether the Authorization header is sent (not for a "missing key" negative test). */
  readonly auth: "env" | "none" | "placeholder";
  readonly body: string | undefined;
  readonly binaryBody: boolean;
  readonly note: string | undefined;
}

const PLACEHOLDER_KEY = "inv_demo_example0000.not-a-real-key";

function parts(prepared: PreparedRequest): Parts {
  const headers = Object.entries(prepared.headers).filter(([name]) => name.toLowerCase() !== "authorization");
  let body: string | undefined;
  let binaryBody = false;
  if (prepared.body.kind === "json") body = JSON.stringify(prepared.body.value, null, 2);
  else if (prepared.body.kind === "raw") {
    if (prepared.body.text === undefined) binaryBody = true;
    else body = prepared.body.text;
  }
  const auth = prepared.auth === "missing" ? "none" : prepared.auth === "api-key" ? "env" : "placeholder";
  const note =
    prepared.auth === "missing"
      ? "Negative test: sent without an Authorization header."
      : prepared.auth === "invalid" || prepared.auth === "environment-mismatch"
        ? `Negative test (${prepared.auth}): uses a synthetic placeholder key, not EASYINVOICE_API_KEY.`
        : undefined;
  return { method: prepared.method, url: prepared.url, headers, auth, body, binaryBody, note };
}

// --- string literals -----------------------------------------------------------------------------------------

/** POSIX shell single-quoted word. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** PHP single-quoted string: only `\` and `'` are special. */
export function phpQuote(s: string): string {
  return `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** Python string literal (JSON string escapes are valid Python escapes). */
export function pythonQuote(s: string): string {
  return JSON.stringify(s);
}

/** JavaScript string literal. */
export function jsQuote(s: string): string {
  return JSON.stringify(s).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

// --- generators --------------------------------------------------------------------------------------------------

function curl(p: Parts): string {
  const lines: string[] = [];
  if (p.note) lines.push(`# ${p.note}`);
  if (p.auth === "env") lines.push("# Requires: export EASYINVOICE_API_KEY=\"inv_<env>_<company>.<secret>\"");
  lines.push(`curl --request ${p.method} \\`);
  lines.push(`  --url ${shellQuote(p.url)} \\`);
  if (p.auth === "env") lines.push(`  --header "Authorization: Bearer \${EASYINVOICE_API_KEY:?Set EASYINVOICE_API_KEY}" \\`);
  if (p.auth === "placeholder") lines.push(`  --header ${shellQuote(`Authorization: Bearer ${PLACEHOLDER_KEY}`)} \\`);
  for (const [name, value] of p.headers) lines.push(`  --header ${shellQuote(`${name}: ${value}`)} \\`);
  if (p.body !== undefined) lines.push(`  --data-raw ${shellQuote(p.body)} \\`);
  if (p.binaryBody) lines.push(`  --data-binary @request-body.bin \\`);
  lines.push("  --include");
  return `${lines.join("\n")}\n`;
}

function php(p: Parts): string {
  const out: string[] = ["<?php", "// EasyInvoice API request. PHP 8 with the curl extension."];
  if (p.note) out.push(`// ${p.note}`);
  if (p.auth === "env") {
    out.push(
      "$apiKey = getenv('EASYINVOICE_API_KEY');",
      "if ($apiKey === false || $apiKey === '') {",
      "    fwrite(STDERR, \"Set EASYINVOICE_API_KEY to your API key.\\n\");",
      "    exit(1);",
      "}",
    );
  }
  out.push("", "$headers = [");
  if (p.auth === "env") out.push("    'Authorization: Bearer ' . $apiKey,");
  if (p.auth === "placeholder") out.push(`    ${phpQuote(`Authorization: Bearer ${PLACEHOLDER_KEY}`)},`);
  for (const [name, value] of p.headers) out.push(`    ${phpQuote(`${name}: ${value}`)},`);
  out.push("];", "");
  out.push(`$ch = curl_init(${phpQuote(p.url)});`);
  out.push("curl_setopt_array($ch, [");
  out.push(`    CURLOPT_CUSTOMREQUEST => ${phpQuote(p.method)},`);
  out.push("    CURLOPT_HTTPHEADER => $headers,");
  if (p.body !== undefined) out.push(`    CURLOPT_POSTFIELDS => ${phpQuote(p.body)},`);
  if (p.binaryBody) out.push("    CURLOPT_POSTFIELDS => file_get_contents('request-body.bin'),");
  out.push("    CURLOPT_RETURNTRANSFER => true,", "    CURLOPT_FOLLOWLOCATION => false,", "    CURLOPT_TIMEOUT => 30,", "]);");
  out.push(
    "$body = curl_exec($ch);",
    "if ($body === false) {",
    "    fwrite(STDERR, 'Request failed: ' . curl_error($ch) . \"\\n\");",
    "    exit(1);",
    "}",
    "$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);",
    "echo 'HTTP ', $status, \"\\n\", $body, \"\\n\";",
  );
  return `${out.join("\n")}\n`;
}

function python(p: Parts): string {
  const out: string[] = ['"""EasyInvoice API request. Python 3.9 or newer, standard library only."""'];
  if (p.note) out.push(`# ${p.note}`);
  out.push("import os", "import sys", "import urllib.error", "import urllib.request", "");
  out.push(
    "",
    "class NoRedirect(urllib.request.HTTPRedirectHandler):",
    "    \"\"\"Never follow redirects: the Authorization header must not reach another host.\"\"\"",
    "",
    "    def redirect_request(self, req, fp, code, msg, headers, newurl):",
    "        return None",
    "",
    "",
  );
  if (p.auth === "env") {
    out.push('api_key = os.environ.get("EASYINVOICE_API_KEY")', "if not api_key:", '    sys.exit("Set EASYINVOICE_API_KEY to your API key.")', "");
  }
  out.push("headers = {");
  if (p.auth === "env") out.push('    "Authorization": "Bearer " + api_key,');
  if (p.auth === "placeholder") out.push(`    "Authorization": ${pythonQuote(`Bearer ${PLACEHOLDER_KEY}`)},`);
  for (const [name, value] of p.headers) out.push(`    ${pythonQuote(name)}: ${pythonQuote(value)},`);
  out.push("}");
  if (p.body !== undefined) out.push(`body = ${pythonQuote(p.body)}.encode("utf-8")`);
  else if (p.binaryBody) out.push('with open("request-body.bin", "rb") as f:', "    body = f.read()");
  else out.push("body = None");
  out.push(
    "",
    `request = urllib.request.Request(${pythonQuote(p.url)}, data=body, headers=headers, method=${pythonQuote(p.method)})`,
    "opener = urllib.request.build_opener(NoRedirect)",
    "try:",
    "    with opener.open(request, timeout=30) as response:",
    '        print("HTTP", response.status)',
    '        print(response.read().decode("utf-8", "replace"))',
    "except urllib.error.HTTPError as error:",
    '    print("HTTP", error.code)',
    '    print(error.read().decode("utf-8", "replace"))',
    "except urllib.error.URLError as error:",
    '    sys.exit(f"Request failed: {error.reason}")',
  );
  return `${out.join("\n")}\n`;
}

function javascript(p: Parts): string {
  const out: string[] = ["// EasyInvoice API request. Node.js 18 or newer; save as request.mjs and run: node request.mjs"];
  if (p.note) out.push(`// ${p.note}`);
  if (p.auth === "env") {
    out.push(
      "const apiKey = process.env.EASYINVOICE_API_KEY;",
      "if (!apiKey) {",
      '  console.error("Set EASYINVOICE_API_KEY to your API key.");',
      "  process.exit(1);",
      "}",
    );
  }
  if (p.binaryBody) out.push('import { readFileSync } from "node:fs";');
  out.push("", "const headers = {");
  if (p.auth === "env") out.push("  Authorization: `Bearer ${apiKey}`,");
  if (p.auth === "placeholder") out.push(`  Authorization: ${jsQuote(`Bearer ${PLACEHOLDER_KEY}`)},`);
  for (const [name, value] of p.headers) out.push(`  ${jsQuote(name)}: ${jsQuote(value)},`);
  out.push("};", "");
  out.push(`const response = await fetch(${jsQuote(p.url)}, {`);
  out.push(`  method: ${jsQuote(p.method)},`, "  headers,");
  if (p.body !== undefined) out.push(`  body: ${jsQuote(p.body)},`);
  if (p.binaryBody) out.push('  body: readFileSync("request-body.bin"),');
  out.push('  redirect: "manual", // never follow a redirect with the key', "  signal: AbortSignal.timeout(30_000),", "});");
  out.push('console.log("HTTP", response.status, response.headers.get("x-request-id") ?? "");', "console.log(await response.text());");
  // A static import must come first in a module.
  if (p.binaryBody) {
    const i = out.indexOf('import { readFileSync } from "node:fs";');
    out.splice(i, 1);
    out.splice(1, 0, 'import { readFileSync } from "node:fs";');
  }
  return `${out.join("\n")}\n`;
}

export function generateCode(prepared: PreparedRequest): CodeSamples {
  const p = parts(prepared);
  return { curl: curl(p), php: php(p), python: python(p), javascript: javascript(p) };
}
