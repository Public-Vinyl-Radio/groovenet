/**
 * The only way a Bandcamp request leaves the server (#1397). Same guarantees as
 * `OpenDataHttp`, kept as its own class so the open-data client still refuses
 * Bandcamp: every request asks `isEnabled` first (the library's
 * `bandcamp_lookup`), only https `bandcamp.com` and its subdomains are allowed
 * (a redirect elsewhere is an error), all of Bandcamp is paced as one host, and
 * the User-Agent names the project, never a person.
 *
 * Bandcamp has no public API and its terms restrict automated access, so the
 * pace is slow on purpose and the callers cache for a week.
 */
import { OPEN_DATA_USER_AGENT } from "@/server/services/openDataHttp";
import { outboundFetch } from "@/server/telemetry/outbound";

export class BandcampDisabledError extends Error {
  constructor() {
    super("Bandcamp lookup is off");
  }
}

/** Minimum gap between any two Bandcamp requests from this process. */
export const BANDCAMP_PACE_MS = 4_000;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const SEARCH_URL = "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic";

const isBandcampHost = (host: string) => host === "bandcamp.com" || host.endsWith(".bandcamp.com");

export type BandcampHttpDeps = {
  isEnabled: () => Promise<boolean>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** When the last request left, shared by every client in this process so they pace together. */
let lastRequestAt = -Infinity;

/** Forget pacing state; for tests. */
export function resetBandcampPacing(): void {
  lastRequestAt = -Infinity;
}

async function readText(response: Response, max: number): Promise<string> {
  if (Number(response.headers.get("content-length")) > max) throw new Error("Page is too large");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty response");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > max) throw new Error("Page is too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export class BandcampHttp {
  /** Requests sent by this client. */
  requests = 0;
  private fetch: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;

  constructor(private deps: BandcampHttpDeps) {
    this.fetch = deps.fetch ?? ((...args) => fetch(...args));
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = deps.now ?? Date.now;
  }

  private async send(
    raw: string,
    init: { method: string; accept: string; body?: string; op: string },
  ) {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !isBandcampHost(url.hostname)) {
      throw new Error(`Host not allowed: ${url.hostname}`);
    }
    for (let attempt = 0; ; attempt++) {
      if (!(await this.deps.isEnabled())) throw new BandcampDisabledError();
      const wait = lastRequestAt + BANDCAMP_PACE_MS - this.now();
      if (wait > 0) await this.sleep(wait);
      lastRequestAt = this.now();
      this.requests++;
      const response = await outboundFetch(
        { provider: "bandcamp", op: init.op },
        url,
        {
          method: init.method,
          headers: {
            "User-Agent": OPEN_DATA_USER_AGENT,
            Accept: init.accept,
            ...(init.body ? { "Content-Type": "application/json" } : {}),
          },
          body: init.body,
          redirect: "follow",
          signal: AbortSignal.timeout(15000),
        },
        this.fetch,
      );
      const final = response.url ? new URL(response.url) : url;
      if (final.protocol !== "https:" || !isBandcampHost(final.hostname)) {
        throw new Error(`Redirected to a host not allowed: ${final.hostname}`);
      }
      if ((response.status === 429 || response.status === 503) && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after"));
        await this.sleep(
          Math.min(60, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 10) * 1000,
        );
        continue;
      }
      return response;
    }
  }

  /** The search box's JSON for albums matching `query`. */
  async searchAlbums(query: string): Promise<unknown> {
    const response = await this.send(SEARCH_URL, {
      method: "POST",
      accept: "application/json",
      op: "search.albums",
      body: JSON.stringify({ search_text: query, search_filter: "a", full_page: true }),
    });
    if (!response.ok) throw bandcampError("search", response.status);
    return response.json();
  }

  /** An artist's or label's `/music` page HTML (#1430): the same guarded GET as an album page. */
  async musicPage(url: string): Promise<string> {
    const response = await this.send(url, { method: "GET", accept: "text/html", op: "page.music" });
    if (!response.ok) throw bandcampError("music page", response.status);
    return readText(response, MAX_PAGE_BYTES);
  }

  /** An album page's HTML. */
  async albumPage(url: string): Promise<string> {
    const response = await this.send(url, { method: "GET", accept: "text/html", op: "page.album" });
    if (!response.ok) throw bandcampError("album page", response.status);
    return readText(response, MAX_PAGE_BYTES);
  }
}

/** An HTTP failure; `status` lets a caller tell a rate limit from a missing page. */
function bandcampError(what: string, status: number): Error & { status: number } {
  return Object.assign(new Error(`Bandcamp ${what} HTTP ${status}`), { status });
}
