// Sends signed sample events to a developer's own receiver and judges its replies, the way EasyInvoice does: POST,
// no redirects, TLS verification on, 3 s to connect, 10 s in total.

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import { isLoopbackHost, redactText } from "@easyinvoice/api-core";
import { ackCodesProblem, acknowledgementProblem, HEADER_EVENT_ID, HEADER_SIGNATURE, HEADER_TIMESTAMP, newEventId, newTestSecret, parseObject, signatureHeader, TOLERANCE_SECONDS, transmittedBody, USER_AGENT } from "./protocol.ts";
import type { AckCodes, DeliveryResult, DeliveryVerdict, ReceiverCheck, SentDelivery, WebhookSendInput } from "./types.ts";

const CONNECT_TIMEOUT_MS = 3000;
const TOTAL_TIMEOUT_MS = 10_000;
const REPLY_CAP = 64 * 1024;
const MAX_BODY = 64 * 1024;

/** An input the tester refuses; the message is meant for the developer. */
export class WebhookInputError extends Error {}

/** The receiver's address: https, or http on this machine. */
export function receiverUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new WebhookInputError("Enter the full address of your receiver, for example http://127.0.0.1:4000/webhooks.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new WebhookInputError("The receiver address starts with https:// or, on this machine, http://.");
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) throw new WebhookInputError("Plain http is for a receiver on this machine only. Use https for any other address.");
  if (url.username || url.password) throw new WebhookInputError("The receiver address must not contain a user name or password.");
  url.hash = "";
  return url;
}

/** The exact request for an input: the default values, overwritten by whatever the developer gave. */
export function buildDelivery(input: WebhookSendInput): { sent: SentDelivery; eventId: string; warnings: string[] } {
  const url = receiverUrl(input.url);
  if (!input.secret) throw new WebhookInputError("Enter the signing secret, or use a generated test secret.");
  if (/[^\x21-\x7e]/.test(input.secret)) throw new WebhookInputError("The signing secret holds a space or a character that a secret never has.");
  for (const [name, v] of [["event id", input.eventId], ["signature", input.signature]] as const) {
    if (v !== undefined && /[^\x20-\x7e]/.test(v)) throw new WebhookInputError(`The ${name} cannot be sent as a header value.`);
  }
  if (input.timestamp !== undefined && (!Number.isSafeInteger(input.timestamp) || input.timestamp < 0)) throw new WebhookInputError("The timestamp is a number of unix seconds.");
  const codes = ackCodesProblem(input.ack);
  if (codes) throw new WebhookInputError(codes);

  const warnings: string[] = [];
  const parsed = parseObject(input.body);
  if (!parsed) warnings.push("The body is not a JSON object. It was sent unchanged; EasyInvoice always sends a JSON object.");
  const bodyId = typeof parsed?.id === "string" && /^[\x21-\x7e]+$/.test(parsed.id) ? parsed.id : undefined;
  const eventId = input.eventId || bodyId || newEventId();
  if (parsed && parsed.id !== eventId) warnings.push("The body's id differs from the event id header. In a real delivery they are equal.");
  const body = parsed ? transmittedBody(parsed, input.ack) : input.body;
  if (Buffer.byteLength(body) > MAX_BODY) throw new WebhookInputError("The body is larger than 64 KiB, the limit of a webhook event.");
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1000);
  return {
    eventId,
    warnings,
    sent: {
      url: url.href,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        [HEADER_EVENT_ID]: eventId,
        [HEADER_TIMESTAMP]: String(timestamp),
        [HEADER_SIGNATURE]: input.signature ?? signatureHeader([input.secret], eventId, timestamp, body),
      },
      body,
    },
  };
}

interface Reply {
  readonly status: number | undefined;
  readonly error: string | undefined;
  readonly body: string;
}

