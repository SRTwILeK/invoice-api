// EasyInvoice webhook receiver, MINIMAL: for a first try in DEMO only. Webhooks are planned, not available yet.
// It checks the SEND code and acknowledges. It does NOT check the signature: never use it in production.
//
//   node minimal.mjs

import { createServer } from "node:http";

const { EASYINVOICE_WEBHOOK_SEND_CODE: SEND, EASYINVOICE_WEBHOOK_RECV_CODE: RECV, PORT = "4000" } = process.env;
if (!SEND || !RECV) throw new Error("Set EASYINVOICE_WEBHOOK_SEND_CODE and EASYINVOICE_WEBHOOK_RECV_CODE.");

createServer(async (req, res) => {
  let event;
  try {
    let text = "";
    for await (const chunk of req.setEncoding("utf8")) text += chunk;
    event = JSON.parse(text);
  } catch {
    // not JSON: refused below
  }
  if (event?.ack_hash !== SEND || typeof event.id !== "string") {
    res.writeHead(400).end();
    return;
  }
  console.log("received", JSON.stringify([event.type, event.id]));
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ acknowledged: true, event_id: event.id, ack_hash: RECV }));
}).listen(Number(PORT), "127.0.0.1", () => console.log(`Listening on http://127.0.0.1:${PORT}/`));
