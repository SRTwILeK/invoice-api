// The Webhooks page's local interface: samples, sending, receiver checks, verification and the test receiver.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { explorer, type Client } from "./helpers.ts";

const secret = ["whsec", "synthetic-explorer-test"].join("_");
const ack = { send: "send-code", receive: "recv-code" };
let c: Client;
before(async () => {
  c = await explorer();
});
after(() => c.ex.close());

describe("Explorer webhook tester", () => {
  it("checks a receiver end to end, and never returns the secret", async () => {
    const samples = (await c.call<{ samples: Array<{ type: string; body: object }> }>("GET", "/webhook-samples")).body.samples;
    assert.equal(samples.length, 10);
    const started = await c.call<{ running: boolean; url: string }>("POST", "/webhook-receiver", { secret, ack });
    assert.equal(started.status, 201);
    assert.match(started.body.url, /^http:\/\/127\.0\.0\.1:\d+\//);
    const base = { url: started.body.url, secret, ack, body: JSON.stringify(samples[0]?.body) };
    const checks = await c.call<{ checks: Array<{ status: string }> }>("POST", "/webhook-checks", base);
    assert.deepEqual(checks.body.checks.map((x) => x.status), Array(8).fill("PASS"));
    const sent = await c.call<{ verdict: string; sent: { headers: Record<string, string>; body: string } }>("POST", "/webhook-send", base);
    assert.equal(sent.body.verdict, "delivered");
    const { headers, body } = sent.body.sent;
    const verified = await c.call<{ ok: boolean }>("POST", "/webhook-verify", { secret, sendCode: ack.send, body, eventId: headers["X-EasyInvoice-Event-Id"], timestamp: headers["X-EasyInvoice-Timestamp"], signature: headers["X-EasyInvoice-Signature"] });
    assert.equal(verified.body.ok, true);
    const got = await c.call<{ deliveries: unknown[] }>("GET", "/webhook-receiver");
    assert.equal(got.body.deliveries.length, 9);
    for (const r of [started, checks, sent, verified, got]) assert.ok(!r.text.includes(secret));
    assert.equal((await c.call<{ reply: string }>("PUT", "/webhook-receiver", { reply: "wrong-recv" })).body.reply, "wrong-recv");
    assert.equal((await c.call<{ verdict: string }>("POST", "/webhook-send", base)).body.verdict, "not-acknowledged");
    assert.equal((await c.call("PUT", "/webhook-receiver", { reply: "nope" })).status, 400);
    assert.equal((await c.call<{ running: boolean }>("DELETE", "/webhook-receiver")).body.running, false);
    await assert.rejects(fetch(started.body.url, { method: "POST" }));
  });

  it("explains wrong input, and needs the session token", async () => {
    const r = await c.call<{ error: { code: string; message: string } }>("POST", "/webhook-send", { url: "http://example.com/", secret, ack, body: "{}" });
    assert.equal(r.status, 400);
    assert.match(r.body.error.message, /https/);
    assert.equal((await c.call("POST", "/webhook-send", { url: "http://127.0.0.1:1/", secret, ack, body: "{}", timestamp: "soon" })).status, 400);
    assert.equal((await c.call("POST", "/webhook-receiver", { secret }, { "X-Explorer-Session": "wrong" })).status, 403);
  });
});
