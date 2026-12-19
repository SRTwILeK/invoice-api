// Types of the webhook tester, free of Node.js types so that the Explorer's browser code can use them too.

export type WebhookEventType =
  | "operation.state_changed"
  | "invoice.issued"
  | "invoice.revised"
  | "payment.recorded"
  | "payment.updated"
  | "payment.deleted"
  | "invoice.payment_status_changed"
  | "fiscalization.status_changed"
  | "eracun.status_changed"
  | "webhook.test";

export interface WebhookSample {
  readonly type: WebhookEventType;
  readonly description: string;
  /** The complete envelope, filled with synthetic data. */
  readonly body: Readonly<Record<string, unknown>>;
}

/** The two agreed codes of an endpoint: `send` travels in the event, `receive` must come back in the reply. */
export interface AckCodes {
  readonly send: string;
  readonly receive: string;
}

export interface WebhookSendInput {
  readonly url: string;
  readonly secret: string;
  /** The event as JSON text. A JSON object is sent compact, like the server does; any other text is sent unchanged. */
  readonly body: string;
  /** Default: the body's `id`, or a new id. */
  readonly eventId?: string;
  /** Unix seconds. Default: now. */
  readonly timestamp?: number;
  /** Default: computed. Any other value is sent as given. */
  readonly signature?: string;
  readonly ack: AckCodes;
}

export interface SentDelivery {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** What the server would make of the reply. */
export type DeliveryVerdict = "delivered" | "retry" | "failed" | "not-acknowledged";

export interface DeliveryResult {
  readonly sent: SentDelivery;
  readonly status: number | undefined;
  /** `timeout`, `connect_failed`, … when there was no reply. */
  readonly error: string | undefined;
  readonly replyBody: string;
  readonly durationMs: number;
  readonly verdict: DeliveryVerdict;
  readonly explanation: string;
  /** The result code EasyInvoice records in its delivery history; undefined when delivered. */
  readonly code: string | undefined;
  readonly warnings: readonly string[];
}

export interface ReceiverCheck {
  readonly id: string;
  readonly title: string;
  readonly status: "PASS" | "FAIL" | "SKIPPED";
  readonly expected: string;
  readonly actual: string;
  readonly delivery?: DeliveryResult;
}

export interface VerifyInput {
  readonly secret: string;
  readonly body: string;
  readonly eventId: string;
  readonly timestamp: string;
  readonly signature: string;
  /** Unix seconds to compare the timestamp with. Default: now. */
  readonly now?: number;
  /** The SEND code the body must carry. */
  readonly sendCode: string;
}

export interface VerifyStep {
  readonly id: "headers" | "signature" | "timestamp" | "body" | "event-id" | "send-code";
  readonly title: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface VerifyResult {
  /** Every step holds: a receiver should accept this delivery. */
  readonly ok: boolean;
  readonly signatureValid: boolean;
  readonly steps: readonly VerifyStep[];
}

/** How the local test receiver answers a genuine delivery. Everything but `correct` is a fault on purpose. */
export type ReplyMode = "correct" | "missing-ack" | "wrong-recv" | "wrong-event-id" | "503" | "timeout";

export const REPLY_MODES: Readonly<Record<ReplyMode, string>> = {
  correct: "Correct acknowledgement",
  "missing-ack": "200 without an acknowledgement",
  "wrong-recv": "Wrong RECV code",
  "wrong-event-id": "Wrong event id",
  "503": "503 Service Unavailable",
  timeout: "No reply (timeout)",
};

export interface ReceivedDelivery {
  readonly receivedAt: string;
  readonly eventId: string;
  readonly type: string | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** A genuine delivery of an event that already arrived. */
  readonly duplicate: boolean;
  /** Undefined: no reply was sent, on purpose. */
  readonly repliedStatus: number | undefined;
  /** The fault the receiver was told to make; undefined for a correct answer or a refusal. */
  readonly fault: Exclude<ReplyMode, "correct"> | undefined;
  readonly result: VerifyResult;
}