function post(sent: SentDelivery): Promise<Reply> {
  return new Promise((resolve) => {
    const url = new URL(sent.url);
    const body = Buffer.from(sent.body);
    let status: number | undefined;
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (error?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(connect);
      clearTimeout(total);
      resolve({ status: error ? undefined : status, error, body: Buffer.concat(chunks).toString("utf8") });
      req.destroy();
    };
    const headers: Record<string, string | number> = { ...sent.headers, "Content-Length": body.byteLength };
    // An empty signature means: leave the header out.
    if (headers[HEADER_SIGNATURE] === "") delete headers[HEADER_SIGNATURE];
    const secure = url.protocol === "https:";
    const req = (secure ? httpsRequest : httpRequest)(url, { method: "POST", agent: false, headers }, (res) => {
      status = res.statusCode;
      res.on("data", (c: Buffer) => {
        size += c.byteLength;
        if (size <= REPLY_CAP) chunks.push(c);
        else finish();
      });
      res.on("end", () => finish());
      res.on("error", () => finish("connection_lost"));
    });
    const connect = setTimeout(() => finish("connect_timeout"), CONNECT_TIMEOUT_MS);
    const total = setTimeout(() => finish("timeout"), TOTAL_TIMEOUT_MS);
    req.on("socket", (s: Socket) => s.once(secure ? "secureConnect" : "connect", () => clearTimeout(connect)));
    req.on("error", (e: NodeJS.ErrnoException) => {
      const code = e.code ?? "";
      finish(code === "ECONNREFUSED" ? "connect_refused" : code === "ENOTFOUND" || code === "EAI_AGAIN" ? "dns_failed" : /CERT|SIGNED/.test(code) ? "tls_certificate" : /TLS|SSL|EPROTO/.test(code) ? "tls_failed" : "connection_lost");
    });
    req.end(body);
  });
}

const ERROR_TEXT: Record<string, string> = {
  connect_refused: "nothing is listening at this address",
  connect_timeout: "no connection within 3 s",
  timeout: "no complete reply within 10 s",
  dns_failed: "the host name was not found",
  tls_certificate: "the TLS certificate was not accepted",
  tls_failed: "no TLS connection could be made",
  connection_lost: "the connection was lost",
};

const SUSPENDED = "EasyInvoice would suspend this endpoint and not try again.";

/** The code EasyInvoice records for a failed connection, where it differs from ours. */
const HISTORY_CODE: Record<string, string> = { connect_refused: "connect_failed", connect_timeout: "timeout" };

/** What EasyInvoice would make of a reply, and the result code its delivery history would show. */
export function judgeReply(reply: Reply, eventId: string, ack: AckCodes): { verdict: DeliveryVerdict; explanation: string; code: string | undefined } {
  const { status, error } = reply;
  const http = `http_${status}`;
  if (error || status === undefined) {
    const e = error ?? "network_error";
    return { verdict: "retry", code: HISTORY_CODE[e] ?? e, explanation: `No reply: ${ERROR_TEXT[e] ?? "network error"}. EasyInvoice would try again later, and suspend the endpoint after three such failures in a row.` };
  }
  if (status >= 200 && status < 300) {
    const problem = acknowledgementProblem(reply.body, eventId, ack);
    return problem ? { verdict: "not-acknowledged", code: problem.code, explanation: `HTTP ${status}, but not a valid acknowledgement: ${problem.detail}. ${SUSPENDED}` } : { verdict: "delivered", code: undefined, explanation: `HTTP ${status} with a valid acknowledgement: delivered.` };
  }
  if (status >= 300 && status < 400) return { verdict: "failed", code: "redirect_refused", explanation: `HTTP ${status}: a redirect is never followed. ${SUSPENDED}` };
  if (status === 408 || status === 429 || status >= 500) return { verdict: "retry", code: http, explanation: `HTTP ${status}: a temporary failure; EasyInvoice would try again later, and suspend the endpoint after three such failures in a row.` };
  return { verdict: "failed", code: http, explanation: `HTTP ${status}: refused. ${SUSPENDED}` };
}

/** Sends one event. The reply is shown without the signing secret, should the receiver echo it. */
export async function sendDelivery(input: WebhookSendInput): Promise<DeliveryResult> {
  const { sent, eventId, warnings } = buildDelivery(input);
  const started = performance.now();
  const reply = await post(sent);
  return {
    sent,
    status: reply.status,
    error: reply.error,
    replyBody: redactText(reply.body, [input.secret]).slice(0, 4096),
    durationMs: Math.round(performance.now() - started),
    ...judgeReply(reply, eventId, input.ack),
    warnings,
  };
}

/**
 * Checks a receiver: it must accept correct events and refuse every forged, changed or replayed one. The refusals
 * prove nothing when the receiver does not accept a correct event first, so they are then skipped.
 */
