// The webhook tester: the signature, the sender, the receiver checks, the local receiver and the command line.
// Loopback only, synthetic secrets.

import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { ContractValidator, loadSpecification, redactText } from "@easyinvoice/api-core";
import { CREDENTIAL_PATTERNS } from "../../../scripts/lib/patterns.ts";
import { webhookCli } from "../src/webhooks/cli.ts";
import { judgeReply } from "../src/webhooks/sender.ts";
import { buildDelivery, checkReceiver, newEventId, newTestSecret, sampleEvent, sendDelivery, signatureHeader, startReceiver, verifyDelivery, WEBHOOK_EVENT_TYPES } from "../src/webhooks/index.ts";

const ack = { send: "send-code", receive: "recv-code" };
const body = (): string => JSON.stringify(sampleEvent("invoice.issued", "2026-12-17.r19").body);
const opened: Server[] = [];
after(() => opened.forEach((s) => (s.closeAllConnections(), s.close())));

type Answer = { status: number; body?: string; headers?: Record<string, string> };
async function endpoint(answer: (headers: IncomingHttpHeaders, body: string) => Answer): Promise<string> {
  const server = createServer((req, res) => {
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      const a = answer(req.headers, text);
      res.writeHead(a.status, a.headers);
      res.end(a.body ?? "");
    });
  });
  opened.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
}

/** A reply that acknowledges whatever arrived. */
const acknowledge = (h: IncomingHttpHeaders): Answer => ({ status: 200, body: JSON.stringify({ acknowledged: true, event_id: h["x-easyinvoice-event-id"], ack_hash: ack.receive }) });

describe("webhook signature", () => {
  // Synthetic values, computed by the server's implementation.
  const id = "evt_0TESTVECT0R000000000000000";
  const secret = "whsec_TEST-vector-not-a-real-secret-000000000000";
  const previous = "whsec_TEST-vector-previous-secret-0000000000000";
  const codes = { send: "send-TEST-vector-01", receive: "recv-TEST-vector-01" };
  const event = `{"id":"${id}","type":"invoice.issued","created_at":"2026-12-18T16:00:00Z","contract":"2026-12-18.r21","environment":"demo","integration_id":null,"data":{"invoice_id":1042,"kind":"invoice","type_code":"380","number":"17-1-1","date_issued":"2026-12-18","issued_at":"2026-12-18T15:59:58Z","currency":"EUR","parent_id":null}}`;
  const current = "v1=040230ddfb45c8b77b1d263241603d671120ea7d4bbb09c4262225725f5b434f";

  it("matches the server's vector for a complete request and for a secret rotation", () => {
    const { sent } = buildDelivery({ url: "http://127.0.0.1:1/", secret, body: event, timestamp: 1797609600, ack: codes });
    assert.equal(sent.body, `{"ack_hash":"send-TEST-vector-01",${event.slice(1)}`);
    assert.equal(sent.headers["X-EasyInvoice-Signature"], current);
    const rotation = `${current}, v1=1b9ce44feb2ae8b8e90e098f2963e766b0f31de87d671cd7da4e822f750193d0`;
    assert.equal(signatureHeader([secret, previous], id, 1797609600, sent.body), rotation);
    for (const s of [secret, previous]) assert.equal(verifyDelivery({ secret: s, body: sent.body, eventId: id, timestamp: "1797609600", signature: rotation, sendCode: codes.send, now: 1797609600 }).ok, true);
  });

  it("judges every answer of the server's vectors with the same result and code", () => {
    const answer = (patch: object = {}): string => JSON.stringify({ acknowledged: true, event_id: id, ack_hash: codes.receive, ...patch });
    for (const [status, text, verdict, code] of [
      [200, answer(), "delivered", undefined],
      [202, answer({ note: "queued" }), "delivered", undefined],
      [204, "", "not-acknowledged", "ack_missing"],
      [200, "OK", "not-acknowledged", "ack_invalid_json"],
      [200, "{}", "not-acknowledged", "ack_missing_fields"],
      [200, "[]", "not-acknowledged", "ack_missing_fields"],
      [200, answer({ acknowledged: "true" }), "not-acknowledged", "ack_not_acknowledged"],
      [200, answer({ acknowledged: false }), "not-acknowledged", "ack_not_acknowledged"],
      [200, answer({ event_id: "evt_0000000000000000000000000Z" }), "not-acknowledged", "ack_event_mismatch"],
      [200, answer({ ack_hash: codes.send }), "not-acknowledged", "ack_hash_mismatch"],
      [200, answer({ ack_hash: `${codes.receive} ` }), "not-acknowledged", "ack_hash_mismatch"],
      [200, answer({ note: "x".repeat(4100) }), "not-acknowledged", "ack_too_large"],
      [302, "", "failed", "redirect_refused"],
      [401, "", "failed", "http_401"],
      [404, "", "failed", "http_404"],
      [410, "", "failed", "http_410"],
      [408, "", "retry", "http_408"],
      [429, "", "retry", "http_429"],
      [503, "", "retry", "http_503"],
    ] as const) {
      const r = judgeReply({ status, error: undefined, body: text }, id, codes);
      assert.deepEqual([r.verdict, r.code], [verdict, code], `${status} ${text.slice(0, 80)}`);
    }
    const none = judgeReply({ status: undefined, error: "timeout", body: "" }, id, codes);
    assert.deepEqual([none.verdict, none.code], ["retry", "timeout"]);
  });

  it("is verified over the raw body, with a clock window in both directions", () => {
    const secret = newTestSecret();
    const eventId = newEventId();
    const text = JSON.stringify({ ack_hash: ack.send, id: eventId, type: "webhook.test", data: {} });
    const at = 1_800_000_000;
    const v = (patch: object) => verifyDelivery({ secret, body: text, eventId, timestamp: String(at), signature: signatureHeader([secret], eventId, at, text), now: at, sendCode: ack.send, ...patch });
    assert.equal(v({}).ok, true);
    assert.equal(v({ now: at + 300 }).ok, true);
    for (const now of [at + 301, at - 301]) {
      assert.equal(v({ now }).ok, false);
      assert.equal(v({ now }).signatureValid, true, "an old delivery still shows that its signature is right");
    }
    assert.equal(v({ body: JSON.stringify(JSON.parse(text), null, 1) }).signatureValid, false, "a rewritten body");
    assert.equal(v({ secret: newTestSecret() }).signatureValid, false);
    assert.equal(v({ signature: "" }).ok, false);
    assert.equal(v({ signature: signatureHeader([newTestSecret(), secret], eventId, at, text) }).ok, true, "rotation");
    assert.equal(v({ sendCode: "x" }).ok, false);
  });
});

