// The Webhooks page: sends signed sample events to the developer's own receiver, checks that the receiver refuses
// forged ones, checks a received delivery, and runs a local test receiver. Everything is filled with sample data
// the developer can overwrite. Secrets stay in this page's memory.

import type { DeliveryResult, ReceiverCheck, ReplyMode, VerifyResult, WebhookReceiverView, WebhookSample } from "../../server/types.ts";
import { api, ExplorerApiError } from "../lib/api.ts";
import { copyText, h, replace } from "../lib/dom.ts";
import { icon } from "../lib/icons.ts";
import { button, field, kv, pill, toast } from "../lib/ui.ts";

type Tab = "send" | "verify" | "receiver";

const state = {
  tab: "send" as Tab,
  url: "",
  secret: "",
  showSecret: false,
  sendCode: "test-send-code",
  recvCode: "test-recv-code",
  type: "invoice.issued",
  /** The developer's own text per event type; a type without one shows its sample. */
  edited: new Map<string, string>(),
  eventId: "",
  timestamp: "",
  signature: "",
  advanced: false,
  verify: { eventId: "", timestamp: "", signature: "", body: "" },
};

function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `whsec_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

const VERDICT: Record<DeliveryResult["verdict"], [string, string]> = {
  delivered: ["Delivered", "success"],
  retry: ["Would be retried", "warn"],
  failed: ["Failed, endpoint suspended", "danger"],
  "not-acknowledged": ["Not acknowledged, endpoint suspended", "danger"],
};
const REPLY_MODES: Readonly<Record<ReplyMode, string>> = {
  correct: "Correct acknowledgement",
  "missing-ack": "200 without an acknowledgement",
  "wrong-recv": "Wrong RECV code",
  "wrong-event-id": "Wrong event id",
  "503": "503 Service Unavailable",
  timeout: "No reply (timeout)",
};
const TONE: Record<ReceiverCheck["status"], string> = { PASS: "success", FAIL: "danger", SKIPPED: "warn" };

export function mountWebhooks(host: HTMLElement): () => void {
  state.secret ||= newSecret();
  let samples: WebhookSample[] = [];
  let receiver: WebhookReceiverView = { running: false, url: undefined, reply: "correct", deliveries: [] };
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownDeliveries = "";

  const settings = h("section", { class: "panel wh-panel", "aria-label": "Webhook settings" });
  const work = h("section", { class: "panel wh-panel", "aria-label": "Webhook tools" });
  const result = h("section", { class: "panel wh-panel", "aria-label": "Result", "data-testid": "wh-result", "aria-live": "polite" });

  const fail = (e: unknown): void => toast(e instanceof ExplorerApiError ? e.message : "The request failed.", "danger");
  const codes = () => ({ ack: { send: state.sendCode, receive: state.recvCode } });
  const sampleText = (): string => JSON.stringify(samples.find((s) => s.type === state.type)?.body ?? {}, null, 2);
  const bodyText = (): string => state.edited.get(state.type) ?? sampleText();
  const input = (value: string, set: (v: string) => void, attrs: Record<string, string> = {}): HTMLInputElement =>
    h("input", { type: "text", value, autocomplete: "off", spellcheck: "false", ...attrs, oninput: (e: Event) => set((e.target as HTMLInputElement).value) });
  const idle = (text: string): void => replace(result, h("p", { class: "muted" }, text));

  async function busy(b: HTMLButtonElement, run: () => Promise<void>): Promise<void> {
    b.disabled = true;
    try {
      await run();
    } catch (e) {
      fail(e);
    } finally {
      b.disabled = false;
    }
  }

  // --- secret and codes ------------------------------------------------------------------------------------------

  function renderSettings(): void {
    const secret = input(state.secret, (v) => (state.secret = v.trim()), { type: state.showSecret ? "text" : "password", "data-testid": "wh-secret" });
    replace(
      settings,
      h("div", { class: "callout tone-warn" }, icon("alert", 16), h("span", null, h("strong", null, "Planned feature. "), "No server sends webhooks yet. The format is accepted (contract revision 2026-12-18.r21). This page calls your receiver only, never an EasyInvoice server.")),
      h("div", { class: "field" },
        field("Signing secret", secret, "A test secret made by this page. Put it in your receiver, or type the secret your receiver uses. It is never saved."),
        h("div", { class: "wh-actions" },
          button(state.showSecret ? "Hide" : "Show", { small: true, kind: "ghost", icon: state.showSecret ? "eyeOff" : "eye", onClick: () => { state.showSecret = !state.showSecret; renderSettings(); } }),
          button("Copy", { small: true, kind: "ghost", icon: "copy", onClick: () => void copyText(state.secret).then((ok) => toast(ok ? "Secret copied." : "Copying failed.", ok ? "success" : "danger")) }),
          button("New test secret", { small: true, kind: "ghost", icon: "reset", testid: "wh-new-secret", onClick: () => { state.secret = newSecret(); renderSettings(); } }),
        ),
      ),
      h("div", { class: "wh-pair" },
        field("SEND code", input(state.sendCode, (v) => (state.sendCode = v), { "data-testid": "wh-send-code" }), "Arrives in the event as ack_hash."),
        field("RECV code", input(state.recvCode, (v) => (state.recvCode = v), { "data-testid": "wh-recv-code" }), "Your receiver must return it as ack_hash."),
      ),
    );
  }

  // --- tools -----------------------------------------------------------------------------------------------------

  function renderWork(): void {
    const tabs: Array<[Tab, string, string]> = [["send", "send", "Test my receiver"], ["verify", "shield", "Check a delivery"], ["receiver", "server", "Local test receiver"]];
    replace(
      work,
      h("div", { class: "tabs wh-tabs", role: "tablist" }, tabs.map(([id, ic, label]) =>
        h("button", { type: "button", role: "tab", "aria-selected": String(state.tab === id), class: state.tab === id ? "active" : "", "data-testid": `wh-tab-${id}`, onclick: () => { state.tab = id; renderWork(); } }, icon(ic, 14), label))),
      state.tab === "send" ? sendForm() : state.tab === "verify" ? verifyForm() : receiverForm(),
    );
    shownDeliveries = "";
    if (state.tab === "receiver") renderDeliveries();
    else idle(state.tab === "send" ? "Nothing sent yet." : "Fill in the headers and the raw body of a delivery you received.");
  }

  function sendForm(): HTMLElement {
    const body = h("textarea", { class: "mono wh-body", rows: 16, spellcheck: "false", "data-testid": "wh-body", oninput: (e: Event) => { state.edited.set(state.type, (e.target as HTMLTextAreaElement).value); mark(); } });
    const edited = h("span", { class: "muted small" });
    const mark = (): void => { edited.textContent = state.edited.has(state.type) ? "Your own data" : "Sample data"; };
    const fill = (): void => { body.value = bodyText(); mark(); };
    const about = h("span", null, samples.find((s) => s.type === state.type)?.description ?? "");
    const type = h("select", { "data-testid": "wh-type", onchange: (e: Event) => {
      state.type = (e.target as HTMLSelectElement).value;
      about.textContent = samples.find((s) => s.type === state.type)?.description ?? "";
      fill();
    } }, samples.map((s) => h("option", { value: s.type, selected: s.type === state.type }, s.type)));
    const common = () => ({ url: state.url, secret: state.secret, body: body.value, ...codes() });
    const send = button("Send event", { icon: "send", testid: "wh-send", onClick: () => void busy(send, async () => {
      const ts = state.timestamp.trim();
      renderDelivery(await api.post<DeliveryResult>("/webhook-send", { ...common(), eventId: state.eventId.trim(), ...(ts ? { timestamp: ts } : {}), ...(state.signature.trim() ? { signature: state.signature.trim() } : {}) }));
    }) });
    const check = button("Check my receiver", { kind: "primary", icon: "shield", testid: "wh-check", onClick: () => void busy(check, async () => {
      idle("Checking…");
      try {
        renderChecks((await api.post<{ checks: ReceiverCheck[] }>("/webhook-checks", common())).checks);
      } catch (e) {
        idle("Nothing was checked.");
        throw e;
      }
    }) });
    fill();
    return h("div", { class: "form wh-form" },
      field("Your receiver's address", input(state.url, (v) => (state.url = v), { placeholder: "http://127.0.0.1:4000/webhooks", "data-testid": "wh-url" }), "http on this machine, https anywhere else.", true),
      field("Event type", type, about),
      h("div", { class: "field" },
        field("Event", body, "Change anything you like. The acknowledgement codes are added when the event is sent."),
        h("div", { class: "wh-actions" }, edited, button("Reset to sample data", { small: true, kind: "ghost", icon: "reset", testid: "wh-reset", onClick: () => void api.get<{ samples: WebhookSample[] }>("/webhook-samples").then((r) => { samples = r.samples; state.edited.delete(state.type); fill(); }, fail) })),
      ),
      h("details", { open: state.advanced, ontoggle: (e: Event) => { state.advanced = (e.target as HTMLDetailsElement).open; } },
        h("summary", { "data-testid": "wh-advanced" }, "Overwrite the headers"),
        h("div", { class: "form wh-advanced" },
          field("Event id", input(state.eventId, (v) => (state.eventId = v), { placeholder: "the id in the event", "data-testid": "wh-event-id" })),
          field("Timestamp (unix seconds)", input(state.timestamp, (v) => (state.timestamp = v), { placeholder: "now", inputmode: "numeric", "data-testid": "wh-timestamp" })),
          field("Signature", input(state.signature, (v) => (state.signature = v), { placeholder: "computed from the secret", "data-testid": "wh-signature" }), "These apply to Send event only. The receiver checks make their own."),
        ),
      ),
      h("div", { class: "wh-actions" }, check, send),
      h("p", { class: "muted small" }, "The check sends up to 8 events: correct, repeated, forged, changed and old ones. Your receiver really processes the correct ones, so use a development system."),
    );
  }

  function verifyForm(): HTMLElement {
    const v = state.verify;
    const run = button("Check delivery", { kind: "primary", icon: "shield", testid: "wh-verify", onClick: () => void busy(run, async () =>
      renderVerify(await api.post<VerifyResult>("/webhook-verify", { ...v, secret: state.secret, sendCode: state.sendCode }))) });
    return h("div", { class: "form wh-form" },
      field("X-EasyInvoice-Event-Id", input(v.eventId, (x) => (v.eventId = x), { "data-testid": "wh-v-id" })),
      field("X-EasyInvoice-Timestamp", input(v.timestamp, (x) => (v.timestamp = x), { "data-testid": "wh-v-timestamp" })),
      field("X-EasyInvoice-Signature", input(v.signature, (x) => (v.signature = x), { "data-testid": "wh-v-signature" })),
      field("Raw body", h("textarea", { class: "mono wh-body", rows: 10, spellcheck: "false", "data-testid": "wh-v-body", value: v.body, oninput: (e: Event) => (v.body = (e.target as HTMLTextAreaElement).value) }), "Exactly as received: one changed space breaks the signature."),
      h("div", { class: "wh-actions" }, run),
    );
  }

  function receiverForm(): HTMLElement {
    const toggle = button(receiver.running ? "Stop receiver" : "Start receiver", { kind: receiver.running ? "secondary" : "primary", icon: receiver.running ? "stop" : "play", testid: "wh-receiver-toggle", onClick: () => void busy(toggle, async () => {
      receiver = receiver.running ? await api.del<WebhookReceiverView>("/webhook-receiver") : await api.post<WebhookReceiverView>("/webhook-receiver", { secret: state.secret, reply: receiver.reply, ...codes() });
      renderWork();
      poll();
    }) });
    const url = receiver.url;
    const reply = h("select", { "data-testid": "wh-reply", onchange: (e: Event) => {
      const mode = (e.target as HTMLSelectElement).value as ReplyMode;
      if (!receiver.running) return void (receiver = { ...receiver, reply: mode });
      void api.put<WebhookReceiverView>("/webhook-receiver", { reply: mode }).then((r) => (receiver = r)).catch((err: unknown) => (fail(err), renderWork()));
    } }, (Object.keys(REPLY_MODES) as ReplyMode[]).map((m) => h("option", { value: m, selected: m === receiver.reply }, REPLY_MODES[m])));
    return h("div", { class: "form wh-form" },
      h("p", null, "A correct receiver to compare yours with. It checks every delivery with the secret and the codes it was started with, and by default answers like an integration should. It listens on this machine only."),
      url ? kv([["Address", h("code", { class: "wrap", "data-testid": "wh-receiver-url" }, url)]]) : null,
      field("Answer to genuine events", reply, "Every answer except the first is wrong on purpose, to show what the sender makes of it. Forged events are always refused."),
      h("div", { class: "wh-actions" }, toggle, url ? button("Send sample events to it", { icon: "send", testid: "wh-use-receiver", onClick: () => { state.url = url; state.tab = "send"; renderWork(); } }) : null),
      h("p", { class: "muted small" }, "EasyInvoice delivers to public https addresses only. Real deliveries reach this receiver only through a tunnel you set up yourself."),
    );
  }

  // --- results ---------------------------------------------------------------------------------------------------

  const pre = (text: string): HTMLElement => h("pre", { class: "code wh-pre" }, text);
  const exchange = (d: DeliveryResult): HTMLElement => h("div", { class: "wh-exchange" },
    d.warnings.map((w) => h("div", { class: "callout tone-info" }, icon("info", 15), h("span", null, w))),
    h("h4", null, "Sent"), pre(`POST ${d.sent.url}\n${Object.entries(d.sent.headers).map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${d.sent.body}`),
    h("h4", null, "Reply"), pre(d.status === undefined ? `No reply (${d.error ?? "network error"})` : `HTTP ${d.status} in ${d.durationMs} ms${d.replyBody ? `\n\n${d.replyBody}` : "\n\n(no body)"}`),
  );

  function renderDelivery(d: DeliveryResult): void {
    const [label, tone] = VERDICT[d.verdict];
    replace(result, h("div", { class: "wh-head" }, pill(label, tone), h("span", null, d.explanation)), d.code ? kv([["Result code", h("code", { "data-testid": "wh-code" }, d.code)]]) : null, exchange(d));
  }

  function renderChecks(checks: ReceiverCheck[]): void {
    const n = (s: ReceiverCheck["status"]): number => checks.filter((c) => c.status === s).length;
    replace(
      result,
      h("div", { class: "wh-head", "data-testid": "wh-summary" }, h("strong", null, n("PASS") === checks.length ? "Your receiver passed every check" : n("FAIL") > 0 ? "Your receiver needs work" : "Not fully verified"), h("span", { class: "muted" }, `${n("PASS")} passed, ${n("FAIL")} failed, ${n("SKIPPED")} not verified`)),
      checks.map((c) => h("details", { class: "wh-check", "data-testid": `wh-check-${c.id}`, "data-status": c.status, open: c.status === "FAIL" },
        h("summary", null, pill(c.status === "SKIPPED" ? "NOT VERIFIED" : c.status, TONE[c.status]), h("span", null, c.title)),
        kv([...(c.expected ? [["Expected", c.expected] as [string, string]] : []), ["Result", c.actual]]),
        c.delivery ? exchange(c.delivery) : null)),
    );
  }

  const steps = (r: VerifyResult): HTMLElement => h("div", { class: "wh-steps" }, r.steps.map((s) => h("div", { class: "wh-step", "data-testid": `wh-step-${s.id}`, "data-ok": String(s.ok) }, pill(s.ok ? "OK" : "Problem", s.ok ? "success" : "danger"), h("span", null, h("strong", null, `${s.title}. `), s.detail))));

  function renderVerify(r: VerifyResult): void {
    const onlyOld = !r.ok && r.steps.every((s) => s.ok || s.id === "timestamp");
    replace(result, h("div", { class: "wh-head", "data-testid": "wh-verdict" }, h("strong", null, r.ok ? "This delivery is genuine" : onlyOld ? "Genuine, but outside the time window now" : "A receiver must refuse this delivery")), steps(r));
  }

  function renderDeliveries(): void {
    const key = JSON.stringify([receiver.running, receiver.deliveries.length, receiver.deliveries[0]?.receivedAt]);
    if (key === shownDeliveries) return;
    shownDeliveries = key;
    if (receiver.deliveries.length === 0) return idle(receiver.running ? "Waiting for deliveries…" : "The receiver is not running.");
    replace(result, receiver.deliveries.map((d) => h("details", { class: "wh-check", "data-testid": "wh-received" },
      h("summary", null, pill(String(d.repliedStatus ?? "No reply"), d.fault ? "warn" : d.repliedStatus === 200 ? "success" : "danger"), h("span", null, d.type ?? "Unknown event"), d.duplicate ? pill("Repeat", "info") : null, d.fault ? pill(REPLY_MODES[d.fault], "warn") : null, h("span", { class: "muted small" }, new Date(d.receivedAt).toLocaleTimeString())),
      steps(d.result),
      pre(`${Object.entries(d.headers).map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${d.body}`))));
  }

  function poll(): void {
    if (timer) clearTimeout(timer);
    if (!receiver.running) return;
    timer = setTimeout(async () => {
      if (!alive) return;
      try {
        if (state.tab === "receiver") {
          const next = await api.get<WebhookReceiverView>("/webhook-receiver");
          if (!alive) return;
          receiver = next;
          if (state.tab === "receiver") renderDeliveries();
        }
        poll();
      } catch {
        // the Explorer server stopped; the next action reports it
      }
    }, 1000);
  }

  host.append(h("div", { class: "page wh-layout" }, h("div", { class: "wh-side" }, settings, work), result));
  void (async () => {
    try {
      const [s, r] = await Promise.all([api.get<{ samples: WebhookSample[] }>("/webhook-samples"), api.get<WebhookReceiverView>("/webhook-receiver")]);
      if (!alive) return;
      samples = s.samples;
      receiver = r;
      renderSettings();
      renderWork();
      poll();
    } catch (e) {
      fail(e);
    }
  })();
  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
  };
}
