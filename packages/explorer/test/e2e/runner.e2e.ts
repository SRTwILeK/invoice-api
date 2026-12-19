// End-to-end test of the Test Runner page in a real (headless) browser against a local mock API: select suites,
// run, observe progress, inspect passed and failed results, filter, export the JSON report and reopen a request in
// the Request Builder without sending it. No screenshots. Run: npm run test:e2e.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startExplorer, type ExplorerServer } from "../../src/server/app.ts";
import { startRunnerMock, type RunnerMock } from "../../../test-runner/test/mock-api.ts";
import { MockCredentialStore } from "../mock-credentials.ts";
import { Browser, BROWSER_REQUIRED, findBrowser, type Page } from "./browser.ts";

const executable = findBrowser();
const tid = (id: string) => `[data-testid="${id}"]`;

let mock: RunnerMock;
let ex: ExplorerServer;
let browser: Browser;
let page: Page;

describe("Test Runner page in a real browser", () => {
  before(async () => {
    assert.ok(executable, BROWSER_REQUIRED);
    // A key with one business scope, and one endpoint that breaks the contract: a run with passes and a failure.
    mock = await startRunnerMock({ scopes: ["company.read"] });
    mock.override = (_m, p) => (p === "/bank-accounts" ? { status: 200, body: { items: "not-a-list" } } : undefined);
    // A wide window: a slow CI runner must still see the run in progress (700 ms was missed once on macOS).
    mock.delayMs = 3000;
    mock.delayPath = /^\/company$/;
    ex = await startExplorer({ port: 0, persist: false, credentials: new MockCredentialStore() });
    const call = (method: string, p: string, body: unknown) =>
      fetch(`${ex.url}api${p}`, { method, headers: { "X-Explorer-Session": ex.token, Origin: ex.url.replace(/\/$/, ""), "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<{ id: string }>);
    const conn = await call("POST", "/connections", { name: "Runner mock", baseUrl: mock.baseUrl, environment: "demo" });
    await call("PUT", `/connections/${conn.id}/key`, { apiKey: mock.keys.demo, remember: false });
    browser = await Browser.launch(executable as string);
    page = await browser.newPage();
    await page.emulateColorScheme("light");
  });
  after(async () => {
    await browser?.close();
    await ex?.close();
    await mock?.close();
  });

  it("opens the page without starting anything", async () => {
    await page.goto(`${ex.url}#/runner`);
    await page.waitFor(`document.querySelector('${tid("runner-suite-smoke")}')`);
    assert.equal(await page.eval(`document.querySelector('.nav-link.active')?.dataset.view`), "runner");
    assert.match(await page.text(tid("runner-execution")), /Tests never start by themselves/);
    assert.equal(mock.requests.length, 0);
  });

  it("selects suites", async () => {
    await page.click(tid("runner-select-none"));
    await page.waitFor(`document.querySelector('${tid("runner-run")}').disabled`);
    // "All read-only" never includes a business (write) suite.
    await page.click(tid("runner-select-all"));
    await page.waitFor(`document.querySelector('${tid("runner-suite-smoke")}').checked`);
    assert.equal(await page.eval(`document.querySelector('${tid("runner-suite-issuing")}').checked`), false);
    assert.equal(await page.eval(`!!document.querySelector('${tid("runner-demo-writes")}')`), false);
    // Business workflows: run stays disabled until the DEMO write opt-in is confirmed.
    await page.click(tid("runner-select-business"));
    await page.waitFor(`document.querySelector('${tid("runner-suite-issuing")}').checked && !!document.querySelector('${tid("runner-demo-writes")}')`);
    assert.equal(await page.eval(`document.querySelector('${tid("runner-run")}').disabled`), true);
    await page.click(tid("runner-select-everything"));
    await page.waitFor(`document.querySelector('${tid("runner-suite-smoke")}').checked`);
    assert.equal(await page.eval(`[...document.querySelectorAll('[data-testid^="runner-suite-"]')].every((c) => c.checked)`), true);
    assert.equal(await page.eval(`document.querySelector('${tid("runner-run")}').disabled`), true);
    await page.click(tid("runner-demo-optin"));
    await page.waitFor(`!document.querySelector('${tid("runner-run")}').disabled`);
    await page.click(tid("runner-select-none"));
    await page.waitFor(`!document.querySelector('${tid("runner-suite-connection")}').checked`);
    await page.click(tid("runner-suite-connection"));
    await page.click(tid("runner-suite-smoke"));
    await page.waitFor(`!document.querySelector('${tid("runner-run")}').disabled`);
    assert.equal(await page.eval(`[...document.querySelectorAll('[data-testid^="runner-suite-"]')].filter((c) => c.checked).length`), 2);
  });

  it("runs and shows progress while running", async () => {
    await page.click(tid("runner-run"));
    // GET /company is slow: the run is caught in progress, with some results already in.
    await page.waitFor(`document.querySelector('${tid("runner-status")}')?.dataset.status === "running" && Number(document.querySelector('${tid("runner-counts")}')?.dataset.passed) > 0`);
    const midway = await page.eval<{ now: number; max: number; current: string }>(`(() => { const b = document.querySelector('${tid("runner-progress")}'); return { now: Number(b.getAttribute('aria-valuenow')), max: Number(b.getAttribute('aria-valuemax')), current: document.querySelector('${tid("runner-current")}').textContent }; })()`);
    assert.ok(midway.now > 0 && midway.now < midway.max, JSON.stringify(midway));
    assert.match(midway.current, /›/);
    assert.ok(await page.eval(`!!document.querySelector('${tid("runner-cancel")}')`), "a running test run can be cancelled");
    await page.waitFor(`document.querySelector('${tid("runner-status")}')?.dataset.status === "finished"`, 20_000);
    assert.equal(await page.eval(`document.querySelector('${tid("runner-status")}').dataset.outcome`), "failed");
  });

  it("shows failed and passed results with their details, and filters them", async () => {
    const counts = await page.eval<Record<string, string>>(`({ ...document.querySelector('${tid("runner-counts")}').dataset })`);
    assert.equal(counts.failed, "1");
    assert.ok(Number(counts.passed) >= 7);
    // The failure is listed first in its suite.
    assert.equal(await page.eval(`document.querySelector('${tid("runner-group-smoke")} ${tid("runner-result")}').dataset.id`), "smoke.bankAccountsList");

    await page.click(tid("runner-filter-failed"));
    await page.waitFor(`[...document.querySelectorAll('${tid("runner-result")}')].every((r) => r.dataset.status === "FAIL")`);
    assert.equal(await page.eval(`document.querySelectorAll('${tid("runner-result")}').length`), 1);
    await page.click(`[data-id="smoke.bankAccountsList"] .rr-row`);
    await page.waitFor(`document.querySelector('${tid("runner-detail")}')`);
    const detail = await page.text(tid("runner-detail"));
    for (const text of ["Contract mismatch", "Expected", "HTTP 200 matching the bankAccountsList response schema", "body.items", "req_mock_"]) assert.ok(detail.includes(text), `detail lacks ${text}: ${detail}`);

    await page.click(tid("runner-filter-skipped"));
    await page.waitFor(`document.querySelector('[data-id="smoke.contactsList"]')`);
    assert.ok((await page.text('[data-id="smoke.contactsList"]')).includes("Missing permission"));
    assert.ok(await page.eval(`[...document.querySelectorAll('${tid("runner-result")}')].every((r) => r.dataset.status === "SKIPPED")`));

    await page.click(tid("runner-filter-passed"));
    await page.waitFor(`document.querySelector('[data-id="smoke.companyGet"]') && [...document.querySelectorAll('${tid("runner-result")}')].every((r) => r.dataset.status === "PASS")`);
    await page.click(`[data-id="smoke.companyGet"] .rr-row`);
    await page.waitFor(`document.querySelector('[data-id="smoke.companyGet"] ${tid("runner-detail")}')`);
    assert.match(await page.text(`[data-id="smoke.companyGet"] ${tid("runner-detail")}`), /verified by the API[\s\S]*HTTP 200/);
    await page.click(tid("runner-filter-all"));
  });

  it("exports the JSON report without credentials", async () => {
    await page.eval(`(() => { window.__report = undefined; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__report = b.text(); return orig.call(URL, b); }; })()`);
    await page.click(tid("runner-export"));
    await page.waitFor(`window.__report !== undefined`);
    const text = await page.eval<string>(`window.__report`);
    const report = JSON.parse(text);
    assert.equal(report.reportType, "easyinvoice-api-test-report");
    assert.equal(report.run.outcome, "failed");
    assert.deepEqual(report.run.suites, ["connection", "smoke"]);
    assert.ok(!text.includes(mock.keys.demo.split(".")[1] as string), "the key secret is in the report");
    assert.ok(!/authorization|bearer/i.test(text));
  });

  it("opens a result in the Request Builder without sending it", async () => {
    const sent = mock.requests.length;
    // Expanded earlier in this session (the page keeps open details); open it only if it is closed.
    await page.eval(`document.querySelector('[data-id="smoke.bankAccountsList"]:not(.open) .rr-row')?.click()`);
    await page.waitFor(`document.querySelector('[data-id="smoke.bankAccountsList"] ${tid("runner-open-builder")}')`);
    await page.click(`[data-id="smoke.bankAccountsList"] ${tid("runner-open-builder")}`);
    await page.waitFor(`location.hash === "#/explorer/bankAccountsList" && document.querySelector('.builder-head h2')?.textContent === "/bank-accounts"`);
    assert.equal(mock.requests.length, sent, "opening the request sent nothing");
  });

  it("keeps the session's results when coming back, and produced no console errors", async () => {
    await page.goto(`${ex.url}#/runner`);
    await page.waitFor(`document.querySelector('${tid("runner-status")}')?.dataset.outcome === "failed"`);
    assert.ok(await page.eval(`document.querySelectorAll('${tid("runner-result")}').length > 10`));
    assert.deepEqual(page.errors, []);
  });
});