export async function checkReceiver({ url, secret, body: eventText, ack }: Pick<WebhookSendInput, "url" | "secret" | "body" | "ack">, onCheck?: (c: ReceiverCheck) => void): Promise<ReceiverCheck[]> {
  const input = { url, secret, body: eventText, ack };
  const parsed = parseObject(input.body);
  if (!parsed) throw new WebhookInputError("The receiver checks need a JSON object as the event.");
  buildDelivery(input); // refuses an unusable input before anything is sent
  const out: ReceiverCheck[] = [];
  const add = (c: ReceiverCheck): void => {
    out.push(c);
    onCheck?.(c);
  };
  const now = (): number => Math.floor(Date.now() / 1000);
  /** The event under a new id, so that no check is mistaken for a repeat of another. */
  const fresh = (): { eventId: string; body: string } => {
    const eventId = newEventId();
    return { eventId, body: JSON.stringify({ ...parsed, id: eventId }) };
  };
  const accept = async (id: string, title: string, patch: Partial<WebhookSendInput>): Promise<boolean> => {
    const delivery = await sendDelivery({ ...input, ...patch });
    const ok = delivery.verdict === "delivered";
    add({ id, title, status: ok ? "PASS" : "FAIL", expected: "2xx with the acknowledgement", actual: delivery.explanation, delivery });
    return ok;
  };

  const first = fresh();
  const works = await accept("valid", "Accepts a correctly signed event", first);

  type Case = { id: string; title: string; run: () => Promise<void> };
  const refuse = (id: string, title: string, patch: () => Partial<WebhookSendInput>): Case => ({
    id,
    title,
    run: async () => {
      const delivery = await sendDelivery({ ...input, ...patch() });
      const s = delivery.status;
      const status = s === undefined ? "SKIPPED" : s >= 400 && s < 500 ? "PASS" : "FAIL";
      const actual = s === undefined ? `Not verified. ${delivery.explanation}` : s >= 200 && s < 300 ? `HTTP ${s}: the receiver accepted it.` : s >= 400 && s < 500 ? `HTTP ${s}: refused.` : `HTTP ${s}: not a clear refusal.`;
      add({ id, title, status, expected: "4xx (for example 400 or 401)", actual, delivery });
    },
  });
  const signedAt = (offset: number) => () => ({ ...fresh(), timestamp: now() + offset });
  const cases: Case[] = [
    { id: "repeat", title: "Accepts a repeat of the same event (process it only once)", run: async () => void (await accept("repeat", "Accepts a repeat of the same event (process it only once)", first)) },
    {
      id: "rotation",
      title: "Accepts an event signed with two secrets (secret rotation)",
      run: async () => {
        const e = fresh();
        const timestamp = now();
        const { sent } = buildDelivery({ ...input, ...e, timestamp });
        await accept("rotation", "Accepts an event signed with two secrets (secret rotation)", { ...e, timestamp, signature: signatureHeader([newTestSecret(), input.secret], e.eventId, timestamp, sent.body) });
      },
    },
    refuse("wrong-signature", "Refuses a signature made with another secret", () => {
      const e = fresh();
      const timestamp = now();
      const { sent } = buildDelivery({ ...input, ...e, timestamp });
      return { ...e, timestamp, signature: signatureHeader([newTestSecret()], e.eventId, timestamp, sent.body) };
    }),
    refuse("no-signature", "Refuses an event without a signature", () => ({ ...fresh(), signature: "" })),
    refuse("changed-body", "Refuses a body changed after signing", () => {
      const e = fresh();
      const timestamp = now();
      const { sent } = buildDelivery({ ...input, ...e, timestamp });
      return { ...e, body: JSON.stringify({ ...parseObject(e.body), changed_after_signing: true }), timestamp, signature: signatureHeader([input.secret], e.eventId, timestamp, sent.body) };
    }),
    refuse("old-timestamp", "Refuses an event signed 10 minutes ago (replay)", signedAt(-2 * TOLERANCE_SECONDS)),
    refuse("future-timestamp", "Refuses an event dated 10 minutes ahead", signedAt(2 * TOLERANCE_SECONDS)),
  ];
  for (const c of cases) {
    if (works) await c.run();
    else add({ id: c.id, title: c.title, status: "SKIPPED", expected: "", actual: "Not verified: the receiver did not accept the correct event, so this reply would prove nothing." });
  }
  return out;
}
