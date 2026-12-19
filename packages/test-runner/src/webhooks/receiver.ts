// A local test receiver: checks every delivery it gets and answers like a correct integration. It listens on this
// machine only; a real EasyInvoice delivery reaches it only through the developer's own HTTPS tunnel.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ackCodesProblem, HEADER_EVENT_ID, HEADER_SIGNATURE, HEADER_TIMESTAMP, parseObject, verifyDelivery } from "./protocol.ts";
import { WebhookInputError } from "./sender.ts";
import { REPLY_MODES, type AckCodes, type ReceivedDelivery, type ReplyMode } from "./types.ts";

const KEEP = 50;
const MAX_BODY = 64 * 1024;

export function isReplyMode(v: unknown): v is ReplyMode {
  return typeof v === "string" && Object.hasOwn(REPLY_MODES, v);
}

export interface WebhookReceiver {
  readonly url: string;
  readonly port: number;
  /** Newest first. */
  deliveries(): readonly ReceivedDelivery[];
  readonly reply: ReplyMode;
  /** Changes the answer to the next genuine deliveries. */
  setReply(mode: ReplyMode): void;
  close(): Promise<void>;
}

export async function startReceiver(options: { secret: string; ack: AckCodes; port?: number; reply?: ReplyMode; onDelivery?: (d: ReceivedDelivery) => void }): Promise<WebhookReceiver> {
  if (!options.secret) throw new WebhookInputError("The test receiver needs a signing secret.");
  const codes = ackCodesProblem(options.ack);
  if (codes) throw new WebhookInputError(codes);
  const list: ReceivedDelivery[] = [];
  const arrived = new Set<string>();
  let mode: ReplyMode = options.reply ?? "correct";

  const server: Server = createServer((req, res) => {
    const reply = (status: number, body: unknown): void => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST") return reply(405, { error: "POST only" });
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("error", () => res.destroy());
    req.on("data", (c: Buffer) => {
      size += c.byteLength;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on("end", () => {
      if (size > MAX_BODY) return reply(413, { error: "too large" });
      const body = Buffer.concat(chunks).toString("utf8");
      const header = (name: string): string => String(req.headers[name.toLowerCase()] ?? "");
      const eventId = header(HEADER_EVENT_ID);
      const result = verifyDelivery({ secret: options.secret, body, eventId, timestamp: header(HEADER_TIMESTAMP), signature: header(HEADER_SIGNATURE), sendCode: options.ack.send });
      const duplicate = result.ok && arrived.has(eventId);
      if (result.ok) arrived.add(eventId);
      const fault = result.ok && mode !== "correct" ? mode : undefined;
      const status = fault === "timeout" ? undefined : fault === "503" ? 503 : result.ok ? 200 : result.signatureValid ? 400 : 401;
      const type = parseObject(body)?.type;
      const entry: ReceivedDelivery = {
        receivedAt: new Date().toISOString(),
        eventId,
        type: typeof type === "string" ? type : undefined,
        headers: { [HEADER_EVENT_ID]: eventId, [HEADER_TIMESTAMP]: header(HEADER_TIMESTAMP), [HEADER_SIGNATURE]: header(HEADER_SIGNATURE) },
        body,
        duplicate,
        repliedStatus: status,
        fault,
        result,
      };
      list.unshift(entry);
      list.length = Math.min(list.length, KEEP);
      options.onDelivery?.(entry);
      if (status === undefined) return; // the sender gives up, or close() ends the connection
      if (fault === "missing-ack") return reply(status, {});
      if (!result.ok || fault === "503") return reply(status, { acknowledged: false });
      reply(status, {
        acknowledged: true,
        event_id: fault === "wrong-event-id" ? "evt_WRONG" : eventId,
        ack_hash: fault === "wrong-recv" ? `${options.ack.receive.slice(0, -1)}${options.ack.receive.endsWith("x") ? "y" : "x"}` : options.ack.receive,
      });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", (e: NodeJS.ErrnoException) => reject(e.code === "EADDRINUSE" ? new WebhookInputError(`Port ${options.port} is already in use.`) : e));
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/webhooks`,
    port,
    deliveries: () => list,
    get reply() {
      return mode;
    },
    setReply: (m) => void (mode = m),
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
