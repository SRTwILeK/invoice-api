// End-to-end test of the Webhooks page in a real (headless) browser: the local test receiver, the prefilled event,
// the developer's own data, the receiver checks and the check of a delivery. No API server and no screenshots.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startExplorer, type ExplorerServer } from "../../src/server/app.ts";
import { MockCredentialStore } from "../mock-credentials.ts";
import { Browser, findBrowser, type Page } from "./browser.ts";

const executable = findBrowser();
const skip = executable ? false : process.env.CI ? false : "no Chrome, Chromium or Edge found (set EXPLORER_E2E_BROWSER)";
const tid = (id: string) => `[data-testid="${id}"]`;
const value = (id: string) => `document.querySelector('${tid(id)}').value`;

let ex: ExplorerServer;
let browser: Browser;
let page: Page;

describe("Webhooks page in a real browser", { skip }, () => {
  before(async () => {
    assert.ok(executable, "A browser is required in CI: install Chrome or set EXPLORER_E2E_BROWSER.");
    ex = await startExplorer({ port: 0, persist: false, credentials: new MockCredentialStore() });
    browser = await Browser.launch(executable as string);
    page = await browser.newPage();
  });
  after(async () => {
    await browser?.close();
    await ex?.close();
  });

  it("checks a receiver with the prefilled event", async () => {
    await page.goto(`${ex.url}#/webhooks`);
    await page.click(tid("wh-tab-receiver"));
    await page.click(tid("wh-receiver-toggle"));
    await page.click(tid("wh-use-receiver"));
    await page.waitFor(`JSON.parse(${value("wh-body")}).type === "invoice.issued"`);
    await page.click(tid("wh-check"));
    await page.waitFor(`document.querySelectorAll('[data-testid^="wh-check-"][data-status="PASS"]').length === 8`);
    assert.match(await page.text(tid("wh-summary")), /passed every check/);
  });

  it("sends the developer's own data, keeps it per event type, and resets it", async () => {
    await page.eval(`(() => { const e = JSON.parse(${value("wh-body")}); e.data.number = "MY-OWN-77"; window.own = JSON.stringify(e); })()`);
    await page.fill(tid("wh-body"), await page.eval<string>("window.own"));
    await page.click(tid("wh-send"));
    await page.waitFor(`document.querySelector('${tid("wh-result")}').textContent.includes("MY-OWN-77")`);
    assert.match(await page.text(tid("wh-result")), /Delivered/);
    await page.fill(tid("wh-type"), "payment.recorded");
    assert.equal(await page.eval(`JSON.parse(${value("wh-body")}).type`), "payment.recorded");
    await page.fill(tid("wh-type"), "invoice.issued");
    assert.equal(await page.eval(`JSON.parse(${value("wh-body")}).data.number`), "MY-OWN-77");
    await page.click(tid("wh-reset"));
    await page.waitFor(`JSON.parse(${value("wh-body")}).data.number !== "MY-OWN-77"`);
  });

  it("sends overwritten headers, which the receiver refuses", async () => {
    await page.eval(`document.querySelector('${tid("wh-advanced")}').click()`);
    await page.fill(tid("wh-signature"), "v1=00");
    await page.click(tid("wh-send"));
    await page.waitFor(`document.querySelector('${tid("wh-result")}').textContent.includes("HTTP 401")`);
    await page.click(tid("wh-tab-receiver"));
    await page.waitFor(`document.querySelectorAll('${tid("wh-received")}').length === 10`);
  });

  it("shows what a wrong acknowledgement leads to", async () => {
    await page.fill(tid("wh-reply"), "wrong-recv");
    await page.click(tid("wh-use-receiver"));
    await page.fill(tid("wh-signature"), "");
    await page.eval(`(async () => {
      const headers = { "X-Explorer-Session": document.querySelector('meta[name="explorer-session"]').content };
      for (let i = 0; i < 100; i++) {
        if ((await (await fetch("/api/webhook-receiver", { headers })).json()).reply === "wrong-recv") return;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error("the receiver's answer did not change");
    })()`);
    await page.click(tid("wh-send"));
    await page.waitFor(`document.querySelector('${tid("wh-result")}').textContent.includes("not the RECV code")`);
  });

  it("checks a delivery", async () => {
    await page.click(tid("wh-tab-verify"));
    await page.fill(tid("wh-v-id"), "evt_X");
    await page.fill(tid("wh-v-body"), "{}");
    await page.click(tid("wh-verify"));
    await page.waitFor(`document.querySelector('${tid("wh-step-signature")}')?.dataset.ok === "false"`);
    assert.match(await page.text(tid("wh-verdict")), /must refuse/);
  });

  it("fits a phone and produced no console errors", async () => {
    await page.viewport(390, 844, true);
    for (const t of ["send", "verify", "receiver"]) {
      await page.click(tid(`wh-tab-${t}`));
      assert.ok(await page.eval(`document.documentElement.scrollWidth <= window.innerWidth`), t);
    }
    assert.deepEqual(page.errors, []);
  });
});
