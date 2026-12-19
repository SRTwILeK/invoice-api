// Tests of the webhook receiver examples: each runs as its own process on the loopback interface and is checked with
// the webhook tester. The secret and the codes are synthetic. Also checks the signature example in the guide.

import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { checkReceiver, newTestSecret, sampleEvent, sendDelivery, signatureHeader, WEBHOOK_EVENT_TYPES } from "../../packages/test-runner/src/webhooks/index.ts";
import { ROOT } from "../contract/helpers.ts";

const EXAMPLES = path.join(ROOT, "examples", "webhooks");
const ack = { send: "example-send-code", receive: "example-recv-code" };
const secret = newTestSecret();
const event = (type: (typeof WEBHOOK_EVENT_TYPES)[number] = "invoice.issued"): string => JSON.stringify(sampleEvent(type, "2026-12-18.r21").body);

function phpProblem(): string | false {
  try {
    execFileSync("php", ["-r", "exit(PHP_VERSION_ID >= 80100 && extension_loaded('pdo_sqlite') ? 0 : 1);"], { stdio: "ignore" });
    return false;
  } catch {
    return "php 8.1+ with pdo_sqlite is not installed";
  }
}
const noPhp = phpProblem();

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

interface Running { url: string; child: ChildProcess; output: () => string }

async function start(language: "php" | "node", file: string, store: string, patch: Record<string, string> = {}): Promise<Running> {
  const port = await freePort();
  const script = path.join(EXAMPLES, language, file);
  const [command, args] = language === "php" ? ["php", ["-S", `127.0.0.1:${port}`, script]] as const : [process.execPath, [script]] as const;
  const child = spawn(command, args, {
    env: { ...process.env, PORT: String(port), EASYINVOICE_WEBHOOK_SECRET: secret, EASYINVOICE_WEBHOOK_SEND_CODE: ack.send, EASYINVOICE_WEBHOOK_RECV_CODE: ack.receive, EASYINVOICE_WEBHOOK_STORE: store, ...patch },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let text = "";
  child.stdout.on("data", (d: Buffer) => (text += d));
  child.stderr.on("data", (d: Buffer) => (text += d));
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; ; i++) {
    const up = await fetch(url, { method: "POST", body: "" }).then((r) => r.arrayBuffer()).then(() => true, () => false);
    if (up) return { url, child, output: () => text };
    if (i > 100 || child.exitCode !== null) {
      child.kill();
      throw new Error(`the example did not start: ${text}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function stop(r: Running | undefined): Promise<void> {
  if (!r || r.child.exitCode !== null || r.child.signalCode !== null) return;
  const gone = new Promise((resolve) => r.child.once("exit", resolve));
  r.child.kill();
  await gone;
}

for (const language of ["php", "node"] as const) {
  describe(`${language} webhook receivers`, { skip: language === "php" ? noPhp : false }, () => {
    let dir = "";
    let store = "";
    let production: Running | undefined;
    let minimal: Running | undefined;
    before(async () => {
      dir = mkdtempSync(path.join(tmpdir(), "webhook-example-"));
      store = path.join(dir, language === "php" ? "events.sqlite" : "events");
      [production, minimal] = await Promise.all([start(language, language === "php" ? "production.php" : "production.mjs", store), start(language, language === "php" ? "minimal.php" : "minimal.mjs", store)]);
    });
    after(async () => {
      await Promise.all([stop(production), stop(minimal)]);
      rmSync(dir, { recursive: true, force: true });
    });

    /** The ids and stored texts of the events the production receiver kept. */
    function stored(): Array<[string, string]> {
      if (language === "node") return readdirSync(store).map((f) => [path.basename(f, ".json"), readFileSync(path.join(store, f), "utf8")]);
      const code = "echo json_encode((new PDO('sqlite:' . $argv[1]))->query('SELECT id, body FROM webhook_events')->fetchAll(PDO::FETCH_NUM));";
      return JSON.parse(execFileSync("php", ["-r", code, store], { encoding: "utf8" })) as Array<[string, string]>;
    }

    test("the production receiver passes every check of the webhook tester", async () => {
      const checks = await checkReceiver({ url: production!.url, secret, body: event(), ack });
      assert.deepEqual(checks.filter((c) => c.status !== "PASS").map((c) => [c.id, c.actual]), []);
      assert.ok(checks.length >= 8);
    });

    test("it accepts every event type and stores a repeated event once, without the code", async () => {
      for (const type of WEBHOOK_EVENT_TYPES) {
        const r = await sendDelivery({ url: production!.url, secret, body: event(type), ack });
        assert.equal(r.verdict, "delivered", `${type}: ${r.explanation}`);
      }
      const body = event();
      const id = (JSON.parse(body) as { id: string }).id;
      const results = await Promise.all([1, 2, 3].map(() => sendDelivery({ url: production!.url, secret, body, ack })));
      assert.deepEqual(results.map((r) => r.verdict), ["delivered", "delivered", "delivered"]);
      const rows = stored().filter(([i]) => i === id);
      assert.equal(rows.length, 1);
      assert.deepEqual(JSON.parse(rows[0]![1]), JSON.parse(body));
    });

    test("it refuses a wrong SEND code, and keeps the secret and the codes out of its output", async () => {
      const r = await sendDelivery({ url: production!.url, secret, body: event(), ack: { ...ack, send: "another-send-code" } });
      assert.equal(r.status, 400);
      for (const value of [secret, ack.send, ack.receive]) assert.ok(!production!.output().includes(value));
    });

    test("an event that cannot be stored is not acknowledged and is sent again later", async () => {
      const own = mkdtempSync(path.join(tmpdir(), "webhook-example-"));
      const broken = path.join(own, "store");
      const r = await start(language, language === "php" ? "production.php" : "production.mjs", language === "php" ? path.join(own, "missing", "events.sqlite") : broken);
      try {
        if (language === "node") rmSync(broken, { recursive: true });
        const result = await sendDelivery({ url: r.url, secret, body: event(), ack });
        assert.deepEqual([result.verdict, result.code], ["retry", "http_503"]);
      } finally {
        await stop(r);
        rmSync(own, { recursive: true, force: true });
      }
    });

    test("without a secret it accepts nothing", async () => {
      if (language === "node") {
        await assert.rejects(start(language, "production.mjs", store, { EASYINVOICE_WEBHOOK_SECRET: "" }), /Set EASYINVOICE_WEBHOOK_SECRET/);
        return;
      }
      const r = await start(language, "production.php", store, { EASYINVOICE_WEBHOOK_SECRET: "" });
      try {
        assert.equal((await fetch(r.url, { method: "POST", body: event() })).status, 500);
      } finally {
        await stop(r);
      }
    });

    test("the minimal receiver acknowledges, checks the SEND code, and does not notice a forged signature", async () => {
      assert.equal((await sendDelivery({ url: minimal!.url, secret, body: event(), ack })).verdict, "delivered");
      assert.equal((await sendDelivery({ url: minimal!.url, secret, body: event(), ack: { ...ack, send: "another-send-code" } })).status, 400);
      assert.equal((await sendDelivery({ url: minimal!.url, secret: newTestSecret(), body: event(), ack })).verdict, "delivered");
    });
  });
}

test("the signature example in the webhook guide is correct", () => {
  const guide = readFileSync(path.join(ROOT, "docs", "webhooks.md"), "utf8");
  const value = (name: string): string => new RegExp(`^${name} +(\\S.*)$`, "m").exec(guide)?.[1] ?? assert.fail(`no ${name} in the guide`);
  assert.equal(signatureHeader([value("secret")], value("event id"), value("timestamp"), value("body")), value("signature"));
});

test("the event catalogue names every event type and every data field of the samples", () => {
  const page = readFileSync(path.join(ROOT, "docs", "webhook-events.md"), "utf8");
  for (const type of WEBHOOK_EVENT_TYPES) {
    const section = page.split(/^## /m).find((s) => s.startsWith(`\`${type}\``));
    assert.ok(section, `no section for ${type}`);
    const data = sampleEvent(type, "x").body.data as Record<string, unknown>;
    if (type === "payment.updated") continue; // the same fields as payment.recorded
    for (const field of Object.keys(data)) assert.ok(section.includes(`\`${field}\``), `${type}: ${field}`);
  }
});

