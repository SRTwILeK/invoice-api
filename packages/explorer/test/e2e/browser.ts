// A minimal Chrome DevTools Protocol driver for the end-to-end smoke test: launches a headless Chrome, Chromium
// or Edge, opens one page, evaluates scripts in it, collects console errors and takes screenshots. Node's built-in
// WebSocket only; no test framework dependency, no browser download.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const BROWSER_REQUIRED = "no Chrome, Chromium or Edge was found. Install one, or set EXPLORER_E2E_BROWSER to the full path of the browser's executable.";

/** The browser to drive: EXPLORER_E2E_BROWSER, or the usual install locations. */
export function findBrowser(): string | undefined {
  const fromEnv = process.env.EXPLORER_E2E_BROWSER ?? process.env.CHROME_PATH;
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : undefined;
  const candidates: string[] = [];
  if (process.platform === "darwin") {
    for (const base of ["/Applications", path.join(os.homedir(), "Applications")]) {
      candidates.push(path.join(base, "Google Chrome.app", "Contents", "MacOS", "Google Chrome"), path.join(base, "Chromium.app", "Contents", "MacOS", "Chromium"), path.join(base, "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"));
    }
  } else if (process.platform === "win32") {
    for (const base of [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]) {
      if (!base) continue;
      candidates.push(path.join(base, "Google", "Chrome", "Application", "chrome.exe"), path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"));
    }
  } else {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) candidates.push(path.join(dir, name));
    }
  }
  return candidates.find((c) => existsSync(c));
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

export class Browser {
  readonly #proc: ChildProcess;
  readonly #ws: WebSocket;
  readonly #profile: string;
  readonly #pending = new Map<number, Pending>();
  readonly #listeners = new Set<(method: string, params: Record<string, unknown>, sessionId?: string) => void>();
  #id = 0;

