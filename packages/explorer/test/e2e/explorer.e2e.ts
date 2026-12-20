// End-to-end smoke test in a real (headless) browser: the actual Explorer UI against a local mock EasyInvoice API.
// It creates and switches connections, enters a synthetic key, tests the connection, searches and sends requests,
// runs a negative test, confirms a PROD write, generates code, uses history and documentation, and switches the
// theme, and fails on any console error. Run: npm run test:e2e (EXPLORER_E2E_BROWSER selects the browser;
// EXPLORER_E2E_SCREENSHOTS=<folder> saves screenshots).

import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { startExplorer, type ExplorerServer } from "../../src/server/app.ts";
import { startMockApi, type MockApi } from "../mock-api.ts";
import { MockCredentialStore } from "../mock-credentials.ts";
import { Browser, BROWSER_REQUIRED, findBrowser, type Page } from "./browser.ts";

const executable = findBrowser();
const shots = process.env.EXPLORER_E2E_SCREENSHOTS;

let mock: MockApi;
let ex: ExplorerServer;
// A mock credential store: the browser test never touches the real keychain.
const credentials = new MockCredentialStore();
let browser: Browser;
let page: Page;

async function shot(name: string): Promise<void> {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await new Promise((r) => setTimeout(r, 250));
  await page.screenshot(path.join(shots, `${name}.png`));
}

const tid = (id: string) => `[data-testid="${id}"]`;

async function outcome(): Promise<{ outcome: string; status: string }> {
  await page.waitFor(`document.querySelector('[data-testid="outcome"]') && !document.querySelector('[data-testid="sending"]')`, 15_000);
  return page.eval(`({ outcome: document.querySelector('[data-testid="outcome"]').dataset.outcome, status: document.querySelector('[data-testid="status"]')?.textContent ?? "" })`);
}

async function sendAndWait(): Promise<{ outcome: string; status: string }> {
  await page.eval(`document.querySelector('[data-testid="outcome"]')?.removeAttribute('data-testid')`);
  await page.click(tid("send"));
  return outcome();
}