it("a webhook secret is redacted, and the public content scan finds it", () => {
  const secret = newTestSecret();
  assert.equal(redactText(`key ${secret}.`), "key [REDACTED].");
  assert.ok(CREDENTIAL_PATTERNS.some((p) => new RegExp(p.regex.source).test(`x ${secret}"`)));
});

describe("webhook samples", () => {
  const registry = loadSpecification(readFileSync(path.resolve(import.meta.dirname, "..", "..", "..", "openapi", "openapi.json"), "utf8"), { type: "release" });
  const contract = registry.contract.revision ?? "";

  it("exist for every event type, complete and with a new id each time", () => {
    for (const t of WEBHOOK_EVENT_TYPES) {
      const s = sampleEvent(t, contract).body;
      assert.deepEqual(Object.keys(s), ["id", "type", "created_at", "contract", "environment", "integration_id", "data"]);
      assert.match(String(s.id), /^evt_[0-9A-HJKMNP-TV-Z]{26}$/);
      assert.notEqual(s.id, sampleEvent(t, contract).body.id);
    }
  });

  it("carry an operation that the published contract accepts", () => {
    const data = sampleEvent("operation.state_changed", contract).body.data as { operation: unknown };
    const op = registry.get("operationGet");
    assert.ok(op);
    const r = new ContractValidator(registry).validateResponse(op, 200, "application/json", { json: data.operation, empty: false });
    assert.deepEqual(r.issues, []);
  });
});

