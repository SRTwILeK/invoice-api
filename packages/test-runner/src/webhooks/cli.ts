#!/usr/bin/env node
// The webhook tester's command line: `npm run webhook:test -- <command>`. Secrets come from the environment, never
// from an argument. It never calls an EasyInvoice server. Exit codes: 0 passed, 1 failed, 2 wrong input.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadSpecification } from "@easyinvoice/api-core";
import { isWebhookEventType, newTestSecret, parseObject, sampleEvent, WEBHOOK_EVENT_TYPES } from "./protocol.ts";
import { isReplyMode, startReceiver } from "./receiver.ts";
import { checkReceiver, sendDelivery, WebhookInputError } from "./sender.ts";
import { REPLY_MODES, type AckCodes } from "./types.ts";

const SPEC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "openapi", "openapi.json");

const HELP = `EasyInvoice webhook tester (PLANNED: no server sends webhooks yet; the format is accepted)

Usage: npm run webhook:test -- <command> [options]

  check  --url <receiver>   Check your receiver: correct, repeated, forged, changed and old events
  send   --url <receiver>   Send one signed event
  listen [--port <n>]       Run a local test receiver that checks what it gets
         [--reply <mode>]   Answer genuine events wrongly on purpose (default correct):
                            ${Object.keys(REPLY_MODES).join(", ")}
  sample                    Print a sample event

  --event <type>            Event type (default invoice.issued):
                            ${WEBHOOK_EVENT_TYPES.join("\n                            ")}
  --set <field>=<value>     Overwrite one field of the sample, e.g. --set data.number=99-1-1 (repeatable)
  --data <file>             Use your own event (a JSON file) instead of the sample

Environment: EASYINVOICE_WEBHOOK_SECRET, EASYINVOICE_WEBHOOK_SEND_CODE, EASYINVOICE_WEBHOOK_RECV_CODE
(default codes: test-send-code, test-recv-code; "listen" makes a test secret when none is set)
`;

/** Overwrites `a.b.c=value`. A value replaces a text as text; otherwise JSON is understood (numbers, null, …). */
export function setField(event: Record<string, unknown>, assignment: string): void {
  const eq = assignment.indexOf("=");
  const keys = assignment.slice(0, eq).split(".");
  if (eq < 1 || keys.some((k) => k === "" || k === "__proto__")) throw new WebhookInputError(`--set needs <field>=<value>, not "${assignment}".`);
  const raw = assignment.slice(eq + 1);
  const last = keys.pop() as string;
  let at = event;
  for (const k of keys) {
    const next = Object.hasOwn(at, k) ? at[k] : undefined;
    if (next === null || typeof next !== "object") throw new WebhookInputError(`The event has no object "${k}" (in --set ${assignment}).`);
    at = next as Record<string, unknown>;
  }
  let value: unknown = raw;
  if (typeof at[last] !== "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      // a plain text
    }
  }
  at[last] = value;
}

export async function webhookCli(argv: string[], env: NodeJS.ProcessEnv = process.env, print: (line: string) => void = console.log): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { url: { type: "string" }, event: { type: "string" }, set: { type: "string", multiple: true }, data: { type: "string" }, port: { type: "string" }, reply: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    const command = positionals[0];
    if (values.help || !command) {
      print(HELP);
      return values.help ? 0 : 2;
    }
    const ack: AckCodes = { send: env.EASYINVOICE_WEBHOOK_SEND_CODE || "test-send-code", receive: env.EASYINVOICE_WEBHOOK_RECV_CODE || "test-recv-code" };

    if (command === "listen") {
      const port = values.port === undefined ? 0 : Number(values.port);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new WebhookInputError("--port is a number from 0 to 65535.");
      const reply = values.reply ?? "correct";
      if (!isReplyMode(reply)) throw new WebhookInputError(`Unknown --reply "${reply}". Known: ${Object.keys(REPLY_MODES).join(", ")}.`);
      const given = env.EASYINVOICE_WEBHOOK_SECRET;
      const secret = given || newTestSecret();
      const r = await startReceiver({ secret, ack, port, reply, onDelivery: (d) => print(`${d.repliedStatus ?? "no reply"} ${d.type ?? "?"} ${d.eventId || "(no id)"}${d.duplicate ? " (repeat)" : ""}${d.fault ? ` (on purpose: ${d.fault})` : ""}${d.result.ok ? "" : `: ${d.result.steps.filter((s) => !s.ok).map((s) => s.detail).join(" ")}`}`) });
      print(`Listening on ${r.url} (this machine only). Ctrl+C stops it.`);
      if (reply !== "correct") print(`It answers wrongly on purpose: ${REPLY_MODES[reply]}.`);
      if (!given) print(`Test secret (made for this run): ${secret}`);
      await new Promise<void>((resolve) => process.once("SIGINT", resolve));
      await r.close();
      return 0;
    }
    if (!["sample", "send", "check"].includes(command)) throw new WebhookInputError(`Unknown command "${command}". Use check, send, listen or sample.`);

    const type = values.event ?? "invoice.issued";
    if (!isWebhookEventType(type)) throw new WebhookInputError(`Unknown event type "${type}". Known: ${WEBHOOK_EVENT_TYPES.join(", ")}.`);
    let event: Record<string, unknown>;
    if (values.data !== undefined) {
      const own = parseObject(readFileSync(values.data, "utf8"));
      if (!own) throw new WebhookInputError("The --data file is not a JSON object.");
      event = own;
    } else {
      const contract = loadSpecification(readFileSync(SPEC, "utf8"), { type: "release" }).contract.revision ?? "unknown";
      event = structuredClone(sampleEvent(type, contract).body) as Record<string, unknown>;
    }
    for (const s of values.set ?? []) setField(event, s);
    if (command === "sample") {
      print(JSON.stringify(event, null, 2));
      return 0;
    }
    if (!values.url) throw new WebhookInputError("--url is required: the address of your receiver.");
    const secret = env.EASYINVOICE_WEBHOOK_SECRET;
    if (!secret) throw new WebhookInputError("Set EASYINVOICE_WEBHOOK_SECRET to the secret your receiver uses.");
    const input = { url: values.url, secret, body: JSON.stringify(event), ack };
    if (command === "send") {
      const r = await sendDelivery(input);
      print(`${r.verdict.toUpperCase()}  ${r.explanation} (${r.durationMs} ms)`);
      if (r.code) print(`Result code in the delivery history: ${r.code}`);
      for (const w of r.warnings) print(`Note: ${w}`);
      return r.verdict === "delivered" ? 0 : 1;
    }
    const checks = await checkReceiver(input, (c) => print(`${c.status.padEnd(8)} ${c.title}${c.status === "PASS" ? "" : `\n         ${c.actual}`}`));
    const count = (s: string): number => checks.filter((c) => c.status === s).length;
    print(`\n${count("PASS")} passed, ${count("FAIL")} failed, ${count("SKIPPED")} not verified`);
    return checks.every((c) => c.status === "PASS") ? 0 : 1;
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (e instanceof WebhookInputError || err.code?.startsWith("ERR_PARSE_ARGS") || err.code === "ENOENT") {
      print(`Error: ${err.message}`);
      return 2;
    }
    throw e;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exitCode = await webhookCli(process.argv.slice(2));
