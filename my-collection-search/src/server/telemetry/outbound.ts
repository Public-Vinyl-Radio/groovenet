import { sourceFromRequest } from "@/lib/analytics/server";
import aiPricesFile from "./aiPrices.json";

/**
 * Operational telemetry for calls Groovenet makes to outside services (#1517).
 *
 * Every call becomes one JSON line on stdout (`evt: "outbound"` or
 * `"ai_usage"`) for Alloy → Loki, and is offered to any registered sink so the
 * Postgres rollup (#1519) can count it without touching call sites. Labels
 * stay low-cardinality: `op` is a named operation, never a URL or an ID, and
 * only the host of a URL is ever recorded, so a token in a query string or
 * path cannot reach the logs. Telemetry never throws into the caller.
 */

/**
 * `not_found` is a status the caller declared it expects (`expectedStatuses`),
 * such as a 404 for a release that is gone. It is handled, so it is neither an
 * error in the logs nor an error in the usage rollup.
 */
export type Outcome = "ok" | "error" | "rate_limited" | "timeout" | "not_found";

/** Severity for the log line: an expected or healthy outcome is info, not error. */
export type OutboundLevel = "info" | "warn" | "error";

export interface OutboundEvent {
  evt: "outbound";
  provider: string;
  op: string;
  source: string;
  method: string;
  host: string;
  /** 0 when no response arrived (timeout, network failure). */
  status: number;
  status_class: string;
  outcome: Outcome;
  level: OutboundLevel;
  ms: number;
  /** Provider rate-limit headroom, when it reports one (Discogs). */
  ratelimit_remaining?: number;
  /** Provider quota units the call costs, when the provider meters in them (YouTube). */
  units?: number;
}

export interface AiUsageEvent {
  evt: "ai_usage";
  provider: string;
  model: string;
  op: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  ms: number;
  outcome: Outcome;
}

export type TelemetryEvent = OutboundEvent | AiUsageEvent;
export type TelemetrySink = (event: TelemetryEvent) => void;

/**
 * Next.js bundles `instrumentation.ts` and the route handlers separately, so a
 * module-level Set would be a different, empty Set in each (#1532). The
 * registry lives on `globalThis` so every bundle in the process shares one.
 */
const SINKS_KEY = Symbol.for("groovenet.telemetry.sinks");
type GlobalWithSinks = typeof globalThis & { [SINKS_KEY]?: Set<TelemetrySink> };

function sinkRegistry(): Set<TelemetrySink> {
  const g = globalThis as GlobalWithSinks;
  return (g[SINKS_KEY] ??= new Set<TelemetrySink>());
}

/** Add a sink (e.g. the Postgres counter buffer). Returns a function that removes it. */
export function addTelemetrySink(sink: TelemetrySink): () => void {
  const sinks = sinkRegistry();
  sinks.add(sink);
  return () => sinks.delete(sink);
}

function emit(event: TelemetryEvent): void {
  try {
    console.log(JSON.stringify(event));
  } catch {
    // A log line that cannot be written is not worth failing a request.
  }
  for (const sink of sinkRegistry()) {
    try {
      sink(event);
    } catch {
      // A broken sink must not reach the caller or starve the others.
    }
  }
}

export function statusClass(status: number): string {
  return status >= 100 && status < 600 ? `${Math.floor(status / 100)}xx` : "none";
}

export function outcomeFor(status: number, expectedStatuses: readonly number[] = []): Outcome {
  if (status === 429) return "rate_limited";
  if (expectedStatuses.includes(status) && !(status >= 200 && status < 400)) return "not_found";
  return status >= 200 && status < 400 ? "ok" : "error";
}

export function levelFor(outcome: Outcome): OutboundLevel {
  if (outcome === "error" || outcome === "timeout") return "error";
  return outcome === "rate_limited" ? "warn" : "info";
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

function hostOf(input: string | URL | Request): string {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new URL(raw).host;
  } catch {
    return "unknown";
  }
}

export interface OutboundMeta {
  provider: string;
  /** A named operation such as `release.get`; never a URL or an ID. */
  op: string;
  /** The inbound request being served, for `source`; omitted means the app acted on its own. */
  request?: Request;
  /** Provider quota units this call spends (YouTube search = 100). */
  units?: number;
  /**
   * Statuses the caller handles as a normal answer (a 404 for a release that
   * is gone). They record as `not_found` and log at info level. 429 is never
   * expected: it is always `rate_limited`.
   */
  expectedStatuses?: readonly number[];
}

