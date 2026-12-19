// The Webhooks page's server side: the Test Runner's webhook tester behind the local interface. Secrets and codes
// come with each call; only the running test receiver keeps its own, in memory. They are never logged or returned.

import { checkReceiver, isReplyMode, sampleEvent, sendDelivery, startReceiver, verifyDelivery, WEBHOOK_EVENT_TYPES, WebhookInputError, type AckCodes, type DeliveryResult, type ReceiverCheck, type ReplyMode, type VerifyResult, type WebhookReceiver, type WebhookSample, type WebhookSendInput } from "@easyinvoice/api-test-runner/webhooks";
import type { WebhookReceiverView } from "./types.ts";

export { WebhookInputError };

type Fields = Record<string, unknown>;
const fields = (v: unknown): Fields => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : "");

function ackOf(v: unknown): AckCodes {
  const a = fields(v);
  return { send: text(a.send), receive: text(a.receive) };
}

function replyOf(v: unknown): ReplyMode {
  const mode = v ?? "correct";
  if (!isReplyMode(mode)) throw new WebhookInputError("Unknown reply of the test receiver.");
  return mode;
}

function sendInput(v: unknown): WebhookSendInput {
  const b = fields(v);
  return {
    url: text(b.url),
    secret: text(b.secret),
    body: text(b.body),
    ...(text(b.eventId) ? { eventId: text(b.eventId) } : {}),
    ...(b.timestamp === undefined || b.timestamp === null ? {} : { timestamp: Number(b.timestamp) }),
    ...(typeof b.signature === "string" ? { signature: b.signature } : {}),
    ack: ackOf(b.ack),
  };
}

export class WebhookTools {
  readonly #contract: string;
  #receiver: WebhookReceiver | undefined;

  constructor(contract: string) {
    this.#contract = contract;
  }

  samples(): WebhookSample[] {
    return WEBHOOK_EVENT_TYPES.map((t) => sampleEvent(t, this.#contract));
  }

  send(input: unknown): Promise<DeliveryResult> {
    return sendDelivery(sendInput(input));
  }

  check(input: unknown): Promise<ReceiverCheck[]> {
    return checkReceiver(sendInput(input));
  }

  verify(input: unknown): VerifyResult {
    const b = fields(input);
    if (!text(b.secret)) throw new WebhookInputError("Enter the signing secret.");
    return verifyDelivery({ secret: text(b.secret), body: text(b.body), eventId: text(b.eventId).trim(), timestamp: text(b.timestamp).trim(), signature: text(b.signature).trim(), sendCode: text(b.sendCode) });
  }

  receiver(): WebhookReceiverView {
    return this.#receiver ? { running: true, url: this.#receiver.url, reply: this.#receiver.reply, deliveries: this.#receiver.deliveries() } : { running: false, url: undefined, reply: "correct", deliveries: [] };
  }

  /** Starts the local test receiver, replacing a running one (its secret or codes may have changed). */
  async startReceiver(input: unknown): Promise<WebhookReceiverView> {
    const b = fields(input);
    const port = b.port === undefined || b.port === null ? 0 : Number(b.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new WebhookInputError("The port is a number from 0 to 65535.");
    const reply = replyOf(b.reply);
    await this.stopReceiver();
    this.#receiver = await startReceiver({ secret: text(b.secret), port, reply, ack: ackOf(b.ack) });
    return this.receiver();
  }

  /** Changes how the running receiver answers; its address and deliveries stay. */
  setReply(input: unknown): WebhookReceiverView {
    const reply = replyOf(fields(input).reply);
    if (!this.#receiver) throw new WebhookInputError("The test receiver is not running.");
    this.#receiver.setReply(reply);
    return this.receiver();
  }

  async stopReceiver(): Promise<void> {
    const r = this.#receiver;
    this.#receiver = undefined;
    await r?.close();
  }
}