/** Real input events (CDP), so hover, touch and keyboard behave as in a browser, not as synthetic DOM events. */
async function center(selector: string): Promise<{ x: number; y: number }> {
  await page.waitFor(page.q(selector));
  return page.eval(`(() => { const el = ${page.q(selector)}; el.scrollIntoView({ block: "center" }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}
async function mouseTo(x: number, y: number): Promise<void> {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "mouse" });
}
async function key(k: "Enter" | "Escape" | "Tab"): Promise<void> {
  const code = { Enter: 13, Escape: 27, Tab: 9 }[k];
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: code, ...(k === "Enter" ? { text: "\r" } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: code });
}
async function tap(selector: string): Promise<void> {
  const { x, y } = await center(selector);
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const helpOpen = `document.querySelector('[data-testid="help-popover"]')?.hidden === false`;
const helpClosed = `(!document.querySelector('[data-testid="help-popover"]') || document.querySelector('[data-testid="help-popover"]').hidden)`;
const helpText = () => page.eval<string>(`document.querySelector('[data-testid="help-popover"]').textContent`);
const helpInViewport = () => page.eval<boolean>(`(() => { const r = document.querySelector('[data-testid="help-popover"]').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`);
/** Every value of the Request Builder's form, to prove that the help changes none of them. */
const formState = () => page.eval<string>(`JSON.stringify([...document.querySelectorAll('.builder input, .builder select, .builder textarea')].map((e) => [e.value, e.checked]))`);

describe("Explorer in a real browser", () => {
  before(async () => {
    assert.ok(executable, BROWSER_REQUIRED);
    mock = await startMockApi();
    ex = await startExplorer({ port: 0, persist: false, credentials });
    browser = await Browser.launch(executable);
    page = await browser.newPage();
    await page.emulateColorScheme("light");
  });
  after(async () => {
    await browser?.close();
    await ex?.close();
    await mock?.close();
  });

  it("starts, renders and leads to creating a connection", async () => {
    await page.goto(ex.url);
    await page.waitFor(`location.hash === "#/settings"`);
    assert.equal(await page.eval(`document.title`), "Settings · EasyInvoice API Explorer");
    assert.ok(await page.eval(`document.querySelectorAll('.nav-link').length >= 5`));
    await page.click(tid("new-connection"));
    await page.fill(tid("conn-name"), "Mock DEMO");
    await page.fill(tid("conn-url"), mock.baseUrl);
    assert.equal(await page.eval(`document.querySelector('${tid("env-demo")}').checked`), true, "DEMO is the default");
    await page.click(tid("conn-save"));
    await page.waitFor(`document.querySelector('[data-testid="conn-Mock DEMO"]')`);
    assert.equal(mock.requests.length, 0, "creating a connection sends nothing");
  });

  it("holds the API key on the server only; remembering it saves it in the credential store", async () => {
    assert.equal(await page.eval<boolean>(`document.querySelector('${tid("key-remember")}').checked`), true, "remember is the default when the store is available");
    assert.match(await page.text(tid("key-storage-note")), /saved in the Mock credential store.*Unchecked: kept for this session only/);
    await page.fill(tid("key-input"), mock.keys.demo);
    await page.click(tid("key-save"));
    await page.waitFor(`document.querySelector('${tid("key-hint")}')`);
    assert.match(await page.text(tid("key-hint")), /^inv_demo_[a-z0-9]+\.\[REDACTED\]$/);
    const secret = mock.keys.demo.split(".")[1] ?? "";
    const leak = await page.eval<boolean>(`(() => {
      const s = ${JSON.stringify(secret)};
      const stores = [JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.documentElement.outerHTML, document.cookie];
      for (const i of document.querySelectorAll('input')) stores.push(i.value);
      return stores.some((x) => x.includes(s));
    })()`);
    assert.equal(leak, false, "the key is in the page or the browser's storage");
    assert.match(await page.text('[data-testid="conn-Mock DEMO"] .key-row'), /Saved on this device/);
    assert.equal(credentials.entries.size, 1);
    await shot("settings-light");
  });

  it("replaces a saved key with a session-only key and back", async () => {
    await page.click(tid("key-replace"));
    await page.waitFor(`document.querySelector('${tid("key-input")}')`);
    await page.eval(`document.querySelector('${tid("key-remember")}').click()`);
    await page.fill(tid("key-input"), mock.keys.demo);
    await page.click(tid("key-save"));
    await page.waitFor(`document.querySelector('[data-testid="conn-Mock DEMO"] .key-row')?.textContent.includes("This session only")`);
    assert.equal(credentials.entries.size, 0, "the saved key was removed");
    await page.click(tid("key-replace"));
    await page.waitFor(`document.querySelector('${tid("key-input")}')`);
    await page.fill(tid("key-input"), mock.keys.demo);
    await page.click(tid("key-save"));
    await page.waitFor(`document.querySelector('[data-testid="conn-Mock DEMO"] .key-row')?.textContent.includes("Saved on this device")`);
    assert.equal(credentials.entries.size, 1);
  });

  it("tests the connection on request and shows the overview", async () => {
    await page.goto(`${ex.url}#/overview`);
    await page.waitFor(`document.querySelector('${tid("test-connection")}')`);
    assert.equal(mock.requests.length, 0, "nothing is sent automatically");
    await page.click(tid("test-connection"));
    await page.waitFor(`document.querySelector('${tid("capabilities")}')`);
    const text = await page.eval<string>(`document.querySelector('.view').textContent`);
    for (const s of ["Example Trade d.o.o.", "example-webshop", "2026-12-20.r27", "60 / min", "not_implemented", "Connected"]) assert.ok(text.includes(s), s);
    assert.deepEqual(mock.requests.map((r) => r.url), ["/api/v1/demo/me", "/api/v1/demo/capabilities"]);
    await shot("overview-light");
  });

  it("navigates and searches endpoints from the specification", async () => {
    await page.goto(`${ex.url}#/explorer`);
    await page.waitFor(`document.querySelector('${tid("ep-me")}') && document.querySelector('${tid("ep-capabilities")}')`);
    await page.fill(tid("endpoint-search"), "capab");
    await page.waitFor(`!document.querySelector('${tid("ep-me")}') && document.querySelector('${tid("ep-capabilities")}')`);
    await page.fill(tid("spec-select"), "preview");
    await page.fill(tid("endpoint-search"), "post invoices");
    await page.waitFor(`document.querySelectorAll('a.ep-item').length > 0 && [...document.querySelectorAll('a.ep-item .method')].every((m) => m.textContent === 'POST')`);
    assert.equal(await page.eval(`[...document.querySelectorAll('a.ep-item .method')].every((m) => m.textContent === 'POST')`), true);
    await page.fill(tid("spec-select"), "release");
    await page.fill(tid("endpoint-search"), "");
  });

  it("builds and sends GET /me, and inspects the response and its validation", async () => {
    await page.click(tid("ep-me"));
    await page.waitFor(`location.hash === "#/explorer/me" && document.querySelector('.builder-head h2')?.textContent === "/me"`);
    await page.waitFor(`document.querySelector('.val-ok')`);
    const before = mock.requests.length;
    const r = await sendAndWait();
    assert.equal(r.outcome, "success");
    assert.match(r.status, /^200/);
    assert.equal(mock.requests.length, before + 1);
    assert.equal(mock.requests.at(-1)?.headers.authorization, `Bearer ${mock.keys.demo}`);
    await page.click(tid("tab-validation"));
    assert.ok((await page.text(".inspector .tab-panel")).includes("The response matches the contract"));
    await page.click(tid("tab-raw"));
    assert.ok((await page.text(tid("raw-body"))).includes("Example Trade d.o.o."));
    await page.click(tid("tab-formatted"));
    await shot("explorer-light");
  });

  it("shows an API error response as an inspectable response", async () => {
    await page.click(tid("ep-custom"));
    await page.waitFor(`document.querySelector('${tid("url")}')`);
    await page.fill(tid("url"), `${mock.baseUrl}/api/v1/demo/invoices`);
    const r = await sendAndWait();
    assert.equal(r.outcome, "api-error");
    assert.match(r.status, /^403/);
    assert.ok((await page.text(tid("api-error"))).includes("forbidden"));
  });

  it("runs a negative test with a missing key, and explains a local refusal", async () => {
    await page.click(tid("ep-me"));
    await page.waitFor(`document.querySelector('.builder-head h2')?.textContent === "/me"`);
    await page.click(tid("negative-toggle"));
    await page.waitFor(`document.querySelector('${tid("negative-auth")}')`);
    assert.ok((await page.text(".neg-note")).includes("cannot bypass"));
    await page.fill(tid("negative-auth"), "missing");
    const r = await sendAndWait();
    assert.equal(r.outcome, "auth-failure");
    assert.equal(mock.requests.at(-1)?.headers.authorization, undefined);
    await page.click(tid("negative-toggle"));
    // A URL of the other environment: refused locally, nothing sent.
    await page.click(tid("ep-custom"));
    await page.fill(tid("url"), `${mock.baseUrl}/api/v1/prod/me`);
    const before = mock.requests.length;
    const refused = await sendAndWait();
    assert.equal(refused.outcome, "policy-refusal");
    assert.ok((await page.text(".view")).includes("environment_mismatch"));
    assert.equal(mock.requests.length, before);
  });

  it("generates example code without the key", async () => {
    await page.click(tid("ep-me"));
    await page.waitFor(`document.querySelector('.builder-head h2')?.textContent === "/me"`);
    await page.click(tid("generate-code"));
    await page.waitFor(`document.querySelector('${tid("code")}')?.textContent.includes("curl")`);
    for (const lang of ["php", "python", "javascript", "curl"]) {
      await page.click(tid(`code-${lang}`));
      const code = await page.text(tid("code"));
      assert.ok(code.includes("EASYINVOICE_API_KEY"), lang);
      assert.ok(!code.includes(mock.keys.demo.split(".")[1] ?? "§"), lang);
      assert.ok(code.includes(`${mock.baseUrl}/api/v1/demo/me`), lang);
    }
    await page.eval(`document.querySelector('dialog.modal .modal-foot button').click()`);
  });

  it("confirms PROD writes, request by request, and switches connections", async () => {
    await page.goto(`${ex.url}#/settings`);
    await page.click(tid("new-connection-top"));
    await page.fill(tid("conn-name"), "Mock PROD");
    await page.fill(tid("conn-url"), mock.baseUrl);
    await page.click(tid("env-prod"));
    await page.click(tid("conn-save"));
    await page.waitFor(`document.querySelector('[data-testid="conn-Mock PROD"]')`);
    await page.eval(`document.querySelector('[data-testid="conn-Mock PROD"] [data-testid="conn-activate"]').click()`);
    await page.waitFor(`document.documentElement.dataset.env === "prod"`);
    await page.fill(`[data-testid="conn-Mock PROD"] ${tid("key-input")}`, mock.keys.prod);
    await page.click(`[data-testid="conn-Mock PROD"] ${tid("key-save")}`);
    await page.waitFor(`document.querySelector('[data-testid="conn-Mock PROD"] ${tid("key-hint")}')`);
    assert.equal(await page.eval(`!document.querySelector('.env-banner').hidden`), true, "PROD banner visible");

    await page.goto(`${ex.url}#/explorer`);
    await page.click(tid("ep-custom"));
    await page.fill(tid("method"), "POST");
    await page.fill(tid("url"), `${mock.baseUrl}/api/v1/prod/test-write`);
    await page.click(tid("btab-body"));
    await page.fill(tid("body-type"), "json");
    await page.fill(tid("body"), '{"amount":"1.00"}');
    const before = mock.requests.length;

    // Cancelled confirmation: nothing is sent.
    await page.click(tid("send"));
    await page.waitFor(`document.querySelector('${tid("prod-confirm")}')`);
    assert.equal(await page.eval(`document.querySelector('${tid("prod-confirm")}').disabled`), true, "confirm needs the acknowledgement");
    assert.ok((await page.text(tid("confirm-url"))).endsWith("/api/v1/prod/test-write"));
    await shot("prod-confirmation-light");
    await page.click(tid("prod-cancel"));
    assert.equal(mock.requests.length, before);

    // Confirmed: sent exactly once.
    await page.click(tid("send"));
    await page.waitFor(`document.querySelector('${tid("prod-ack")}')`);
    await page.click(tid("prod-ack"));
    await page.eval(`document.querySelector('${tid("prod-ack")}').dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.click(tid("prod-confirm"));
    const r = await outcome();
    assert.equal(r.outcome, "success");
    assert.equal(mock.requests.length, before + 1);
    assert.equal(mock.requests.at(-1)?.body, '{"amount":"1.00"}');

    // A changed request needs a new confirmation.
    await page.click(tid("btab-body"));
    await page.fill(tid("body"), '{"amount":"2.00"}');
    await page.click(tid("send"));
    await page.waitFor(`document.querySelector('${tid("prod-confirm")}')`);
    await page.click(tid("prod-cancel"));
    assert.equal(mock.requests.length, before + 1);

    // Switch back to DEMO through the top bar.
    const demoId = await page.eval<string>(`[...document.querySelectorAll('${tid("connection-switch")} option')].find((o) => o.textContent.startsWith("Mock DEMO")).value`);
    await page.fill(tid("connection-switch"), demoId);
    await page.waitFor(`document.documentElement.dataset.env === "demo"`);
  });

  it("keeps a session history and loads an entry into the builder without sending it", async () => {
    await page.goto(`${ex.url}#/history`);
    await page.waitFor(`document.querySelectorAll('${tid("history-row")}').length >= 6`);
    const rows = await page.eval<number>(`document.querySelectorAll('${tid("history-row")}').length`);
    const before = mock.requests.length;
    await page.eval(`[...document.querySelectorAll('${tid("history-row")}')].find((r) => r.textContent.includes('/api/v1/demo/me') && !r.textContent.includes('connection test')).click()`);
    await page.waitFor(`document.querySelector('${tid("load-into-builder")}')`);
    await shot("history-light");
    await page.click(tid("load-into-builder"));
    await page.waitFor(`location.hash.startsWith("#/explorer")`);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(mock.requests.length, before, "loading from history sends nothing");
    await page.goto(`${ex.url}#/history`);
    await page.waitFor(`document.querySelectorAll('${tid("history-row")}').length === ${rows}`);
    await page.click(tid("clear-history"));
    await page.click(tid("confirm-clear"));
    await page.waitFor(`document.querySelectorAll('${tid("history-row")}').length === 0`);
  });

  it("opens the documentation and navigates between pages", async () => {
    await page.goto(`${ex.url}#/docs/getting-started`);
    await page.waitFor(`document.querySelector('${tid("doc-content")} h1')?.textContent === "Getting started"`);
    assert.equal(await page.text(tid("doc-revision")), "2026-12-20.r27");
    for (const slug of ["authentication", "permissions", "environments", "capabilities", "errors", "reference", "examples"]) {
      await page.click(tid(`doc-${slug}`));
      await page.waitFor(`location.hash === "#/docs/${slug}" && document.querySelector('${tid("doc-content")} h1')`);
    }
    await page.eval(`document.querySelector('${tid("doc-content")} a[href^="#/docs/"]')?.click()`);
    await page.waitFor(`document.querySelector('${tid("doc-content")} h1')`);
    await shot("docs-light");
  });

  it("follows the system theme and the user's choice", async () => {
    const bg = () => page.eval<string>(`getComputedStyle(document.body).backgroundColor`);
    await page.click(tid("theme-system"));
    await page.emulateColorScheme("dark");
    await page.waitFor(`document.documentElement.dataset.theme === "dark"`);
    assert.equal(await bg(), "rgb(14, 27, 51)");
    await page.click(tid("theme-light"));
    await page.waitFor(`document.documentElement.dataset.theme === "light"`);
    assert.equal(await bg(), "rgb(238, 243, 249)");
    await page.click(tid("theme-dark"));
    await page.emulateColorScheme("light");
    assert.equal(await page.eval(`document.documentElement.dataset.theme`), "dark", "an explicit choice wins over the system");
    await page.goto(`${ex.url}#/overview`);
    assert.equal(await page.eval(`document.documentElement.dataset.theme`), "dark", "the choice survives a reload");
    await shot("overview-dark");
    await page.click(tid("theme-system"));
  });

  it("explains query parameters in context, from the specification, without changing the request", async () => {
    await page.goto(`${ex.url}#/explorer/itemsList`);
    await page.waitFor(`document.querySelector('${tid("help-query-q")}')`);
    const form = await formState();
    // No description in the contract: a notice, never an invented meaning.
    await page.click(tid("help-query-q"));
    await page.waitFor(helpOpen);
    assert.ok(await page.eval(`document.querySelector('${tid("help-missing")}') !== null && document.querySelector('${tid("help-desc")}') === null`));
    assert.match(await helpText(), /qquery parameter.*optional.*Type\s*string/s);
    // A $ref'd parameter: its description and facts come from the component.
    await page.click(tid("help-query-cursor"));
    await page.waitFor(`document.querySelector('${tid("help-desc")}')?.textContent === "opaque, from the previous page's next_cursor"`);
    assert.equal(await page.eval(`document.querySelectorAll('${tid("help-popover")}').length`), 1, "one shared popover");
    assert.equal(await page.eval(`document.querySelectorAll('.help-btn[aria-expanded="true"]').length`), 1, "one help open at a time");
    await page.click(tid("help-query-limit"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-popover")}').textContent.includes("limit")`);
    const limit = await helpText();
    for (const part of ["Default50", "Minimum1", "Maximum200", "integer"]) assert.ok(limit.replace(/\s/g, "").includes(part), part);
    assert.equal(await helpInViewport(), true);
    await shot("help-query-light");
    await key("Escape");
    await page.waitFor(helpClosed);
    assert.equal(await formState(), form, "opening help changes no request value");
  });

  it("opens help by mouse hover, keyboard and touch", async () => {
    await page.goto(`${ex.url}#/explorer/contactsList`);
    await page.waitFor(`document.querySelector('${tid("help-query-limit")}')`);
    // Hover opens after a short delay and closes when the pointer leaves.
    const c = await center(tid("help-query-limit"));
    await mouseTo(c.x, c.y);
    await page.waitFor(helpOpen, 3000);
    await mouseTo(2, 2);
    await page.waitFor(helpClosed, 3000);
    // Keyboard: Enter opens and moves focus into the help; Escape closes and returns focus to the button.
    await page.eval(`document.querySelector('${tid("help-query-cursor")}').focus()`);
    await key("Enter");
    await page.waitFor(`${helpOpen} && document.activeElement === document.querySelector('${tid("help-popover")}')`);
    await key("Escape");
    await page.waitFor(`${helpClosed} && document.activeElement === document.querySelector('${tid("help-query-cursor")}')`);
    // Touch on a phone: a bottom sheet inside the viewport, closed with its close button.
    await page.viewport(390, 844, true);
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await page.goto(`${ex.url}#/explorer/contactsList`);
    await page.waitFor(`document.querySelector('${tid("help-query-external_ref_prefix")}')`);
    await tap(tid("help-query-external_ref_prefix"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-popover")}').classList.contains("sheet")`);
    assert.equal(await helpInViewport(), true);
    await shot("help-mobile");
    await tap(tid("help-close"));
    await page.waitFor(helpClosed);
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await page.viewport(1440, 900);
  });

  it("documents path parameters, headers, the Idempotency-Key, the endpoint and the body", async () => {
    // A path parameter with a $ref'd schema; the same name as a query parameter elsewhere means something else.
    await page.goto(`${ex.url}#/explorer/contactByRef`);
    await page.click(tid("help-path-external_ref"));
    await page.waitFor(helpOpen);
    const pathHelp = (await helpText()).replace(/\s/g, "");
    assert.ok(pathHelp.includes("pathparameter") && pathHelp.includes("Length1–128characters") && pathHelp.includes("Pattern"), pathHelp);
    await page.goto(`${ex.url}#/explorer/contactsList`);
    await page.click(tid("help-query-external_ref"));
    await page.waitFor(helpOpen);
    assert.ok(!(await helpText()).includes("Length"), "the query parameter of the same name has no such constraint");
    // A long endpoint description stays inside the viewport, scrollable.
    await page.goto(`${ex.url}#/explorer/invoiceIssue`);
    await page.click(tid("help-operation"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-desc")}')?.textContent.length > 300`);
    assert.equal(await helpInViewport(), true);
    await shot("help-operation-light");
    await page.click(tid("help-path-id"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-popover")}').textContent.includes("Minimum")`);
    await page.click(tid("btab-headers"));
    await page.click(tid("help-idempotency"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-popover")}').textContent.includes("Idempotency-Key")`);
    assert.ok((await helpText()).replace(/\s/g, "").includes("Length1–128characters"));
    await page.click(tid("help-headers-X-EasyInvoice-Simulate"));
    await page.waitFor(`document.querySelector('${tid("help-desc")}')?.textContent.startsWith("DEMO only")`);
    // The body: its schema next to the raw editor, nested fields included.
    await page.goto(`${ex.url}#/explorer/contactCreate`);
    await page.click(tid("btab-body"));
    await page.click(tid("body-mode-raw"));
    await page.click(tid("help-body"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-popover")}').textContent.includes("application/json")`);
    await page.eval(`document.querySelector('${tid("body-fields")}').open = true`);
    await page.click(`[data-testid="help-field-address.country"]`);
    await page.waitFor(`document.querySelector('${tid("help-desc")}')?.textContent === "ISO 3166-1 alpha-2"`);
    assert.ok(await page.eval(`document.querySelector('${tid("body")}') !== null`), "the raw JSON editor stays");
    await page.emulateColorScheme("dark");
    await page.waitFor(`document.documentElement.dataset.theme === "dark"`);
    await shot("help-body-dark");
    await page.emulateColorScheme("light");
    await key("Escape");
  });

  it("follows the selected specification", async () => {
    await page.goto(`${ex.url}#/explorer/me`);
    await page.waitFor(`document.querySelector('${tid("help-operation")}')`);
    await page.fill(tid("spec-select"), "preview");
    await page.waitFor(`document.querySelector('.ep-contract')?.textContent.includes("Preview")`);
    await page.click(tid("help-operation"));
    await page.waitFor(`${helpOpen} && document.querySelector('${tid("help-popover")}').textContent.includes("GET /me")`);
    await key("Escape");
    // A planned operation exists only in the preview: the form keeps that contract and says so. (Checked when the
    // published preview has a planned operation; revision 2026-12-20.r27 has none.)
    const preview = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "..", "..", "..", "openapi", "openapi-preview.json"), "utf8")) as { paths: Record<string, Record<string, { operationId?: string; "x-status"?: string }>> };
    const planned = Object.values(preview.paths).flatMap((item) => Object.values(item)).find((o) => o?.["x-status"] === "planned" && o.operationId);
    if (planned) {
      await page.goto(`${ex.url}#/explorer/${planned.operationId}`);
      await page.waitFor(`document.querySelector('.builder-head h2')`);
      await page.fill(tid("spec-select"), "release");
      await page.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes("not in the release specification"))`);
    }
    await page.fill(tid("spec-select"), "release");
  });

  it("shows the overview dashboard: status, unified capabilities, alerts and states", async () => {
    await page.viewport(1920, 1080);
    mock.overrides.capabilities = (c) => ({
      ...c,
      capabilities: {
        me: { available: true, in_scope: true },
        "invoices.read": { available: false, in_scope: false, blockers: [{ code: "not_implemented", message: "Not available in this release." }] },
        "invoices.issue": { available: false, in_scope: true, blockers: [{ code: "feature_disabled", feature: "fiscalization" }, { code: "certificate_missing", message: "The fiscalization certificate is missing." }] },
        "contacts.read": { available: true, in_scope: false },
        "items.read": { available: null, in_scope: true },
      },
      legal: { operate: false, pending_documents: [{ code: "terms" }] },
    });
    mock.overrides.me = (m) => ({ ...m, api: { version: "1", contract: "2027-01-01" } });
    await page.goto(`${ex.url}#/overview`);
    await page.click(tid("test-connection"));
    // Status figures, and a contract mismatch that is not a connection failure.
    await page.waitFor(`document.querySelector('${tid("cap-count")}')?.textContent === "Capabilities available1 of 5"`);
    assert.match(await page.text(tid("compat")), /Server is newer/);
    assert.ok(await page.eval(`document.querySelector('${tid("ov-contract")}') && !document.querySelector('${tid("overview-error")}')`));
    // Several blockers are kept, and filtering counts every one of them.
    const shown = () => page.eval<string[]>(`[...document.querySelectorAll('${tid("capabilities")} .cap-row')].map((r) => r.dataset.cap)`);
    await page.click(tid("cap-filter-configuration"));
    assert.deepEqual(await shown(), ["invoices.issue"]);
    await page.click(tid("cap-filter-other-blocker"));
    assert.deepEqual(await shown(), ["invoices.issue"]);
    await page.click(tid("cap-filter-missing-scope"));
    assert.deepEqual(await shown(), ["contacts.read", "invoices.read"]);
    await page.click(tid("cap-filter-unknown"));
    assert.deepEqual(await shown(), ["items.read"]);
    assert.ok(await page.eval(`document.querySelector('${tid("ov-legal")}') !== null`), "the legal warning stays visible while filtering");
    await page.click(tid("cap-filter-all"));
    await page.fill(tid("cap-search"), "certificate");
    assert.deepEqual(await shown(), ["invoices.issue"]);
    // Raw blocker codes and messages stay reachable in the row's details.
    await page.eval(`document.querySelector('[data-cap="invoices.issue"] summary').click()`);
    assert.match(await page.text(`[data-cap="invoices.issue"] .cap-detail`), /feature_disabled.*fiscalization.*certificate_missing.*The fiscalization certificate is missing\./s);
    await page.fill(tid("cap-search"), "");
    assert.equal(await page.eval(`document.documentElement.scrollWidth <= innerWidth + 1`), true, "no horizontal overflow");
    // An authentication failure: a clear error with diagnostics and no empty cards.
    const real = mock.keys.demo;
    mock.keys.demo = `${real}x`;
    await page.click(tid("test-connection"));
    await page.waitFor(`document.querySelector('${tid("overview-error")}')`);
    assert.match(await page.text(tid("overview-error")), /Authentication failure.*HTTP 401.*unauthorized/s);
    assert.ok(await page.eval(`!document.querySelector('${tid("ov-company")}') && !document.querySelector('${tid("ov-stats")}')`));
    mock.keys.demo = real;
    mock.overrides = {};
    await page.click(tid("test-connection"));
    await page.waitFor(`!document.querySelector('${tid("overview-error")}') && document.querySelector('${tid("ov-company")}')`);
    await page.viewport(1440, 900);
  });

  // --- the request body form, generated from the schema --------------------------------------------------
  const f = (path: string) => tid(`f:${path}`);
  const pick = (path: string, text: string) =>
    page.eval(`(() => { const el = document.querySelector('${f(path)}'); const o = [...el.options].find((x) => x.textContent === ${JSON.stringify(text)}); if (!o) throw new Error("no option " + ${JSON.stringify(text)}); el.value = o.value; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  const rawBody = async (): Promise<unknown> => {
    await page.click(tid("body-mode-raw"));
    const text = await page.eval<string>(`document.querySelector('${tid("body")}').value`);
    await page.click(tid("body-mode-form"));
    await page.waitFor(`document.querySelector('${tid("body-form")}')`);
    return JSON.parse(text);
  };
  const visible = (selector: string) => page.eval<boolean>(`(() => { const e = document.querySelector('${selector}'); return Boolean(e) && !e.hidden; })()`);
  const lastBody = () => JSON.parse(mock.requests.at(-1)?.body ?? "null") as Record<string, unknown>;

  it("opens POST /invoices on a body form generated from the schema and sends exactly the body it shows", async () => {
    mock.overrides.write = (method, p, body) => {
      if (method !== "POST") return undefined;
      let v: { lines?: Array<{ quantity?: string }> } = {};
      try {
        v = JSON.parse(body);
      } catch {
        return { status: 400, value: { error: { code: "invalid_json", message: "The body is not valid JSON." } } };
      }
      if (p === "/invoices" && v.lines?.some((l) => l.quantity === "0")) {
        const i = v.lines.findIndex((l) => l.quantity === "0");
        return { status: 422, value: { error: { code: "validation_failed", message: "The request is not valid.", details: [{ field: `lines[${i}].quantity`, code: "invalid", message: "Quantity must not be zero." }] } } };
      }
      return { status: 201, value: { id: 1 } };
    };
    await page.goto(`${ex.url}#/explorer/marginCostsCorrect`);
    await page.waitFor(`document.querySelector('${tid("add:costs")}')`);
    await page.click(tid("add:costs"));
    await page.waitFor(`document.querySelector('${tid("state:costs[0].status")}')`);
    assert.ok((await page.text(tid("state:costs[0].status"))).includes("server default estimated"), "a default is shown, not filled in");
    assert.equal(JSON.stringify(await rawBody()).includes("estimated"), false, "a default is not sent");

    await page.goto(`${ex.url}#/explorer/invoiceCreate`);
    await page.waitFor(`document.querySelector('${f("kind")}')`);
    assert.equal(await page.eval(`document.querySelector('${tid("btab-body")}').classList.contains("active")`), true, "the Body tab opens for an operation that needs a body");
    assert.deepEqual(await rawBody(), {}, "no business data is filled in");
    // Required fields are visible; documented-but-unavailable fields are set apart.
    for (const p of ["kind", "buyer.name", "buyer.party_type", "lines[0].description", "lines[0].quantity", "lines[0].unit_price"]) assert.ok(await page.eval(`Boolean(document.querySelector('${f(p)}'))`), p);
    assert.ok(await page.eval(`Boolean(document.querySelector('${tid("unav:")} ${f("reference")}'))`), "reference is under 'not available'");
    assert.equal(await page.text(tid("state:currency")), "omitted", "the currency has no fixed default since r24");

    await pick("kind", "invoice");
    await page.fill(f("buyer.name"), "Example Buyer d.o.o.");
    await pick("buyer.party_type", "business");
    await page.click(tid("add:buyer.address"));
    await page.fill(f("buyer.address.street"), "Example Street 1");
    await page.fill(f("buyer.address.city"), "Zagreb");
    await page.fill(f("buyer.address.postal_code"), "10000");
    await page.fill(f("buyer.address.country"), "HR");
    await page.fill(f("lines[0].description"), "Consulting");
    await page.fill(f("lines[0].quantity"), "2");
    await page.fill(f("lines[0].unit_price"), "50.00");
    await page.click(tid("add:lines"));
    await page.fill(f("lines[1].description"), "Travel");
    await page.fill(f("lines[1].quantity"), "1.5");
    await page.fill(f("lines[1].unit_price"), "20.00");
    await pick("lines[1].vat_category", "S");
    await page.fill(f("lines[0].vat_rate"), "");

    const body = (await rawBody()) as { lines: Array<Record<string, unknown>>; buyer: Record<string, unknown> };
    assert.equal(body.lines.length, 2);
    assert.deepEqual(body.lines[1], { description: "Travel", quantity: "1.5", unit_price: "20.00", vat_category: "S" });
    assert.equal(body.lines[0]?.vat_rate, "", "an emptied text field is an empty string, not omitted");
    assert.equal((body.buyer.address as Record<string, unknown>).country, "HR");
    assert.equal("currency" in body, false, "untouched optional fields are not sent");
    await page.click(tid("omit:lines[0].vat_rate"));

    // Raw JSON and the form share one body: an edit in Raw JSON is in the form, an unknown key is kept.
    await page.click(tid("body-mode-raw"));
    const text = await page.eval<string>(`document.querySelector('${tid("body")}').value`);
    await page.fill(tid("body"), text.replace(/^\{/, '{\n  "currency": "USD",\n  "x_extra": 1,'));
    await page.click(tid("body-mode-form"));
    await page.waitFor(`document.querySelector('${f("currency")}')`);
    assert.equal(await page.eval(`document.querySelector('${f("currency")}').value`), "USD");
    assert.ok((await page.text(tid("unknown:"))).includes("x_extra"));
    await page.fill(f("currency"), "EUR");
    const kept = (await rawBody()) as Record<string, unknown>;
    assert.equal(kept.x_extra, 1, "a key the form does not show survives a form edit");
    assert.equal(kept.currency, "EUR");
    await page.click(tid("body-mode-raw"));
    await page.fill(tid("body"), JSON.stringify({ ...kept, x_extra: undefined }, null, 2));
    // Duplicate keys cannot be shown in the form without loss: the text is kept and the form says so.
    await page.fill(tid("body"), '{"kind":"invoice","kind":"advance"}');
    await page.click(tid("body-mode-form"));
    await page.waitFor(`document.querySelector('${tid("form-lossy")}')`);
    await page.click(tid("body-mode-raw"));
    assert.equal(await page.eval(`document.querySelector('${tid("body")}').value`), '{"kind":"invoice","kind":"advance"}');
    await page.fill(tid("body"), JSON.stringify({ ...kept, x_extra: undefined }, null, 2));
    await page.click(tid("body-mode-form"));

    // The prepared request shows the exact body; the mock server receives it.
    await page.waitFor(`document.querySelector('.val-ok')`);
    const before = mock.requests.length;
    const r = await sendAndWait();
    assert.equal(r.outcome, "success");
    assert.equal(mock.requests.length, before + 1);
    const sent = lastBody();
    assert.deepEqual(sent, JSON.parse(JSON.stringify({ ...kept, x_extra: undefined })));
    assert.equal((sent.lines as unknown[]).length, 2);
    assert.equal(typeof (sent.lines as Array<Record<string, unknown>>)[0]?.quantity, "string", "decimal strings stay strings");
  });

  it("blocks an invalid normal send with field errors, shows server field errors, and sends invalid bodies in negative mode", async () => {
    // Missing required field: refused locally, the error is next to the control.
    await page.click(tid("btab-body"));
    await pick("kind", "— omitted —");
    const before = mock.requests.length;
    const refused = await sendAndWait();
    assert.notEqual(refused.outcome, "success");
    assert.equal(mock.requests.length, before, "nothing is sent");
    await page.waitFor(`document.querySelector('${tid("err:kind")}') && !document.querySelector('${tid("err:kind")}').hidden`);
    assert.ok(await page.eval(`Boolean(document.querySelector('${tid("body-issue-count")}'))`), "the Body tab shows the findings");
    await pick("kind", "invoice");
    await page.waitFor(`document.querySelector('${tid("err:kind")}').hidden`);

    // The server's validation_failed details appear next to the field and go away when it is corrected.
    await page.fill(f("lines[1].quantity"), "0");
    await page.waitFor(`document.querySelector('.val-ok')`);
    const r = await sendAndWait();
    assert.match(r.status, /^422/);
    await page.waitFor(`document.querySelector('${tid("err:lines[1].quantity")}') && !document.querySelector('${tid("err:lines[1].quantity")}').hidden`);
    assert.ok((await page.text(tid("err:lines[1].quantity"))).includes("Quantity must not be zero."));
    assert.ok((await page.text(".inspector")).includes("validation_failed"), "the full error stays in the Response Inspector");
    await page.fill(f("lines[1].quantity"), "3");
    assert.equal(await visible(tid("err:lines[1].quantity")), false, "a corrected field's server error is cleared");

    // Negative mode: a missing required field, a wrong type and invalid JSON are sent.
    await page.click(tid("negative-toggle"));
    await page.waitFor(`document.querySelector('${tid("negative-auth")}')`);
    await page.click(tid("btab-body"));
    await pick("kind", "— omitted —");
    await page.fill(f("lines[0].quantity"), "");
    await page.click(tid("body-mode-raw"));
    const t = await page.eval<string>(`document.querySelector('${tid("body")}').value`);
    await page.fill(tid("body"), t.replace(/^\{/, '{\n  "buyer_extra": true,').replace('"Consulting"', "42"));
    let n = mock.requests.length;
    await sendAndWait();
    assert.equal(mock.requests.length, n + 1);
    const wrong = lastBody();
    assert.equal("kind" in wrong, false);
    assert.equal((wrong.lines as Array<Record<string, unknown>>)[0]?.description, 42);
    await page.fill(tid("body"), '{"kind": ');
    n = mock.requests.length;
    await sendAndWait();
    assert.equal(mock.requests.length, n + 1);
    assert.equal(mock.requests.at(-1)?.body, '{"kind": ');
    await page.click(tid("body-mode-form"));
    await page.waitFor(`document.querySelector('${tid("form-unparsable")}')`);
    await page.click(tid("goto-raw"));
    await page.fill(tid("body"), "{}");
    await page.click(tid("negative-toggle"));
  });

  it("builds POST /contacts and POST /items with the same renderer, and generates a sample on request only", async () => {
    await page.goto(`${ex.url}#/explorer/contactCreate`);
    await page.waitFor(`document.querySelector('${tid("body-form")}')`);
    await page.fill(f("name"), "Example Contact d.o.o.");
    await pick("party_type", "business");
    await page.fill(f("address.street"), "Example Street 2");
    await page.fill(f("address.city"), "Split");
    await page.fill(f("address.postal_code"), "21000");
    await page.fill(f("address.country"), "HR");
    await page.waitFor(`document.querySelector('.val-ok')`);
    let r = await sendAndWait();
    assert.equal(r.outcome, "success");
    assert.deepEqual(lastBody(), { name: "Example Contact d.o.o.", party_type: "business", address: { street: "Example Street 2", city: "Split", postal_code: "21000", country: "HR" } });

    await page.goto(`${ex.url}#/explorer/itemCreate`);
    await page.waitFor(`document.querySelector('${tid("body-form")}')`);
    await page.fill(tid("dkey:names"), "hr");
    await page.click(tid("add:names"));
    await page.fill(f("names.hr"), "Example service");
    await page.fill(f("rate"), "10.00");
    await pick("tracks_stock", "false");
    await page.waitFor(`document.querySelector('.val-ok')`);
    r = await sendAndWait();
    assert.equal(r.outcome, "success");
    assert.deepEqual(lastBody(), { names: { hr: "Example service" }, rate: "10.00", tracks_stock: false });

    const before = mock.requests.length;
    await page.click(tid("body-sample"));
    await page.click(tid("sample-confirm"));
    // Only `names` is required by the schema since r22; `rate` depends on the price basis, which only the text says.
    await page.click(tid("body-mode-raw"));
    await page.waitFor(`document.querySelector('${tid("body")}')`);
    assert.deepEqual(JSON.parse(await page.eval<string>(`document.querySelector('${tid("body")}').value`)), { names: { key: "Example" } });
    assert.equal(mock.requests.length, before, "generating a sample sends nothing");
    mock.overrides = {};
  });

  it("renders a usable mobile layout", async () => {
    await page.viewport(390, 844, true);
    await page.goto(`${ex.url}#/explorer/me`);
    await page.waitFor(`document.querySelector('.mobile-tabs') && getComputedStyle(document.querySelector('.mobile-tabs')).display !== 'none'`);
    assert.equal(await page.eval(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true, "no horizontal overflow");
    await shot("explorer-mobile");
    await page.goto(`${ex.url}#/overview`);
    await page.waitFor(`document.querySelector('${tid("overview-hero")}')`);
    assert.equal(await page.eval(`document.documentElement.scrollWidth <= window.innerWidth + 1`), true, "overview: no horizontal overflow");
    await shot("overview-mobile");
    await page.viewport(1440, 900);
  });

  it("produced no console errors", () => {
    assert.deepEqual(page.errors, []);
  });
});
