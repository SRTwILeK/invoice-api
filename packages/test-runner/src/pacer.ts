// Request pacing: the runner stays well inside the key's rate limit. At most `share` of the per-minute limit is
// used in any rolling minute; when the budget is spent the runner waits (cancellably) instead of provoking 429s.
// The limit comes from `GET /capabilities` (`limits.rate.key_per_minute`); until it is known the documented
// default of 60 per minute applies.

export const DEFAULT_RATE_PER_MINUTE = 60;
const WINDOW_MS = 60_000;

export type Sleep = (ms: number, signal: AbortSignal | undefined) => Promise<void>;

export const sleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export class RequestPacer {
  #perMinute: number;
  readonly #share: number;
  readonly #now: () => number;
  readonly #sleep: Sleep;
  readonly #sent: number[] = [];
  #pausedUntil = 0;

  constructor(options: { perMinute?: number; share?: number; now?: () => number; sleep?: Sleep } = {}) {
    this.#perMinute = options.perMinute ?? DEFAULT_RATE_PER_MINUTE;
    this.#share = options.share ?? 0.8;
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? sleep;
  }

  get budget(): number {
    return Math.max(1, Math.floor(this.#perMinute * this.#share));
  }

  setPerMinute(perMinute: number | undefined): void {
    if (perMinute !== undefined && Number.isInteger(perMinute) && perMinute > 0) this.#perMinute = perMinute;
  }

  /** After a 429: no request before this time. */
  pauseUntil(time: number): void {
    this.#pausedUntil = Math.max(this.#pausedUntil, time);
  }

  /** Waits until one more request fits the budget, then counts it. */
  async acquire(signal: AbortSignal | undefined, onWait?: (ms: number, reason: string) => void): Promise<void> {
    for (;;) {
      const now = this.#now();
      while (this.#sent.length > 0 && (this.#sent[0] as number) <= now - WINDOW_MS) this.#sent.shift();
      let wait = 0;
      let reason = "";
      if (this.#pausedUntil > now) {
        wait = this.#pausedUntil - now;
        reason = "the API asked to wait (Retry-After)";
      } else if (this.#sent.length >= this.budget) {
        wait = (this.#sent[0] as number) + WINDOW_MS - now;
        reason = `rate limit budget: ${this.budget} requests per minute`;
      }
      if (wait <= 0) {
        this.#sent.push(now);
        return;
      }
      onWait?.(wait, reason);
      await this.#sleep(wait, signal);
    }
  }
}
