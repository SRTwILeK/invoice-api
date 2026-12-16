// Example code generation: never the key; method, URL, headers and body preserved; valid escaping. Each generated
// program is syntax-checked and, where its interpreter is installed, run against the local mock API to prove that
// it sends exactly the prepared request.

import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { ApiClient, createConnection } from "@easyinvoice/api-core";
import { generateCode, jsQuote, phpQuote, pythonQuote, shellQuote } from "../src/server/codegen.ts";
import { startMockApi, type MockApi } from "./mock-api.ts";

const run = promisify(execFile);
const has = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
const PYTHON = ["python3", "python"].find((p) => has(p, ["--version"]));
const PHP = has("php", ["--version"]) && has("php", ["-r", "exit(function_exists('curl_init') ? 0 : 1);"]) ? "php" : undefined;
const SH = process.platform !== "win32" && has("sh", ["-c", "exit 0"]);
const CURL = SH && has("curl", ["--version"]);

const TRICKY = `It's "quoted" \\ back\\slash $HOME \`tick\` \${x} {{y}} €ž 😀   line\nbreak`;

let mock: MockApi;
let dir: string;
before(async () => {
  mock = await startMockApi();
  dir = mkdtempSync(path.join(os.tmpdir(), "explorer-codegen-"));
});
after(async () => {
  await mock.close();
  rmSync(dir, { recursive: true, force: true });
});

function prepared(env: "demo" | "prod" = "demo", negative?: "missing" | "invalid") {
  const client = new ApiClient(createConnection({ name: "m", baseUrl: mock.baseUrl, environment: env }, mock.keys[env]));
  return client.prepare(
    {
      method: "POST",
      path: "/echo",
      query: { q: TRICKY, page: 2 },
      headers: { "X-Note": "a 'single' \"double\" $var" },
      body: { json: { text: TRICKY, n: 1.5, list: [true, null] } },
      idempotencyKey: "11111111-2222-4333-8444-555555555555",
      ...(negative ? { auth: negative } : {}),
    },
    { negative: negative !== undefined },
  );
}

describe("string escaping", () => {
  it("round-trips through each language's literal rules", () => {
    assert.equal(JSON.parse(jsQuote(TRICKY)), TRICKY);
    assert.equal(JSON.parse(pythonQuote(TRICKY)), TRICKY);
    assert.equal(phpQuote("a'b\\c"), "'a\\'b\\\\c'");
    assert.equal(shellQuote("it's"), "'it'\\''s'");
  });
});

describe("generated code", () => {
  it("never contains the key; reads EASYINVOICE_API_KEY instead", () => {
    const code = generateCode(prepared());
    for (const [lang, text] of Object.entries(code)) {
      assert.ok(!text.includes(mock.keys.demo), lang);
      assert.ok(!text.includes(mock.keys.demo.split(".")[1] ?? "§"), lang);
      assert.ok(!text.includes("[REDACTED]"), `${lang}: no redacted placeholder in code`);
      assert.ok(text.includes("EASYINVOICE_API_KEY"), lang);
    }
  });

  it("omits Authorization for a missing-key negative test, and never uses the real key for an invalid-key test", () => {
    const missing = generateCode(prepared("demo", "missing"));
    for (const [lang, text] of Object.entries(missing)) assert.ok(!text.includes("Bearer"), lang);
    const invalid = generateCode(prepared("demo", "invalid"));
    for (const [lang, text] of Object.entries(invalid)) {
      assert.ok(!text.includes(mock.keys.demo), lang);
      assert.ok(text.includes("not-a-real-key"), `${lang}: synthetic placeholder`);
      assert.ok(!/getenv\(|process\.env\.|os\.environ|\$\{EASYINVOICE_API_KEY/.test(text), `${lang}: does not read the real key`);
    }
  });

  it("is syntactically valid", async () => {
    const code = generateCode(prepared());
    const js = path.join(dir, "check.mjs");
    writeFileSync(js, code.javascript);
    await run(process.execPath, ["--check", js]);
    if (PYTHON) {
      const py = path.join(dir, "check.py");
      writeFileSync(py, code.python);
      await run(PYTHON, ["-I", "-c", "import ast,sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())", py]);
    }
    if (PHP) {
      const php = path.join(dir, "check.php");
      writeFileSync(php, code.php);
      await run(PHP, ["-l", php]);
    }
    if (SH) {
      const sh = path.join(dir, "check.sh");
      writeFileSync(sh, code.curl);
      await run("sh", ["-n", sh]);
    }
  });

  const cases: Array<[string, string | false | undefined, (file: string) => [string, string[]]]> = [
    ["JavaScript", process.execPath, (f) => [process.execPath, [f]]],
    ["Python", PYTHON, (f) => [PYTHON as string, ["-I", f]]],
    ["PHP", PHP, (f) => [PHP as string, [f]]],
    ["cURL", CURL ? "sh" : undefined, (f) => ["sh", [f]]],
  ];
  for (const [lang, available, cmd] of cases) {
    it(`${lang}: sends exactly the prepared request`, { skip: available ? false : `${lang} interpreter not installed` }, async () => {
      const p = prepared();
      const code = generateCode(p);
      const text = lang === "JavaScript" ? code.javascript : lang === "Python" ? code.python : lang === "PHP" ? code.php : code.curl;
      const file = path.join(dir, `run-${lang}.${lang === "JavaScript" ? "mjs" : lang === "Python" ? "py" : lang === "PHP" ? "php" : "sh"}`);
      writeFileSync(file, text);
      mock.requests.length = 0;
      const [command, args] = cmd(file);
      const { stdout } = await run(command, args, { env: { ...process.env, EASYINVOICE_API_KEY: mock.keys.demo }, cwd: dir });
      assert.match(stdout, /201/);
      const got = mock.requests[0];
      assert.ok(got, "the mock received the request");
      assert.equal(got.method, "POST");
      assert.equal(`${mock.baseUrl}${got.url}`, p.url);
      assert.equal(got.headers.authorization, `Bearer ${mock.keys.demo}`);
      assert.equal(got.headers["idempotency-key"], "11111111-2222-4333-8444-555555555555");
      assert.equal(got.headers["x-note"], "a 'single' \"double\" $var");
      assert.equal(got.headers["content-type"], "application/json");
      assert.deepEqual(JSON.parse(got.body), { text: TRICKY, n: 1.5, list: [true, null] });
    });
  }
});