describe("webhook sender", () => {
  it("sends the default values, and whatever the developer overwrites", () => {
    const base = { url: "http://127.0.0.1:1/hook", secret: "s3cret-value", body: '{ "id": "evt_A", "type": "x", "data": {}, "ack_hash": "old" }', ack };
    const d = buildDelivery(base);
    assert.equal(d.sent.body, '{"ack_hash":"send-code","id":"evt_A","type":"x","data":{}}');
    assert.equal(d.sent.headers["X-EasyInvoice-Event-Id"], "evt_A");
    assert.equal(d.sent.headers["X-EasyInvoice-Signature"], signatureHeader([base.secret], "evt_A", d.sent.headers["X-EasyInvoice-Timestamp"] ?? "", d.sent.body), "the signature covers the bytes sent");
    const o = buildDelivery({ ...base, eventId: "evt_B", timestamp: 5, signature: "v1=mine" });
    assert.deepEqual([o.sent.headers["X-EasyInvoice-Event-Id"], o.sent.headers["X-EasyInvoice-Timestamp"], o.sent.headers["X-EasyInvoice-Signature"]], ["evt_B", "5", "v1=mine"]);
    assert.equal(o.warnings.length, 1);
    assert.equal(buildDelivery({ ...base, body: "not json" }).sent.body, "not json");
  });

  it("refuses an unsafe or unusable target", () => {
    for (const url of ["http://example.com/hook", "ftp://127.0.0.1/", "https://user:pw@example.com/", "nothing"]) {
      assert.throws(() => buildDelivery({ url, secret: "s", body: "{}", ack }), /receiver|http/i, url);
    }
    const codes = (send: string, receive: string) => () => buildDelivery({ url: "http://127.0.0.1/", secret: "s", body: "{}", ack: { send, receive } });
    assert.throws(codes("same-code", "same-code"), /differ/);
    for (const bad of ["short", "", " leading-space", "trailing-space ", "x".repeat(129), "not-ascii-é"]) assert.throws(codes(bad, "recv-code"), /SEND code/, bad);
    assert.doesNotThrow(codes("x".repeat(128), "12345678"));
    assert.throws(() => buildDelivery({ url: "http://127.0.0.1/", secret: "s", body: "{}", ack, eventId: "a\r\nX: y" }), /header/);
  });

  it("judges the reply as the server does, and never follows a redirect or shows the secret", async () => {
    let followed = false;
    const target = await endpoint(() => ((followed = true), { status: 200 }));
    const secret = newTestSecret();
    const verdict = async (a: Answer) => sendDelivery({ url: await endpoint(() => a), secret, body: body(), ack });
    assert.equal((await sendDelivery({ url: await endpoint(acknowledge), secret, body: body(), ack })).verdict, "delivered");
    assert.equal((await verdict({ status: 302, headers: { Location: target } })).verdict, "failed");
    assert.equal(followed, false);
    for (const s of [408, 429, 503]) assert.equal((await verdict({ status: s })).verdict, "retry");
    assert.equal((await verdict({ status: 401 })).verdict, "failed");
    for (const a of [{ status: 200 }, { status: 204 }, { status: 200, body: `{"acknowledged":"true"}` }]) assert.equal((await verdict(a)).verdict, "not-acknowledged");
    assert.ok(!(await verdict({ status: 200, body: `echo ${secret}` })).replyBody.includes(secret));
    const wrong = await sendDelivery({ url: await endpoint((h) => ({ status: 200, body: JSON.stringify({ acknowledged: true, event_id: h["x-easyinvoice-event-id"], ack_hash: ack.send }) })), secret, body: body(), ack });
    assert.match(wrong.explanation, /repeats the SEND code/);
    const none = await sendDelivery({ url: "http://127.0.0.1:1/", secret, body: body(), ack });
    assert.deepEqual([none.verdict, none.error, none.code], ["retry", "connect_refused", "connect_failed"]);
  });
});

describe("local receiver replies", () => {
  it("makes each fault on purpose, marks repeats, and still refuses a forged event", async () => {
    const secret = newTestSecret();
    const r = await startReceiver({ secret, ack });
    try {
      assert.equal(r.reply, "correct");
      const send = (extra: object = {}) => sendDelivery({ url: r.url, secret, body: text, ack, ...extra });
      const text = body();
      for (const [mode, verdict, reason] of [
        ["correct", "delivered", /./],
        ["missing-ack", "not-acknowledged", /lacks acknowledged/],
        ["wrong-recv", "not-acknowledged", /not the RECV code/],
        ["wrong-event-id", "not-acknowledged", /event_id/],
        ["503", "retry", /503/],
      ] as const) {
        r.setReply(mode);
        const d = await send();
        assert.equal(d.verdict, verdict, mode);
        assert.match(d.explanation, reason, mode);
        assert.equal(r.deliveries()[0]?.fault, mode === "correct" ? undefined : mode);
        assert.equal(r.deliveries()[0]?.duplicate, mode !== "correct");
      }
      const forged = await send({ signature: "v1=00" });
      assert.equal(forged.status, 401);
      assert.equal(r.deliveries()[0]?.fault, undefined);
    } finally {
      await r.close();
    }
  });

  it("can leave the sender without a reply, and still closes at once", async () => {
    const secret = newTestSecret();
    let arrived = (): void => {};
    const got = new Promise<void>((resolve) => (arrived = resolve));
    const r = await startReceiver({ secret, ack, reply: "timeout", onDelivery: () => arrived() });
    const pending = sendDelivery({ url: r.url, secret, body: body(), ack });
    await got;
    assert.equal(r.deliveries()[0]?.repliedStatus, undefined);
    await r.close();
    const d = await pending;
    assert.deepEqual([d.verdict, d.status], ["retry", undefined]);
  });
});

