// The signed delivery format of EasyInvoice webhooks, and synthetic sample events.
//
// PLANNED: the format is accepted (contract revision 2026-12-18.r21), but the published contract has no webhooks and no
// server sends them yet. Nothing here calls an EasyInvoice server.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { AckCodes, VerifyInput, VerifyResult, VerifyStep, WebhookEventType, WebhookSample } from "./types.ts";

export const HEADER_EVENT_ID = "X-EasyInvoice-Event-Id";
export const HEADER_TIMESTAMP = "X-EasyInvoice-Timestamp";
export const HEADER_SIGNATURE = "X-EasyInvoice-Signature";
export const USER_AGENT = "EasyInvoice-Webhooks/1";
/** How far a timestamp may be from the receiver's clock, in either direction. */
export const TOLERANCE_SECONDS = 300;

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A new event id: `evt_` and 26 base32 characters. */
export function newEventId(): string {
  return `evt_${[...randomBytes(26)].map((b) => ALPHABET[b % 32]).join("")}`;
}

/** A random signing secret for tests. It belongs to no EasyInvoice endpoint. */
export function newTestSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}

/** Lower-case hex HMAC-SHA256 over `event id.timestamp.raw body`; the key is the whole secret text. */
export function signatureHex(secret: string, eventId: string, timestamp: number | string, body: string | Uint8Array): string {
  return createHmac("sha256", secret).update(`${eventId}.${timestamp}.`).update(body).digest("hex");
}

/** The signature header: one `v1=` per secret in force, the current one first. */
export function signatureHeader(secrets: readonly string[], eventId: string, timestamp: number | string, body: string | Uint8Array): string {
  return secrets.map((s) => `v1=${signatureHex(s, eventId, timestamp, body)}`).join(", ");
}

