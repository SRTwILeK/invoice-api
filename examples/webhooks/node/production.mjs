// EasyInvoice webhook receiver, RECOMMENDED for production. Webhooks are planned, not available yet.
// Node.js 18+, no dependencies. Run it behind your HTTPS reverse proxy.
//
//   node production.mjs
//
// Settings, from the environment:
//   EASYINVOICE_WEBHOOK_SECRET      the endpoint's signing secret (whsec_...)
//   EASYINVOICE_WEBHOOK_SEND_CODE   the code EasyInvoice sends
//   EASYINVOICE_WEBHOOK_RECV_CODE   the code this receiver answers with
//   EASYINVOICE_WEBHOOK_STORE       the folder for received events (one file per event)
//   PORT                            default 4000

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { link, mkdir, open, rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";

const TOLERANCE_SECONDS = 300;
const MAX_BODY_BYTES = 131072; // an event is at most 64 KiB

function setting(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`); // an empty secret would accept forged requests
  return value;
}
const SECRET = setting("EASYINVOICE_WEBHOOK_SECRET");
const SEND = setting("EASYINVOICE_WEBHOOK_SEND_CODE");
const RECV = setting("EASYINVOICE_WEBHOOK_RECV_CODE");
const STORE = setting("EASYINVOICE_WEBHOOK_STORE");
const PORT = Number(process.env.PORT ?? 4000);
await mkdir(STORE, { recursive: true });

/** Compares two texts in constant time. */
function same(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The event, when the request is genuine; otherwise undefined. `raw` is the exact bytes received. */
function verifiedEvent(headers, raw) {
  const id = String(headers["x-easyinvoice-event-id"] ?? "");
  const timestamp = String(headers["x-easyinvoice-timestamp"] ?? "");
  const signatures = String(headers["x-easyinvoice-signature"] ?? "");

  // 1. The signature. During a secret rotation the header holds two values; one match is enough.
  const expected = "v1=" + createHmac("sha256", SECRET).update(`${id}.${timestamp}.`).update(raw).digest("hex");
  if (!signatures.split(",").some((value) => same(value.trim(), expected))) return undefined;

  // 2. The time: an old request may be a replay.
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return undefined;

  // 3. The event: meant for this receiver, and the same id as in the header.
  let event;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof event?.ack_hash !== "string" || !same(event.ack_hash, SEND)) return undefined;
  if (event.id !== id || !/^evt_[0-9A-Z]{26}$/.test(id)) return undefined; // the id becomes a file name
  return event;
}

/** Stores the event once: complete on disk, or not at all. With a database, use a unique key on the event id. */
async function storeOnce({ ack_hash: _code, ...event }) {
  const temporary = path.join(STORE, `.${randomUUID()}.tmp`);
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(event));
    await file.sync();
  } finally {
    await file.close();
  }
  try {
    await link(temporary, path.join(STORE, `${event.id}.json`));
  } catch (error) {
    if (error.code !== "EEXIST") throw error; // EEXIST: a repeated event, already stored
  } finally {
    await rm(temporary, { force: true });
  }
}

createServer(async (req, res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    }
    if (size > MAX_BODY_BYTES) {
      res.writeHead(413).end();
      return;
    }
    const event = verifiedEvent(req.headers, Buffer.concat(chunks));
    if (!event) {
      res.writeHead(400).end();
      return;
    }
    // 4. Store it once, then acknowledge. A repeated event changes nothing and gets the same answer.
    await storeOnce(event);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ acknowledged: true, event_id: event.id, ack_hash: RECV }));
  } catch (error) {
    // Not stored, so not acknowledged: EasyInvoice sends it again later.
    console.error("webhook receiver: the event was not stored:", error.message);
    if (!res.headersSent) res.writeHead(503);
    res.end();
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Listening on http://127.0.0.1:${PORT}/`));

// 5. A separate job takes the stored events, reads the current state through the REST API and does the business work.
//    Never do that work before the answer: EasyInvoice waits at most 10 seconds.