describe("receiver checks", () => {
  const statuses = (c: Awaited<ReturnType<typeof checkReceiver>>) => Object.fromEntries(c.map((x) => [x.id, x.status]));

  it("pass against a correct receiver", async () => {
    const secret = newTestSecret();
    const r = await startReceiver({ secret, ack });
    try {
      const checks = await checkReceiver({ url: r.url, secret, body: body(), ack });
      assert.equal(checks.length, 8);
      assert.deepEqual(checks.filter((c) => c.status !== "PASS").map((c) => `${c.id}: ${c.actual}`), []);
      assert.equal(r.deliveries().filter((d) => d.duplicate).length, 1, "a repeat is acknowledged again");
    } finally {
      await r.close();
    }
  });

  it("fail against a receiver that checks nothing", async () => {
    const s = statuses(await checkReceiver({ url: await endpoint(acknowledge), secret: newTestSecret(), body: body(), ack }));
    assert.deepEqual(s, { valid: "PASS", repeat: "PASS", rotation: "PASS", "wrong-signature": "FAIL", "no-signature": "FAIL", "changed-body": "FAIL", "old-timestamp": "FAIL", "future-timestamp": "FAIL" });
  });

  it("find a receiver that checks the signature but not the time", async () => {
    const secret = newTestSecret();
    const url = await endpoint((h, text) => (verifyDelivery({ secret, body: text, eventId: String(h["x-easyinvoice-event-id"] ?? ""), timestamp: String(h["x-easyinvoice-timestamp"] ?? ""), signature: String(h["x-easyinvoice-signature"] ?? ""), sendCode: ack.send }).signatureValid ? acknowledge(h) : { status: 401 }));
    const s = statuses(await checkReceiver({ url, secret, body: body(), ack }));
    assert.deepEqual(Object.entries(s).filter(([, v]) => v === "FAIL").map(([k]) => k), ["old-timestamp", "future-timestamp"]);
  });

  it("never count the refusals of a receiver that refuses everything", async () => {
    const s = statuses(await checkReceiver({ url: await endpoint(() => ({ status: 401 })), secret: newTestSecret(), body: body(), ack }));
    assert.equal(s.valid, "FAIL");
    assert.equal(Object.values(s).filter((v) => v === "SKIPPED").length, 7);
  });
});

describe("webhook command line", () => {
  const run = async (argv: string[], env: NodeJS.ProcessEnv = {}) => {
    const lines: string[] = [];
    const code = await webhookCli(argv, env, (l) => lines.push(l));
    return { code, out: lines.join("\n") };
  };

  it("prints a sample with overwritten fields", async () => {
    const r = await run(["sample", "--event", "payment.recorded", "--set", "data.amount=12.50", "--set", "data.invoice_id=7"]);
    assert.equal(r.code, 0);
    const data = (JSON.parse(r.out) as { data: { amount: unknown; invoice_id: unknown } }).data;
    assert.deepEqual([data.amount, data.invoice_id], ["12.50", 7]);
  });

  it("checks a receiver, and refuses wrong input without sending", async () => {
    const secret = newTestSecret();
    const r = await startReceiver({ secret, ack: { send: "test-send-code", receive: "test-recv-code" } });
    try {
      const ok = await run(["check", "--url", r.url], { EASYINVOICE_WEBHOOK_SECRET: secret });
      assert.equal(ok.code, 0, ok.out);
      assert.match(ok.out, /8 passed, 0 failed/);
      assert.ok(!ok.out.includes(secret));
      const before = r.deliveries().length;
      assert.equal((await run(["check", "--url", r.url])).code, 2);
      assert.equal((await run(["send", "--url", r.url, "--event", "nope"], { EASYINVOICE_WEBHOOK_SECRET: secret })).code, 2);
      assert.equal((await run(["send", "--url", r.url, "--set", "nope.x=1"], { EASYINVOICE_WEBHOOK_SECRET: secret })).code, 2);
      assert.equal((await run(["listen", "--reply", "nope"])).code, 2);
      assert.equal(r.deliveries().length, before);
    } finally {
      await r.close();
    }
  });
});