test("the sample events, and the events in the guide, are valid against the published preview specification", () => {
  interface Entry { post: { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }
  const spec = JSON.parse(readFileSync(path.join(ROOT, "openapi", "openapi-preview.json"), "utf8")) as { webhooks: Record<string, Entry> };
  const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true });
  ajv.addSchema(spec, "preview");
  const check = (pointer: string, value: unknown): void => {
    const validate = ajv.getSchema(`preview${pointer}`) ?? assert.fail(`schema ${pointer} not found`);
    assert.ok(validate(value), `${pointer}: ${JSON.stringify(validate.errors)}`);
  };
  const schemaOf = (type: string): string => Object.values(spec.webhooks[type]!.post.requestBody.content)[0]!.schema.$ref;
  assert.deepEqual(Object.keys(spec.webhooks).sort(), [...WEBHOOK_EVENT_TYPES].sort());
  for (const type of WEBHOOK_EVENT_TYPES) check(schemaOf(type), { ack_hash: ack.send, ...sampleEvent(type, "2026-12-18.r21").body });
  const guide = readFileSync(path.join(ROOT, "docs", "webhooks.md"), "utf8");
  const [sent, answer] = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!) as { type?: string });
  check(schemaOf("invoice.issued"), sent);
  check("#/components/schemas/WebhookAcknowledgement", answer);
});
