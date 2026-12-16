// Client-side state for this page: what the server said (connections, specifications, overviews) and the
// Request Builder's current form. It lives in memory only; reloading the page starts from the server's state.

import type { AppState, BuilderInput, ConnectionView, HistoryEntry, OperationView, OverviewView, SpecView, SpecificationType } from "../../server/types.ts";
import { api } from "./api.ts";

type Listener = () => void;

export interface BuilderState extends BuilderInput {
  /** The operation the form was built from (undefined for a free request). */
  readonly operation: OperationView | undefined;
}

class Store {
  app: AppState | undefined;
  specType: SpecificationType = "release";
  readonly specs: Partial<Record<SpecificationType, SpecView>> = {};
  readonly overviews = new Map<string, OverviewView>();
  builder: BuilderState | undefined;
  lastEntry: HistoryEntry | undefined;
  readonly #listeners = new Set<Listener>();

  on(fn: Listener): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  emit(): void {
    for (const fn of [...this.#listeners]) fn();
  }

  get active(): ConnectionView | undefined {
    return this.app?.connections.find((c) => c.id === this.app?.activeConnectionId);
  }

  get activeOverview(): OverviewView | undefined {
    const a = this.active;
    return a ? this.overviews.get(a.id) : undefined;
  }

  async refresh(): Promise<AppState> {
    this.app = await api.get<AppState>("/state");
    for (const c of this.app.connections) {
      // An overview stays valid only while the key it was taken with is present.
      if (!c.key.present) this.overviews.delete(c.id);
    }
    this.emit();
    return this.app;
  }

  async spec(type: SpecificationType = this.specType): Promise<SpecView> {
    let s = this.specs[type];
    if (!s) {
      s = await api.get<SpecView>(`/spec/${type}`);
      this.specs[type] = s;
    }
    return s;
  }

  async loadOverview(id: string): Promise<OverviewView | undefined> {
    const r = await api.get<{ overview: OverviewView | null }>(`/connections/${encodeURIComponent(id)}/overview`);
    if (r.overview) this.overviews.set(id, r.overview);
    else this.overviews.delete(id);
    return r.overview ?? undefined;
  }
}

export const store = new Store();