  private constructor(proc: ChildProcess, ws: WebSocket, profile: string) {
    this.#proc = proc;
    this.#ws = ws;
    this.#profile = profile;
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
      if (msg.id !== undefined) {
        const p = this.#pending.get(msg.id);
        this.#pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message));
        else p?.resolve(msg.result);
      } else if (msg.method) {
        for (const l of this.#listeners) l(msg.method, msg.params ?? {}, msg.sessionId);
      }
    });
  }

  /** Starts the browser. A start that fails (a busy CI runner) is tried once more; no process is left behind. */
  static async launch(executable: string, startTimeoutMs = 30_000): Promise<Browser> {
    try {
      return await Browser.#start(executable, startTimeoutMs);
    } catch (e) {
      console.error(`Starting the browser again: ${(e as Error).message}`);
      return Browser.#start(executable, startTimeoutMs);
    }
  }

  static async #start(executable: string, startTimeoutMs: number): Promise<Browser> {
    const profile = mkdtempSync(path.join(os.tmpdir(), "explorer-e2e-"));
    const proc = spawn(executable, [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--metrics-recording-only",
      "--no-sandbox",
      "--window-size=1440,900",
      "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe"] });
    try {
      const wsUrl = await new Promise<string>((resolve, reject) => {
        let buf = "";
        const timer = setTimeout(() => reject(new Error(`The browser did not start: ${buf.slice(-400)}`)), startTimeoutMs);
        proc.stderr?.on("data", (d: Buffer) => {
          buf += d.toString();
          const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
          if (m?.[1]) {
            clearTimeout(timer);
            resolve(m[1]);
          }
        });
        proc.on("error", (e) => {
          clearTimeout(timer);
          reject(new Error(`The browser did not start: ${e.message}`));
        });
        proc.on("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`The browser exited (${code}): ${buf.slice(-400)}`));
        });
      });
      const ws = new WebSocket(wsUrl);
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener("open", () => resolve(), { once: true });
        ws.addEventListener("error", () => reject(new Error("Cannot connect to the browser.")), { once: true });
      });
      return new Browser(proc, ws, profile);
    } catch (e) {
      // A browser left running would keep the test process alive through its stderr pipe.
      proc.kill("SIGKILL");
      proc.stderr?.destroy();
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // the folder is in the temp directory
      }
      throw e;
    }
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    const id = ++this.#id;
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.#ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(listener: (method: string, params: Record<string, unknown>, sessionId?: string) => void): void {
    this.#listeners.add(listener);
  }

  async newPage(): Promise<Page> {
    const { targetId } = await this.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this, sessionId);
    await page.init();
    return page;
  }

  async close(): Promise<void> {
    try {
      await Promise.race([this.send("Browser.close"), new Promise((r) => setTimeout(r, 3000))]);
    } catch {
      // already closing
    }
    this.#ws.close();
    if (this.#proc.exitCode === null) this.#proc.kill();
    await new Promise((r) => setTimeout(r, 300));
    try {
      rmSync(this.#profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // the OS may still hold a lock on Windows; the folder is in the temp directory
    }
  }
}

export class Page {
  readonly #b: Browser;
  readonly #session: string;
  readonly errors: string[] = [];

  constructor(browser: Browser, session: string) {
    this.#b = browser;
    this.#session = session;
    browser.on((method, params, sessionId) => {
      if (sessionId !== this.#session) return;
      if (method === "Runtime.exceptionThrown") {
        const d = params.exceptionDetails as { text?: string; exception?: { description?: string } };
        this.errors.push(`exception: ${d.exception?.description ?? d.text ?? "?"}`);
      } else if (method === "Runtime.consoleAPICalled" && (params.type === "error" || params.type === "assert")) {
        this.errors.push(`console.${String(params.type)}: ${JSON.stringify((params.args as Array<{ value?: unknown; description?: string }>).map((a) => a.value ?? a.description))}`);
      } else if (method === "Log.entryAdded") {
        const e = params.entry as { level: string; text: string; url?: string };
        if (e.level === "error") this.errors.push(`log: ${e.text} ${e.url ?? ""}`);
      }
    });
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.#b.send<T>(method, params, this.#session);
  }

  async init(): Promise<void> {
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Log.enable");
    await this.viewport(1440, 900);
  }

  async viewport(width: number, height: number, mobile = false): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  }

  async emulateColorScheme(scheme: "light" | "dark"): Promise<void> {
    await this.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  }

  async goto(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await this.waitFor("document.readyState === 'complete' && document.documentElement.classList.contains('ready')", 15_000);
  }

  /** Evaluates an expression (awaiting promises) and returns its JSON value. */
  async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.send<{ result: { value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`In page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n  for: ${expression.slice(0, 200)}`);
    return r.result.value as T;
  }

  async waitFor(expression: string, timeoutMs = 10_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    let last: unknown;
    while (Date.now() < end) {
      try {
        last = await this.eval(`Boolean(${expression})`);
        if (last === true) return;
      } catch (e) {
        last = (e as Error).message;
      }
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error(`Timed out waiting for: ${expression} (last: ${String(last)})`);
  }

  q(selector: string): string {
    return `document.querySelector(${JSON.stringify(selector)})`;
  }

  async click(selector: string): Promise<void> {
    await this.waitFor(`${this.q(selector)} && !${this.q(selector)}.disabled`);
    await this.eval(`${this.q(selector)}.click()`);
  }

  /** Sets an input's value as typing would, firing input and change. */
  async fill(selector: string, value: string): Promise<void> {
    await this.waitFor(this.q(selector));
    await this.eval(`(() => {
      const el = ${this.q(selector)};
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
  }

  async text(selector: string): Promise<string> {
    await this.waitFor(this.q(selector));
    return this.eval<string>(`${this.q(selector)}.textContent`);
  }

  async screenshot(file: string, fullPage = false): Promise<void> {
    const params: Record<string, unknown> = { format: "png", captureBeyondViewport: fullPage };
    const r = await this.send<{ data: string }>("Page.captureScreenshot", params);
    writeFileSync(file, Buffer.from(r.data, "base64"));
  }
}
