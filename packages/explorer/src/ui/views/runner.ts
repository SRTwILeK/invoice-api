// The Test Runner page: choose suites for the active connection, run them with the shared Test Runner engine (the
// same as the CLI), watch progress, inspect results by suite and export the JSON report. Nothing runs until the
// developer presses Run; a result can be reopened in the Request Builder, which never sends it by itself.
// The business workflow suites create data: they are offered on DEMO only, never selected by default, and run only
// with the explicit DEMO write opt-in (the local server, the engine and the Core refuse them otherwise).
// Results live in the local server's memory for this session only.

import type { SuiteId, SuiteInfo, TestRunResult, TestRunSpec, TestRunSummary, TestRunView } from "../../server/types.ts";
import { api, ExplorerApiError } from "../lib/api.ts";
import { downloadBlob, h, replace } from "../lib/dom.ts";
import { formatBytes, formatDuration, formatTime } from "../lib/format.ts";
import { icon } from "../lib/icons.ts";
import { go } from "../lib/navigate.ts";
import { CATEGORY_LABEL, OUTCOME_INFO, STATUS_INFO, VERIFICATION_LABEL, countOf, formatElapsed, groupResults, progressPercent, type ResultFilter } from "../lib/runner-model.ts";
import { store } from "../lib/store.ts";
import { button, dialog, emptyState, envBadge, kv, methodBadge, pill, toast } from "../lib/ui.ts";
import { findOperation } from "./explorer.ts";

const POLL_MS = 400;

// Page state that survives navigating away and back (memory only, like the rest of the UI).
const state: {
  spec: TestRunSpec;
  selected: Set<SuiteId> | undefined;
  filter: ResultFilter;
  runId: string | undefined;
  open: Set<string>;
  prodOptIn: { connectionId: string; value: boolean } | undefined;
  /** The DEMO write opt-in, for one connection and never remembered beyond the page. */
  demoOptIn: { connectionId: string; value: boolean } | undefined;
} = { spec: "release", selected: undefined, filter: "all", runId: undefined, open: new Set(), prodOptIn: undefined, demoOptIn: undefined };

