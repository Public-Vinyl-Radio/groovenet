import pkg from "../../../package.json";
import { outboundFetch } from "@/server/telemetry/outbound";

/**
 * The only way artist context reaches an outside site (#1333). Every request
 * asks `isEnabled` first, so nothing leaves while the setting is off; only the
 * open-data hosts are allowed; each host is paced (MusicBrainz at its one
 * request a second); and the User-Agent names the project, never a person.
 */
export class OpenDataDisabledError extends Error {
  constructor() {
    super("Open data sources are off");
  }
}

export const OPEN_DATA_USER_AGENT = `Groovenet/${process.env.APP_VERSION || pkg.version} (+https://github.com/Public-Vinyl-Radio/groovenet)`;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Minimum gap between requests to one host. */
function hostInterval(host: string): number | null {
  if (host === "musicbrainz.org") return 1100;
  if (
    /^[a-z][a-z-]{1,11}\.wikipedia\.org$/.test(host) ||
    host === "www.wikidata.org" ||
    host === "commons.wikimedia.org" ||
    host === "upload.wikimedia.org"
  )
    return 250;
  return null;
}

export type OpenDataHttpDeps = {
  isEnabled: () => Promise<boolean>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/** The provider label for an open-data host, so Wikipedia, Wikidata and MusicBrainz count apart. */
export function openDataProvider(host: string): string {
  if (host === "musicbrainz.org") return "musicbrainz";
  if (host === "www.wikidata.org") return "wikidata";
  if (host === "commons.wikimedia.org" || host === "upload.wikimedia.org") return "wikimedia";
  return "wikipedia";
}

/** Reads a response body, failing once it passes `max` bytes. */
export async function readLimited(response: Response, max: number): Promise<Buffer> {
  if (Number(response.headers.get("content-length")) > max) throw new Error("Image exceeds 5MB");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty image response");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > max) throw new Error("Image exceeds 5MB");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}

export class OpenDataHttp {
  /** Requests sent by this client: reported on each backfill run. */
  requests = 0;
  private last = new Map<string, number>();
  private fetch: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;

  constructor(private deps: OpenDataHttpDeps) {
    this.fetch = deps.fetch ?? ((...args) => fetch(...args));
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = deps.now ?? Date.now;
  }

  private async send(
    raw: string,
    accept: string,
    redirect: RequestRedirect,
    op: string,
  ): Promise<Response> {
    const url = new URL(raw);
    const interval = hostInterval(url.hostname);
    if (url.protocol !== "https:" || interval === null) {
      throw new Error(`Host not allowed: ${url.hostname}`);
    }
    for (let attempt = 0; ; attempt++) {
      if (!(await this.deps.isEnabled())) throw new OpenDataDisabledError();
      const wait = (this.last.get(url.hostname) ?? -Infinity) + interval - this.now();
      if (wait > 0) await this.sleep(wait);
      this.last.set(url.hostname, this.now());
      this.requests++;
      const response = await outboundFetch(
        { provider: openDataProvider(url.hostname), op },
        url,
        {
          headers: { "User-Agent": OPEN_DATA_USER_AGENT, Accept: accept },
          redirect,
          signal: AbortSignal.timeout(15000),
        },
        this.fetch,
      );
      const final = response.url ? new URL(response.url) : url;
      if (final.protocol !== "https:" || hostInterval(final.hostname) === null) {
        throw new Error(`Redirected to a host not allowed: ${final.hostname}`);
      }
      if ((response.status === 429 || response.status === 503) && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after"));
        await this.sleep(
          Math.min(60, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 5) * 1000,
        );
        continue;
      }
      return response;
    }
  }

  /** JSON, or null for a 404. */
  async json<T>(url: string): Promise<T | null> {
    const response = await this.send(url, "application/json", "follow", "json.get");
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${new URL(url).hostname} HTTP ${response.status}`);
    return (await response.json()) as T;
  }

  /** An image from upload.wikimedia.org, at most 5MB, without following redirects. */
  async image(url: string): Promise<Buffer> {
    if (new URL(url).hostname !== "upload.wikimedia.org") {
      throw new Error("Images come only from upload.wikimedia.org");
    }
    const response = await this.send(url, "image/*", "error", "image.get");
    if (!response.ok) throw new Error(`Image HTTP ${response.status}`);
    return readLimited(response, MAX_IMAGE_BYTES);
  }
}