function rateLimitRemaining(res: Response): number | undefined {
  const raw = res.headers?.get("x-discogs-ratelimit-remaining");
  if (raw === null || raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** `fetch` that records one telemetry event per call. Failures and responses pass through unchanged. */
export async function outboundFetch(
  meta: OutboundMeta,
  input: string | URL | Request,
  init?: RequestInit,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): Promise<Response> {
  const started = Date.now();
  let source = "pipeline";
  let method = "GET";
  let host = "unknown";
  try {
    method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    host = hostOf(input);
    source = sourceFromRequest(meta.request);
  } catch {
    // Labels fall back to their defaults.
  }
  const base = {
    evt: "outbound" as const,
    provider: meta.provider,
    op: meta.op,
    source,
    method,
    host,
    ...(meta.units === undefined ? {} : { units: meta.units }),
  };
  let res: Response;
  try {
    res = await fetchImpl(input, init);
  } catch (error) {
    emit({
      ...base,
      status: 0,
      status_class: "none",
      outcome: isTimeout(error) ? "timeout" : "error",
      level: "error",
      ms: Date.now() - started,
    });
    throw error;
  }
  try {
    const remaining = rateLimitRemaining(res);
    const outcome = outcomeFor(res.status, meta.expectedStatuses);
    emit({
      ...base,
      status: res.status,
      status_class: statusClass(res.status),
      outcome,
      level: levelFor(outcome),
      ms: Date.now() - started,
      ...(remaining === undefined ? {} : { ratelimit_remaining: remaining }),
    });
  } catch {
    // Telemetry never reaches the caller.
  }
  return res;
}

interface PriceRow {
  provider: string;
  model: string;
  from: string;
  inPerM: number;
  outPerM: number;
}

function loadPrices(): PriceRow[] {
  const override = process.env.AI_PRICES_JSON;
  if (override) {
    try {
      const parsed = JSON.parse(override) as { prices?: PriceRow[] } | PriceRow[];
      const rows = Array.isArray(parsed) ? parsed : parsed.prices;
      if (Array.isArray(rows)) return rows;
    } catch {
      console.warn("[telemetry] AI_PRICES_JSON is not valid JSON; using the bundled prices");
    }
  }
  return aiPricesFile.prices as PriceRow[];
}

/** USD for a call, from the newest price dated on or before `at`; 0 for Ollama and unpriced models. */
export function costUsd(
  provider: string,
  model: string,
  tokensIn: number,
  tokensOut: number,
  at: Date = new Date(),
): number {
  if (provider === "ollama") return 0;
  const day = at.toISOString().slice(0, 10);
  const row = loadPrices()
    .filter((p) => p.provider === provider && p.model === model && p.from <= day)
    .sort((a, b) => b.from.localeCompare(a.from))[0];
  if (!row) return 0;
  return (tokensIn * row.inPerM + tokensOut * row.outPerM) / 1_000_000;
}

export interface AiUsage {
  provider: string;
  model: string;
  op: string;
  tokensIn: number;
  tokensOut: number;
  ms: number;
  outcome: Outcome;
}

/** Record one model call. Never throws. */
export function recordAiUsage(usage: AiUsage): void {
  try {
    const tokensIn = Math.max(0, usage.tokensIn || 0);
    const tokensOut = Math.max(0, usage.tokensOut || 0);
    emit({
      evt: "ai_usage",
      provider: usage.provider,
      model: usage.model,
      op: usage.op,
      tokens_in: tokensIn,
      tokens_out: tokensOut,
      cost_usd: costUsd(usage.provider, usage.model, tokensIn, tokensOut),
      ms: usage.ms,
      outcome: usage.outcome,
    });
  } catch {
    // Telemetry never reaches the caller.
  }
}

/**
 * Run one model call and record its usage, whether it succeeds or throws.
 * `tokens` reads the counts out of the provider's response (OpenAI `usage`,
 * Ollama `prompt_eval_count`); a missing count records as 0. The call's own
 * result or error passes through unchanged.
 */
export async function trackAiCall<T>(
  meta: { provider: string; model: string; op: string },
  call: () => Promise<T>,
  tokens: (result: T) => { tokensIn?: number | null; tokensOut?: number | null },
): Promise<T> {
  const started = Date.now();
  let result: T;
  try {
    result = await call();
  } catch (error) {
    recordAiUsage({
      ...meta,
      tokensIn: 0,
      tokensOut: 0,
      ms: Date.now() - started,
      outcome: isTimeout(error) ? "timeout" : "error",
    });
    throw error;
  }
  let counts: { tokensIn?: number | null; tokensOut?: number | null } = {};
  try {
    counts = tokens(result);
  } catch {
    // An unreadable usage block records as zero tokens.
  }
  recordAiUsage({
    ...meta,
    tokensIn: counts.tokensIn ?? 0,
    tokensOut: counts.tokensOut ?? 0,
    ms: Date.now() - started,
    outcome: "ok",
  });
  return result;
}