export function mountRunner(host: HTMLElement): () => void {
  const config = h("section", { class: "panel runner-config", "aria-label": "Test configuration" });
  const execution = h("section", { class: "panel runner-exec", "aria-label": "Execution", "data-testid": "runner-execution" });
  const results = h("section", { class: "panel runner-results", "aria-label": "Results" });
  let suites: SuiteInfo[] = [];
  let run: TestRunView | undefined;
  let runs: TestRunSummary[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let renderedResults = "";
  let alive = true;

  const active = () => store.active;

  async function loadSuites(): Promise<void> {
    const env = active()?.environment ?? "demo";
    if (state.spec === "candidate" && !store.app?.candidate) state.spec = "release";
    suites = (await api.get<{ suites: SuiteInfo[] }>(`/test-suites/${state.spec}?environment=${env}`)).suites;
    // Default: every read-only suite. Business suites are selected only on purpose.
    state.selected ??= new Set(suites.filter((s) => !s.writes).map((s) => s.id));
    if (env === "prod") state.selected = new Set([...state.selected].filter((id) => !suites.find((s) => s.id === id)?.writes));
    renderConfig();
  }

  // --- configuration -------------------------------------------------------------------------------------------

  function renderConfig(): void {
    const conn = active();
    if (!conn) {
      replace(config, emptyState("server", "No connection", "Add a connection with its server URL and API key to run tests.", h("a", { class: "btn btn-primary", href: "#/settings" }, "Add a connection")));
      return;
    }
    const contract = state.spec === "candidate" ? store.app?.candidate : store.app?.contracts[state.spec];
    const selected = state.selected ?? new Set<SuiteId>();
    const prod = conn.environment === "prod";
    const optIn = state.prodOptIn?.connectionId === conn.id ? state.prodOptIn.value : false;
    const demoOptIn = state.demoOptIn?.connectionId === conn.id ? state.demoOptIn.value : false;
    const writesSelected = suites.some((s) => s.writes && selected.has(s.id));
    const running = run?.status === "running";
    const specSelect = h(
      "select",
      { class: "spec-select", "data-testid": "runner-spec", "aria-label": "Specification", disabled: running, onchange: (e: Event) => { state.spec = (e.target as HTMLSelectElement).value as TestRunSpec; void loadSuites(); } },
      h("option", { value: "release", selected: state.spec === "release" }, "Release contract"),
      h("option", { value: "preview", selected: state.spec === "preview" }, "Preview (implemented operations only)"),
      store.app?.candidate ? h("option", { value: "candidate", selected: state.spec === "candidate" }, "Candidate (local file, not published)") : null,
    );
    const total = suites.filter((s) => selected.has(s.id)).reduce((n, s) => n + s.tests.length, 0);
    const canRun = !running && selected.size > 0 && (!prod || optIn) && (!writesSelected || (!prod && demoOptIn));
    const select = (pick: (s: SuiteInfo) => boolean) => () => {
      state.selected = new Set(suites.filter(pick).map((s) => s.id));
      renderConfig();
    };
    const firstWrite = suites.find((s) => s.writes)?.id;
    replace(
      config,
      h("div", { class: "rc-block" },
        h("div", { class: "rc-conn" }, h("strong", null, conn.name), envBadge(conn.environment)),
        kv([
          ["Server", h("code", { class: "wrap" }, conn.baseUrl)],
          ["API key", conn.key.present ? h("span", { class: "tone-success" }, conn.key.hint ?? (conn.key.storage === "device" ? "saved on this device" : "set")) : h("span", { class: "tone-warn", "data-testid": "runner-no-key" }, "not set: only tests that need no key can pass")],
          ["Contract", h("span", { class: "rc-contract" }, specSelect, h("span", { class: "muted" }, ` revision ${contract?.revision ?? "–"}`))],
        ]),
      ),
      h("div", { class: "rc-block" },
        h("div", { class: "rc-suites-head" }, h("h3", null, "Test suites"), h("div", { class: "rc-select" },
          button("Read-only", { small: true, kind: "ghost", testid: "runner-select-all", title: "Every read-only suite", disabled: running, onClick: select((s) => !s.writes) }),
          firstWrite ? button("Business", { small: true, kind: "ghost", testid: "runner-select-business", title: "The business workflow suites (DEMO writes) and contract validation", disabled: running || prod, onClick: select((s) => s.writes || s.id === "contract") }) : null,
          firstWrite ? button("All", { small: true, kind: "ghost", testid: "runner-select-everything", title: "Every read-only and business suite (DEMO writes)", disabled: running || prod, onClick: select(() => true) }) : null,
          button("None", { small: true, kind: "ghost", testid: "runner-select-none", disabled: running, onClick: () => { state.selected = new Set(); renderConfig(); } }),
        )),
        h("div", { class: "rc-suites" }, suites.flatMap((s) => [
          s.id === firstWrite ? h("div", { class: "rc-group muted small", "data-testid": "runner-business-group" }, icon("alert", 12), "Business workflows: create contacts, items, issued DEMO documents and payments that stay on DEMO. DEMO only, never selected by default.") : null,
          h("label", { class: `rc-suite${selected.has(s.id) ? " on" : ""}${s.writes && prod ? " off" : ""}`, title: s.writes && prod ? "Business workflow tests never run against PROD." : undefined },
            h("input", { type: "checkbox", checked: selected.has(s.id), disabled: running || (s.writes && prod), "data-testid": `runner-suite-${s.id}`, onchange: (e: Event) => {
              const next = new Set(state.selected);
              if ((e.target as HTMLInputElement).checked) next.add(s.id);
              else next.delete(s.id);
              state.selected = next;
              renderConfig();
            } }),
            h("span", { class: "rc-suite-text" },
              h("span", { class: "rc-suite-title" }, s.title, h("span", { class: "muted rc-count" }, `${s.tests.length} test${s.tests.length === 1 ? "" : "s"}`), s.writes ? h("span", { class: "pill tone-warn rc-tag", title: "Creates and changes data on DEMO; never runs against PROD" }, icon("alert", 11), "writes, DEMO only") : s.negative ? h("span", { class: "pill tone-info rc-tag", title: "Sends deliberately invalid credentials: DEMO only" }, icon("flask", 11), "negative, DEMO only") : null),
              h("span", { class: "rc-suite-desc muted", title: s.description }, s.description),
            ),
          ),
        ])),
      ),
      prod
        ? h("div", { class: "rc-block rc-prod" },
            h("div", { class: "callout tone-danger" }, icon("alert", 16), h("span", null, h("strong", null, "PROD connection. "), "Automated tests send only known, implemented read operations, and only with this opt-in. Modifying requests and negative tests are never sent to PROD.")),
            h("label", { class: "check" }, h("input", { type: "checkbox", checked: optIn, disabled: running, "data-testid": "runner-prod-optin", onchange: (e: Event) => { state.prodOptIn = { connectionId: conn.id, value: (e.target as HTMLInputElement).checked }; renderConfig(); } }), "Allow automated read-only requests to PROD for this run"),
          )
        : null,
      writesSelected && !prod
        ? h("div", { class: "rc-block rc-prod", "data-testid": "runner-demo-writes" },
            h("div", { class: "callout tone-warn" }, icon("alert", 16), h("span", null, h("strong", null, "Business workflows write to DEMO. "), "They create contacts, items, invoices, issued DEMO documents (numbered in DEMO's own sequence), payments, stornos and credit and debit notes, with synthetic data tagged with the run. Nothing is reset or deleted afterwards; the report lists what was created. Writes are never repeated automatically.")),
            h("label", { class: "check" }, h("input", { type: "checkbox", checked: demoOptIn, disabled: running, "data-testid": "runner-demo-optin", onchange: (e: Event) => { state.demoOptIn = { connectionId: conn.id, value: (e.target as HTMLInputElement).checked }; renderConfig(); } }), "Allow this run to create and change data on DEMO"),
          )
        : null,
      h("div", { class: "rc-run" },
        button(running ? "Running…" : "Run selected tests", { kind: "primary", icon: "play", testid: "runner-run", disabled: !canRun, onClick: () => void start() }),
        h("span", { class: "muted small" }, selected.size === 0 ? "Select at least one suite." : prod && !optIn ? "Confirm the PROD opt-in to run." : writesSelected && !demoOptIn ? "Confirm the DEMO write opt-in to run the business workflows." : `${total} tests in ${selected.size} suite${selected.size === 1 ? "" : "s"}; one request at a time, ${writesSelected ? "writes on DEMO only" : "nothing is written"}.`),
      ),
    );
  }

  async function start(): Promise<void> {
    const conn = active();
    if (!conn || !state.selected) return;
    try {
      const view = await api.post<TestRunView>("/test-runs", {
        connectionId: conn.id,
        spec: state.spec,
        suites: [...state.selected],
        allowProdReads: conn.environment === "prod" && state.prodOptIn?.connectionId === conn.id && state.prodOptIn.value,
        allowDemoWrites: conn.environment === "demo" && state.demoOptIn?.connectionId === conn.id && state.demoOptIn.value && suites.some((s) => s.writes && state.selected?.has(s.id)),
      });
      state.runId = view.id;
      state.open = new Set();
      state.filter = "all";
      show(view);
      poll();
    } catch (e) {
      toast(e instanceof ExplorerApiError ? e.message : "The test run could not start.", "danger");
    }
  }

  function poll(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!alive || !state.runId) return;
      try {
        const view = await api.get<TestRunView>(`/test-runs/${encodeURIComponent(state.runId)}`);
        show(view);
        if (view.status === "running") poll();
        else {
          runs = (await api.get<{ runs: TestRunSummary[] }>("/test-runs")).runs;
          renderExecution();
          const o = view.outcome ? OUTCOME_INFO[view.outcome] : undefined;
          toast(`Test run ${o ? o.label.toLowerCase() : view.status}: ${view.counts.passed} passed, ${view.counts.failed} failed, ${view.counts.skipped} skipped.`, view.counts.failed > 0 ? "danger" : "info");
        }
      } catch (e) {
        toast(e instanceof ExplorerApiError ? e.message : "Lost the test run.", "danger");
      }
    }, POLL_MS);
  }

  function show(view: TestRunView): void {
    const wasRunning = run?.status === "running";
    run = view;
    renderExecution();
    renderResults();
    if (wasRunning !== (view.status === "running")) renderConfig();
  }

  // --- execution -----------------------------------------------------------------------------------------------

  function renderExecution(): void {
    if (!run) {
      replace(execution, h("div", { class: "rx-idle muted" }, icon("runner", 18), h("span", null, "No test run yet. Choose suites and press ", h("strong", null, "Run selected tests"), ". Tests never start by themselves.")), recentRuns());
      return;
    }
    const r = run;
    const pct = progressPercent(r);
    const outcome = r.outcome ? OUTCOME_INFO[r.outcome] : undefined;
    const statusText = r.status === "running" ? (r.waiting ?? (r.current ? `${r.current.suiteTitle} › ${r.current.title}` : "Starting…")) : r.status === "error" ? `The run stopped: ${r.error ?? "unknown error"}` : outcome?.text ?? "";
    replace(
      execution,
      h("div", { class: "rx-head" },
        h("div", { class: "rx-title" },
          r.status === "running" ? h("span", { class: "spinner", "aria-hidden": "true" }) : icon(outcome?.tone === "success" ? "check" : outcome?.tone === "danger" ? "x" : "alert", 18, `tone-${outcome?.tone ?? "warn"}`),
          h("strong", { "data-testid": "runner-status", "data-status": r.status, "data-outcome": r.outcome ?? "" }, r.status === "running" ? `Running test ${Math.min(r.counts.total + 1, r.total)} of ${r.total}` : outcome?.label ?? r.status),
          envBadge(r.environment),
          h("span", { class: "muted small" }, `${r.connectionName} · contract ${r.contractRevision ?? "–"} · ${formatTime(r.startedAt)} · ${formatElapsed(r.elapsedMs)}`),
        ),
        r.status === "running" ? button("Cancel", { kind: "danger", small: true, icon: "stop", testid: "runner-cancel", onClick: () => void cancel() }) : null,
      ),
      h("div", { class: "rx-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(r.total), "aria-valuenow": String(r.counts.total), "data-testid": "runner-progress" },
        (() => {
          // Set through the CSSOM: the Content-Security-Policy allows no inline style attributes.
          const fill = h("span", { class: "rx-fill" });
          fill.style.width = `${pct}%`;
          return fill;
        })(),
      ),
      h("div", { class: "rx-foot" },
        h("span", { class: "rx-now", "data-testid": "runner-current" }, statusText),
        h("span", { class: "rx-counts", "data-testid": "runner-counts", "data-passed": String(r.counts.passed), "data-failed": String(r.counts.failed), "data-skipped": String(r.counts.skipped) },
          pill(`${r.counts.passed} passed`, "success", "check"), pill(`${r.counts.failed} failed`, r.counts.failed ? "danger" : "neutral", "x"), pill(`${r.counts.skipped} skipped`, "neutral", "skip"),
          h("span", { class: "muted small" }, `${r.counts.total}/${r.total}`),
        ),
      ),
      createdList(r),
      recentRuns(),
    );
  }

  /** What a business run created on DEMO: ids, numbers and references only (no business data). */
  function createdList(r: TestRunView): HTMLElement | null {
    if (!r.tag) return null;
    const label = (c: TestRunView["created"][number]) => [c.type, c.kind && c.kind !== c.type ? c.kind : undefined, c.number ?? undefined, `#${c.id}`, c.status ? `(${c.status})` : undefined, c.externalRef ? `ref ${c.externalRef}` : undefined].filter(Boolean).join(" ");
    return h("details", { class: "rx-created", "data-testid": "runner-created" },
      h("summary", null, h("strong", null, `Created on DEMO: ${r.created.length}`), h("span", { class: "muted small" }, ` · run tag ${r.tag}`), r.status === "running" ? h("span", { class: "muted small" }, " · listed when the run ends") : null),
      r.created.length ? h("ul", null, r.created.map((c) => h("li", null, h("code", null, label(c))))) : h("p", { class: "muted small" }, r.status === "running" ? "" : "Nothing was created."),
    );
  }

  function recentRuns(): HTMLElement | null {
    const others = runs.filter((x) => x.status !== "running");
    if (others.length === 0) return null;
    return h("div", { class: "rx-recent" },
      h("span", { class: "muted small" }, "This session:"),
      h("select", { "aria-label": "Recent test runs", "data-testid": "runner-recent", onchange: async (e: Event) => {
        state.runId = (e.target as HTMLSelectElement).value;
        state.open = new Set();
        show(await api.get<TestRunView>(`/test-runs/${encodeURIComponent(state.runId)}`));
      } }, others.map((x) => h("option", { value: x.id, selected: x.id === state.runId }, `${formatTime(x.startedAt)} · ${x.connectionName} · ${x.environment.toUpperCase()} · ${x.counts.passed}/${x.counts.failed}/${x.counts.skipped}`))),
      button("Clear results", { small: true, kind: "ghost", icon: "trash", testid: "runner-clear", onClick: () => void clearAll() }),
    );
  }

  async function cancel(): Promise<void> {
    if (!state.runId) return;
    try {
      show(await api.post<TestRunView>(`/test-runs/${encodeURIComponent(state.runId)}/cancel`));
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  }

  async function clearAll(): Promise<void> {
    const ok = await dialog({ title: "Clear the test results?", icon: "trash", body: [h("p", null, "Every ended test run of this session is discarded. Download a report first if you need it.")], actions: [{ label: "Cancel", value: false }, { label: "Clear", value: true, kind: "danger", testid: "runner-confirm-clear" }] });
    if (!ok) return;
    runs = (await api.del<{ runs: TestRunSummary[] }>("/test-runs")).runs;
    state.runId = undefined;
    run = undefined;
    renderedResults = "";
    renderExecution();
    renderResults();
  }

  // --- results -------------------------------------------------------------------------------------------------

  function renderResults(force = false): void {
    if (!run) {
      renderedResults = "";
      replace(results, emptyState("runner", "No results", "Results appear here test by test while a run is in progress, grouped by suite. Results are kept in memory for this session; download the JSON report to keep one."));
      return;
    }
    // Re-render only when something changed (keeps open details and scroll position while polling).
    const key = `${run.id}|${run.status}|${run.results.length}|${state.filter}|${[...state.open].join(",")}`;
    if (!force && key === renderedResults) return;
    renderedResults = key;
    const r = run;
    const c = countOf(r.results);
    const filters: Array<[ResultFilter, string, number]> = [["all", "All", c.total], ["failed", "Failed", c.failed], ["passed", "Passed", c.passed], ["skipped", "Skipped", c.skipped]];
    const groups = groupResults(r, state.filter);
    replace(
      results,
      h("div", { class: "rr-toolbar" },
        h("div", { class: "segmented", role: "radiogroup", "aria-label": "Filter results" }, filters.map(([f, label, n]) =>
          h("button", { type: "button", role: "radio", "aria-checked": String(state.filter === f), class: state.filter === f ? "active" : "", "data-testid": `runner-filter-${f}`, onclick: () => { state.filter = f; renderResults(); } }, label, h("span", { class: "rr-n" }, String(n))),
        )),
        button("Export JSON report", { small: true, icon: "download", testid: "runner-export", disabled: r.status === "running", title: r.status === "running" ? "Available when the run has ended" : "Download the report (no credentials, no response bodies, no server text)", onClick: () => void exportReport(r) }),
      ),
      groups.map((g) =>
        g.shown.length === 0 && state.filter !== "all"
          ? null
          : h("details", { class: "rr-suite", open: true, "data-testid": `runner-group-${g.id}` },
              h("summary", null,
                icon("chevronRight", 14, "caret"),
                h("strong", null, g.title),
                h("span", { class: "rr-suite-counts" },
                  g.counts.failed ? pill(`${g.counts.failed} failed`, "danger") : null,
                  h("span", { class: "muted small" }, `${g.counts.passed} passed · ${g.counts.skipped} skipped · ${g.counts.total}/${g.total}`),
                ),
              ),
              g.shown.length === 0 ? h("p", { class: "muted small rr-none" }, r.status === "running" ? "Waiting…" : "No tests.") : g.shown.map((t) => resultRow(t)),
            ),
      ),
    );
  }

  function resultRow(t: TestRunResult): HTMLElement {
    const info = STATUS_INFO[t.status];
    const open = state.open.has(t.id);
    const toggle = () => {
      if (open) state.open.delete(t.id);
      else state.open.add(t.id);
      renderResults();
    };
    return h("div", { class: `rr-test${open ? " open" : ""} st-${t.status.toLowerCase()}`, "data-testid": "runner-result", "data-id": t.id, "data-status": t.status },
      h("button", { type: "button", class: "rr-row", "aria-expanded": String(open), onclick: toggle },
        h("span", { class: `rr-status tone-${info.tone}`, title: info.label }, icon(info.icon, 14), info.short),
        h("span", { class: "rr-main" },
          h("span", { class: "rr-title" }, t.title),
          t.status !== "PASS" && t.reason ? h("span", { class: "rr-reason muted" }, t.category ? `${CATEGORY_LABEL[t.category]}: ` : "", t.reason) : null,
        ),
        h("span", { class: "rr-id mono muted" }, t.id),
        h("span", { class: "rr-dur muted" }, t.durationMs ? formatDuration(t.durationMs) : ""),
      ),
      open ? resultDetail(t) : null,
    );
  }

  function resultDetail(t: TestRunResult): HTMLElement {
    const rows: Array<[string, Node | string | undefined]> = [
      ["Result", h("span", { class: `tone-${STATUS_INFO[t.status].tone}` }, `${STATUS_INFO[t.status].label}${t.category ? ` · ${CATEGORY_LABEL[t.category]}` : ""} · ${VERIFICATION_LABEL[t.verification]}`)],
      ["Expected", t.expected],
      ["Actual", t.actual],
    ];
    if (t.reason) rows.push([t.status === "PASS" ? "Note" : "Reason", t.reason]);
    const req = t.request;
    const res = t.response;
    if (req) {
      rows.push(["Request", h("span", { class: "rr-req" }, methodBadge(req.method), h("code", { class: "wrap" }, req.url))]);
      rows.push(["Operation", `${req.operationId ?? "–"} · auth ${req.auth === "api-key" ? "configured key" : `negative: ${req.auth}`} · request ${req.validation}${req.sent ? "" : " · not sent"}${req.reusedFrom ? ` · reused from ${req.reusedFrom}` : ""}`]);
    }
    if (res) {
      rows.push(["Response", `HTTP ${res.status}${res.errorCode ? ` ${res.errorCode}` : ""} · ${res.contentType ?? "no content type"} · ${formatBytes(res.size)} · ${formatDuration(res.durationMs)}`]);
      if (res.errorMessage) rows.push(["API error", res.errorMessage + (res.requiredScopes?.length ? ` (required scopes: ${res.requiredScopes.join(", ")})` : "")]);
      rows.push(["Request id", res.requestId ? h("code", null, res.requestId) : undefined]);
      rows.push(["Schema", `${res.validation.status}${res.validation.schema ? ` (${res.validation.schema})` : ""}${res.validation.reason ? `: ${res.validation.reason}` : ""}`]);
    }
    if (t.transportError) rows.push(["Transport", `${t.transportError.code}: ${t.transportError.message}`]);
    if (t.refusal) rows.push(["Refused", `${t.refusal.code}: ${t.refusal.message}`]);
    const issues = res?.validation.issues ?? [];
    return h("div", { class: "rr-detail", "data-testid": "runner-detail" },
      kv(rows),
      issues.length ? h("ul", { class: "issues" }, issues.map((i) => h("li", null, h("code", null, i.path), " ", i.message)), res && res.validation.moreIssues ? h("li", { class: "muted" }, `+${res.validation.moreIssues} more`) : null) : null,
      t.checks.length ? h("ul", { class: "rr-checks" }, t.checks.map((c) => h("li", null, icon(t.status === "PASS" ? "check" : "info", 12), c))) : null,
      t.builder
        ? h("div", { class: "rr-actions" },
            button("Open in Request Builder", { small: true, icon: "explorer", testid: "runner-open-builder", onClick: () => void openInBuilder(t) }),
            h("span", { class: "muted small" }, "Loads the request for manual investigation; nothing is sent until you press Send."),
          )
        : null,
    );
  }

  async function openInBuilder(t: TestRunResult): Promise<void> {
    const input = t.builder;
    if (!input) return;
    try {
      await store.spec(input.spec);
      store.builder = { ...input, operation: input.operationId ? findOperation(input.spec, input.operationId) : undefined };
      store.specType = input.spec;
      store.lastEntry = undefined;
      toast("Loaded into the Request Builder. Nothing was sent.");
      if (input.operationId) go("explorer", input.operationId);
      else go("explorer");
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  }

  async function exportReport(r: TestRunView): Promise<void> {
    try {
      const blob = await api.blob(`/test-runs/${encodeURIComponent(r.id)}/report`);
      downloadBlob(blob, `easyinvoice-test-report-${r.environment}-${r.startedAt.slice(0, 19).replace(/[:T]/g, "-")}.json`);
      toast("Report downloaded. It contains no credentials, response bodies or server messages; those stay on this page.", "success");
    } catch (e) {
      toast((e as Error).message, "danger");
    }
  }

  // --- mount -------------------------------------------------------------------------------------------------

  replace(
    host,
    h("div", { class: "page runner" },
      h("div", { class: "section-head" },
        h("div", null, h("h2", null, "Automated API tests"), h("p", { class: "muted" }, icon("shield", 12), " One request at a time, through the same engine as ", h("code", null, "npm run api:test"), ". DEMO by default and read-only by default; the business workflows write to DEMO only, with your explicit opt-in. Results stay in this session.")),
      ),
      h("div", { class: "runner-layout" }, config, h("div", { class: "runner-side" }, execution, results)),
    ),
  );
  renderConfig();
  renderExecution();
  renderResults();
  const off = store.on(() => {
    if (alive) void loadSuites();
  });
  void (async () => {
    try {
      await loadSuites();
      runs = (await api.get<{ runs: TestRunSummary[] }>("/test-runs")).runs;
      const id = state.runId ?? runs[0]?.id;
      if (id) {
        state.runId = id;
        const view = await api.get<TestRunView>(`/test-runs/${encodeURIComponent(id)}`);
        show(view);
        if (view.status === "running") poll();
      } else renderExecution();
    } catch (e) {
      if (e instanceof ExplorerApiError && e.code === "unknown_test_run") {
        state.runId = undefined;
        renderExecution();
      } else toast((e as Error).message, "danger");
    }
  })();

  return () => {
    alive = false;
    off();
    if (timer) clearTimeout(timer);
  };
}