export function parseObject(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Checks a delivery the way a receiver must: over the raw body, in constant time, with a clock window. */
export function verifyDelivery(input: VerifyInput): VerifyResult {
  const steps: VerifyStep[] = [];
  const add = (id: VerifyStep["id"], title: string, ok: boolean, detail: string): void => void steps.push({ id, title, ok, detail });

  const missing = [
    [HEADER_EVENT_ID, input.eventId],
    [HEADER_TIMESTAMP, input.timestamp],
    [HEADER_SIGNATURE, input.signature],
  ].filter(([, v]) => !v).map(([n]) => n);
  add("headers", "Headers", missing.length === 0, missing.length === 0 ? "All three webhook headers are present." : `Missing: ${missing.join(", ")}.`);

  const given = input.signature.split(",").map((p) => p.trim()).filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const expected = Buffer.from(signatureHex(input.secret, input.eventId, input.timestamp, input.body));
  const matches = given.map((g) => {
    const b = Buffer.from(g);
    return b.byteLength === expected.byteLength && timingSafeEqual(b, expected);
  });
  const index = matches.indexOf(true);
  const signatureValid = input.secret !== "" && missing.length === 0 && index >= 0;
  add("signature", "Signature", signatureValid, signatureValid
    ? given.length > 1 ? `Signature ${index + 1} of ${given.length} matches this secret (a secret rotation is in progress).` : "The signature matches the secret and the raw body."
    : given.length === 0 ? "The header holds no v1 signature."
    : "No signature matches. Check the secret, and that the body is the raw bytes as received, not parsed and written again.");

  const now = input.now ?? Math.floor(Date.now() / 1000);
  const age = /^\d{1,12}$/.test(input.timestamp) ? now - Number(input.timestamp) : undefined;
  add("timestamp", "Timestamp", age !== undefined && Math.abs(age) <= TOLERANCE_SECONDS, age === undefined
    ? "The timestamp is not a number of unix seconds."
    : `${Math.abs(age)} s ${age < 0 ? "ahead of" : "behind"} the time of this check; a receiver allows ${TOLERANCE_SECONDS} s.`);

  const body = parseObject(input.body);
  const complete = body !== undefined && typeof body.id === "string" && typeof body.type === "string" && "data" in body;
  add("body", "Body", complete, body === undefined ? "The body is not a JSON object." : complete ? `An event of type ${String(body.type)}.` : "The event lacks id, type or data.");
  add("event-id", "Event id", body !== undefined && body.id === input.eventId, body !== undefined && body.id === input.eventId ? "The body and the header name the same event." : "The body's id differs from the event id header.");
  const codeOk = body !== undefined && body.ack_hash === input.sendCode;
  add("send-code", "SEND code", codeOk, codeOk ? "The body carries the agreed SEND code." : "The body's ack_hash is not the agreed SEND code.");
  return { ok: steps.every((s) => s.ok), signatureValid, steps };
}

/** Why a pair of codes cannot be used; undefined when it can. Codes are compared exactly, never trimmed. */
export function ackCodesProblem(ack: AckCodes): string | undefined {
  for (const [name, code] of [["SEND", ack.send], ["RECV", ack.receive]] as const) {
    if (!/^[\x21-\x7e][\x20-\x7e]{6,126}[\x21-\x7e]$/.test(code)) return `The ${name} code needs 8 to 128 ordinary (ASCII) characters, without a space at either end.`;
  }
  return ack.send === ack.receive ? "The SEND and the RECV code must differ." : undefined;
}

/** The transmitted body: the SEND code first, then the event. */
export function transmittedBody(event: Readonly<Record<string, unknown>>, ack: AckCodes): string {
  const { ack_hash: _replaced, ...rest } = event;
  return JSON.stringify({ ack_hash: ack.send, ...rest });
}

/** Why a reply body does not acknowledge the event, with the code EasyInvoice records; undefined when it does. */
export function acknowledgementProblem(reply: string, eventId: string, ack: AckCodes): { code: string; detail: string } | undefined {
  const no = (code: string, detail: string) => ({ code, detail });
  if (Buffer.byteLength(reply) > 4096) return no("ack_too_large", "the acknowledgement is larger than 4096 bytes");
  if (reply.trim() === "") return no("ack_missing", "the reply is empty");
  try {
    JSON.parse(reply);
  } catch {
    return no("ack_invalid_json", "the reply is not JSON");
  }
  const r = parseObject(reply);
  const missing = ["acknowledged", "event_id", "ack_hash"].filter((k) => !r || !Object.hasOwn(r, k));
  if (!r || missing.length > 0) return no("ack_missing_fields", `the reply lacks ${missing.join(", ")}`);
  if (r.acknowledged !== true) return no("ack_not_acknowledged", "`acknowledged` is not true (the JSON value, not a text)");
  if (r.event_id !== eventId) return no("ack_event_mismatch", "`event_id` is not the id of this event");
  if (r.ack_hash === ack.receive) return undefined;
  return no("ack_hash_mismatch", r.ack_hash === ack.send ? "`ack_hash` repeats the SEND code; it must be the RECV code" : "`ack_hash` is not the RECV code");
}

const DESCRIPTIONS: Record<WebhookEventType, string> = {
  "operation.state_changed": "An operation of the integration changed its state",
  "invoice.issued": "A document was issued",
  "invoice.revised": "An issued document got a new revision",
  "payment.recorded": "A payment was recorded",
  "payment.updated": "A recorded payment was changed",
  "payment.deleted": "A recorded payment was deleted",
  "invoice.payment_status_changed": "The payment status of a document changed",
  "fiscalization.status_changed": "The fiscalization status of a document changed",
  "eracun.status_changed": "The eRačun status of a document changed",
  "webhook.test": "The test event an administrator sends",
};

export const WEBHOOK_EVENT_TYPES = Object.keys(DESCRIPTIONS) as WebhookEventType[];

/** A complete sample event with synthetic data and a new id. */
export function sampleEvent(type: WebhookEventType, contract: string, now: Date = new Date()): WebhookSample {
  const at = `${now.toISOString().slice(0, 19)}Z`;
  const day = at.slice(0, 10);
  const payment = { invoice_id: 1042, payment_id: 311, amount: "125.00", currency: "EUR", paid_on: day, method: "bank", system_kind: null };
  const step = (name: string, state: string, attempts: number, done: string | null) => ({ name, state, code: null, reason: null, attempts, next_attempt_at: null, legal_deadline_at: null, last_code: null, at: done });
  const data: Record<WebhookEventType, Record<string, unknown>> = {
    "operation.state_changed": {
      operation_id: "op_0example0000000001",
      previous_state: "external_pending",
      state: "completed",
      operation: {
        id: "op_0example0000000001",
        type: "invoice.issue",
        state: "completed",
        resource: { type: "invoice", id: 1042, number: "17-1-1" },
        steps: [
          step("issue", "completed", 1, at),
          step("fiscalization", "completed", 1, at),
          step("eracun", "not_required", 0, null),
        ],
        attention: null,
        simulation: { fiscalization: "success", eracun: "accepted" },
        poll_after_seconds: null,
        request_id: "req_0example0000000000000005",
        simulated: true,
        revoked_during_operation: false,
        created_at: at,
        updated_at: at,
      },
    },
    "invoice.issued": { invoice_id: 1042, kind: "invoice", type_code: "380", number: "17-1-1", date_issued: day, issued_at: at, currency: "EUR", parent_id: null },
    "invoice.revised": { invoice_id: 1042, revision: 2, revised_at: at },
    "payment.recorded": payment,
    "payment.updated": { ...payment, amount: "150.00" },
    "payment.deleted": { invoice_id: 1042, payment_id: 311 },
    "invoice.payment_status_changed": { invoice_id: 1042, previous_status: "unpaid", status: "paid" },
    "fiscalization.status_changed": { invoice_id: 1042, previous_status: "pending", status: "confirmed" },
    "eracun.status_changed": { invoice_id: 1042, previous_status: "pending", status: "completed" },
    "webhook.test": { endpoint_id: 1, test: true, note: "A test event sent by an administrator. It carries no business data." },
  };
  const owned = type === "operation.state_changed" || type === "webhook.test";
  return {
    type,
    description: DESCRIPTIONS[type],
    body: { id: newEventId(), type, created_at: at, contract, environment: "demo", integration_id: owned ? 1 : null, data: data[type] },
  };
}

export function isWebhookEventType(v: string): v is WebhookEventType {
  return Object.hasOwn(DESCRIPTIONS, v);
}
