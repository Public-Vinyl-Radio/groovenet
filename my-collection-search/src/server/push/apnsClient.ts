import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import http2 from "node:http2";

/**
 * APNs over HTTP/2 with token (ES256 JWT) auth, built on Node's own `http2`
 * and `crypto` (#1550). Sends the lock-screen `nowplaying` push type (#1550)
 * and `alert` banners (#1577).
 *
 * A device token is a credential: nothing here logs one, and every error text
 * that leaves this module goes through `redactTokens` first (an HTTP/2 error
 * can carry the request path, which holds the token).
 */

export type ApnsEnvironment = "sandbox" | "production";

export type ApnsConfig = {
  key: KeyObject;
  keyId: string;
  teamId: string;
  /** The app's bundle id: the topic of alert pushes; `nowplaying` adds `.push-type.nowplaying`. */
  topic: string;
  env: ApnsEnvironment;
};

export const APNS_ORIGINS: Record<ApnsEnvironment, string> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};

const NOWPLAYING_SUFFIX = ".push-type.nowplaying";
const APPLE_ID = /^[A-Z0-9]{10}$/;
const BUNDLE_ID = /^[A-Za-z0-9.-]+$/;

/**
 * The APNs settings, or null when push is off: any of the key, key id, team id
 * or topic unset. `APNS_ENV` is the host for tokens that report no environment
 * (#1610; each token otherwise goes to its own), and defaults to `sandbox`.
 * A team id or key id that isn't 10 letters or digits (a stray trailing "."
 * switched push on with a bad issuer, #1616), a topic that isn't a bundle id, or
 * a key that doesn't parse turns push off with one warning that names the setting
 * and the rule, never its value.
 */
export function readApnsConfig(
  env: Record<string, string | undefined> = process.env,
): ApnsConfig | null {
  const raw = env.APNS_KEY?.trim();
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  const topic = env.APNS_TOPIC?.trim().replace(/\.push-type\.nowplaying$/, "");
  if (!raw || !keyId || !teamId || !topic) return null;
  // A wrong value here is not an error Apple explains well, so name the setting
  // and the rule, never the value (a credential-adjacent string).
  for (const [name, value] of [
    ["APNS_TEAM_ID", teamId],
    ["APNS_KEY_ID", keyId],
  ] as const) {
    if (!APPLE_ID.test(value)) {
      console.warn(
        `[apns] ${name} must be 10 letters or digits (got ${value.length} characters); push is off`,
      );
      return null;
    }
  }
  if (!BUNDLE_ID.test(topic)) {
    console.warn(
      "[apns] APNS_TOPIC must be the app's bundle id (letters, digits, dots and hyphens); push is off",
    );
    return null;
  }
  const mode = env.APNS_ENV?.trim() || "sandbox";
  if (mode !== "sandbox" && mode !== "production") {
    console.warn("[apns] APNS_ENV must be sandbox or production; push is off");
    return null;
  }
  let key: KeyObject;
  try {
    // A .p8 pasted into one env line keeps its newlines as "\n".
    key = createPrivateKey(raw.replace(/\\n/g, "\n"));
  } catch {
    console.warn("[apns] APNS_KEY is not a readable .p8 key; push is off");
    return null;
  }
  return { key, keyId, teamId, topic, env: mode };
}

/** Replaces device tokens (the one given, and anything token-shaped) in a text. */
export function redactTokens(text: string, token?: string): string {
  let out = token ? text.split(token).join("[token]") : text;
  out = out.replace(/[0-9a-f]{32,}/gi, "[token]");
  return out;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** Signs an APNs provider token. */
export function signApnsJwt(config: Pick<ApnsConfig, "key" | "keyId" | "teamId">, iat: number) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId }));
  const claims = base64url(JSON.stringify({ iss: config.teamId, iat }));
  const input = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(input), {
    key: config.key,
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${base64url(signature)}`;
}

/**
 * The provider token, reused until it is 50 minutes old: APNs refuses one older
 * than an hour, and also one refreshed more than every 20 minutes.
 */
export class ApnsJwt {
  static readonly maxAgeMs = 50 * 60 * 1000;
  /** APNs answers `TooManyProviderTokenUpdates` to a token renewed sooner than this. */
  static readonly minRefreshMs = 20 * 60 * 1000;
  private current: { jwt: string; issuedAt: number } | null = null;

  constructor(
    private readonly config: Pick<ApnsConfig, "key" | "keyId" | "teamId">,
    private readonly now: () => number = Date.now,
  ) {}

  token(): string {
    const now = this.now();
    if (!this.current || now - this.current.issuedAt >= ApnsJwt.maxAgeMs) {
      this.current = { jwt: signApnsJwt(this.config, Math.floor(now / 1000)), issuedAt: now };
    }
    return this.current.jwt;
  }

  /**
   * APNs said the token expired: sign a new one on the next push, unless this one
   * is under 20 minutes old (a fresh token that is refused is configuration, and
   * another would only earn a 429). Returns whether it was dropped.
   */
  invalidate(): boolean {
    if (this.current && this.now() - this.current.issuedAt < ApnsJwt.minRefreshMs) return false;
    this.current = null;
    return true;
  }
}

export type ApnsHealth =
  { state: "ok" } | { state: "unhealthy"; reason: string; retryAt: number; failures: number };

const BACKOFF_BASE_MS = 5 * 60 * 1000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;

/** The setting each refused provider token usually traces to. */
const REFUSED_PROVIDER_REASONS = new Set([
  "InvalidProviderToken",
  "MissingProviderToken",
  "ExpiredProviderToken",
  "TooManyProviderTokenUpdates",
]);

/**
 * What every client of one APNs identity shares (#1616): the provider token and
 * whether Apple accepts it. The token is the same for both hosts, so a refusal
 * from either pauses sends to both, without calling Apple, for 5 minutes
 * doubling to an hour. One success clears it. A change of state is logged once.
 */
export class ApnsProvider {
  readonly jwt: ApnsJwt;
  private failures = 0;
  private reason = "";
  private retryAt = 0;

  constructor(
    config: Pick<ApnsConfig, "key" | "keyId" | "teamId">,
    private readonly now: () => number = Date.now,
  ) {
    this.jwt = new ApnsJwt(config, now);
  }

  health(): ApnsHealth {
    if (!this.failures) return { state: "ok" };
    return {
      state: "unhealthy",
      reason: this.reason,
      retryAt: this.retryAt,
      failures: this.failures,
    };
  }

  /** The reason sends are being refused without a request, or null to go ahead. */
  blocked(): string | null {
    return this.failures && this.now() < this.retryAt ? this.reason : null;
  }

  /** Apple refused the provider token: pause sends. */
  refuse(reason: string): void {
    this.failures++;
    this.reason = reason;
    const delay = Math.min(BACKOFF_BASE_MS * 2 ** (this.failures - 1), BACKOFF_MAX_MS);
    this.retryAt = this.now() + delay;
    console.warn(
      `[apns] provider token refused (${reason}); check APNS_TEAM_ID, APNS_KEY_ID and APNS_KEY; retrying in ${Math.round(delay / 60_000)}m`,
    );
  }

  /** Apple took a push, or answered about the device: the token is fine. */
  accept(): void {
    if (!this.failures) return;
    this.failures = 0;
    this.reason = "";
    this.retryAt = 0;
    console.info("[apns] provider token accepted again");
  }
}

const PROVIDERS_KEY = "__groovenetApnsProviders";

/**
 * The one provider per APNs identity in this process, so the banner notifier and
 * the lock-screen sender never mint tokens independently (two issuers doubled
 * the churn, #1616). Kept on `globalThis`: Next bundles a route and the
 * instrumentation hook separately.
 */
export function apnsProviderFor(
  config: Pick<ApnsConfig, "key" | "keyId" | "teamId">,
): ApnsProvider {
  const g = globalThis as typeof globalThis & { [PROVIDERS_KEY]?: Map<string, ApnsProvider> };
  const providers = (g[PROVIDERS_KEY] ??= new Map());
  const id = `${config.teamId}:${config.keyId}`;
  let provider = providers.get(id);
  if (!provider) {
    provider = new ApnsProvider(config);
    providers.set(id, provider);
  }
  return provider;
}

/** This process's provider health, or null when no client has started. */
export function currentApnsHealth(): ApnsHealth | null {
  const g = globalThis as typeof globalThis & { [PROVIDERS_KEY]?: Map<string, ApnsProvider> };
  const first = g[PROVIDERS_KEY]?.values().next().value;
  return first ? first.health() : null;
}

export type ApnsResponse = { status: number; reason?: string };

/** Where requests go: HTTP/2 to Apple, or a fake in tests. */
export interface ApnsTransport {
  post(path: string, headers: Record<string, string>, body: string): Promise<ApnsResponse>;
  close(): void;
}

/** One HTTP/2 connection to `origin`, opened on first use and again after it drops. */
export function http2Transport(
  origin: string,
  options: { timeoutMs?: number; connect?: typeof http2.connect } = {},
): ApnsTransport {
  const connect = options.connect ?? http2.connect;
  const timeoutMs = options.timeoutMs ?? 10_000;
  let session: http2.ClientHttp2Session | null = null;
  const open = () => {
    if (session && !session.closed && !session.destroyed) return session;
    const next = connect(origin);
    const forget = () => {
      if (session === next) session = null;
    };
    // An idle or broken connection goes; the next push opens a new one.
    next.on("error", forget);
    next.on("close", forget);
    next.on("goaway", forget);
    next.unref();
    session = next;
    return next;
  };
  return {
    post(path, headers, body) {
      return new Promise<ApnsResponse>((resolve, reject) => {
        let request: http2.ClientHttp2Stream;
        try {
          request = open().request({ ":method": "POST", ":path": path, ...headers });
        } catch (error) {
          reject(error);
          return;
        }
        let status = 0;
        let text = "";
        request.setEncoding("utf8");
        request.setTimeout(timeoutMs, () => request.close(http2.constants.NGHTTP2_CANCEL));
        request.on("response", (h) => {
          status = Number(h[":status"]);
        });
        request.on("data", (chunk: string) => {
          text += chunk;
        });
        request.on("end", () => {
          if (!status) {
            reject(new Error("APNs stream ended without a response"));
            return;
          }
          let reason: string | undefined;
          try {
            reason = text ? (JSON.parse(text) as { reason?: string }).reason : undefined;
          } catch {
            reason = undefined;
          }
          resolve({ status, ...(reason ? { reason } : {}) });
        });
        request.on("close", () => {
          if (!status) reject(new Error("APNs stream closed without a response"));
        });
        request.on("error", reject);
        request.end(body);
      });
    },
    close() {
      session?.close();
      session = null;
    },
  };
}

/** What became of one push: sent, the token is dead, or it failed this time. */
export type PushOutcome = "sent" | "drop" | "failed";

export type NowPlayingPushEvent = "start" | "update" | "end";

/**
 * Which kind of push to send. `nowplaying` goes to the bundle id plus
 * `.push-type.nowplaying` at priority 10. `alert` is a banner on the bundle id
 * itself: priority 10, or 5 for a passive one that may wait for a good moment, with an
 * optional `apns-collapse-id` (at most 64 bytes) so a repeat replaces the banner on screen.
 */
export type ApnsPushKind =
  { type: "nowplaying" } | { type: "alert"; passive?: boolean; collapseId?: string };

export const NOWPLAYING_PUSH: ApnsPushKind = { type: "nowplaying" };

function kindHeaders(kind: ApnsPushKind, topic: string): Record<string, string> {
  if (kind.type === "alert") {
    return {
      "apns-push-type": "alert",
      "apns-topic": topic,
      "apns-priority": kind.passive ? "5" : "10",
      // A later banner with the same id replaces the earlier one (#1579).
      ...(kind.collapseId ? { "apns-collapse-id": kind.collapseId } : {}),
    };
  }
  return {
    "apns-push-type": "nowplaying",
    "apns-topic": `${topic}${NOWPLAYING_SUFFIX}`,
    "apns-priority": "10",
  };
}

/** One transport for every host (tests), or a maker called once per host, lazily. */
export type ApnsTransports = ApnsTransport | ((env: ApnsEnvironment) => ApnsTransport);

/** Why one attempt on one host ended: `bad_token` is that host's BadDeviceToken. */
type Attempt = {
  kind: "sent" | "gone" | "bad_token" | "failed";
  /** Apple's status and reason for a failure, e.g. `403 InvalidProviderToken`. */
  reason?: string;
};

export type ApnsSendResult = {
  outcome: PushOutcome;
  /** The host the push was accepted on, when it was. */
  environment?: ApnsEnvironment;
  /** Why it failed: Apple's status and reason, or what stopped the request. Never a token. */
  reason?: string;
};

export class ApnsClient {
  private readonly transports = new Map<ApnsEnvironment, ApnsTransport>();
  /** The provider token and its health, shared with every client of the identity (#1616). */
  readonly provider: ApnsProvider;

  constructor(
    private readonly config: ApnsConfig,
    private readonly source: ApnsTransports = (env) => http2Transport(APNS_ORIGINS[env]),
    now: () => number = Date.now,
    provider?: ApnsProvider,
  ) {
    this.provider = provider ?? new ApnsProvider(config, now);
  }

  /** One HTTP/2 session per host, made on first use; the JWT is shared. */
  private transport(env: ApnsEnvironment): ApnsTransport {
    if (typeof this.source !== "function") return this.source;
    let transport = this.transports.get(env);
    if (!transport) {
      transport = this.source(env);
      this.transports.set(env, transport);
    }
    return transport;
  }

  /**
   * Sends one push, `nowplaying` unless `kind` says otherwise. An expired
   * provider token is re-signed and tried once more (never within 20 minutes of
   * the last one); any other refusal of it pauses sends (`ApnsProvider`).
   */
  async send(
    token: string,
    payload: unknown,
    kind: ApnsPushKind = NOWPLAYING_PUSH,
    environment: ApnsEnvironment | null = null,
  ): Promise<PushOutcome> {
    return (await this.sendTo(token, payload, kind, environment)).outcome;
  }

  /**
   * Sends to the host of the token's own environment (#1610), `APNS_ENV`'s when
   * it is unknown. A token of unknown environment that its host calls
   * BadDeviceToken is tried once on the other host, and the result says which
   * took it so the caller can remember. It is dropped only when both refuse, or
   * on 410. A known environment is never retried elsewhere.
   */
  async sendTo(
    token: string,
    payload: unknown,
    kind: ApnsPushKind = NOWPLAYING_PUSH,
    environment: ApnsEnvironment | null = null,
  ): Promise<ApnsSendResult> {
    const first = environment ?? this.config.env;
    const result = await this.attempt(first, token, payload, kind);
    if (result.kind === "bad_token" && !environment) {
      const other: ApnsEnvironment = first === "sandbox" ? "production" : "sandbox";
      const second = await this.attempt(other, token, payload, kind);
      if (second.kind === "sent") return { outcome: "sent", environment: other };
      return this.finish(second);
    }
    if (result.kind === "sent") return { outcome: "sent", environment: first };
    return this.finish(result);
  }

  private finish(result: Attempt): ApnsSendResult {
    if (result.kind === "failed") {
      return { outcome: "failed", reason: result.reason };
    }
    return { outcome: "drop" };
  }

  private async attempt(
    env: ApnsEnvironment,
    token: string,
    payload: unknown,
    kind: ApnsPushKind,
  ): Promise<Attempt> {
    const paused = this.provider.blocked();
    if (paused) return { kind: "failed", reason: `provider token refused: ${paused}` };
    const body = JSON.stringify(payload);
    const headers = kindHeaders(kind, this.config.topic);
    for (let attempt = 0; ; attempt++) {
      let response: ApnsResponse;
      try {
        response = await this.transport(env).post(
          `/3/device/${token}`,
          {
            authorization: `bearer ${this.provider.jwt.token()}`,
            ...headers,
            "content-type": "application/json",
          },
          body,
        );
      } catch (error) {
        const message = redactTokens(error instanceof Error ? error.message : String(error), token);
        console.warn(`[apns] push failed: ${message}`);
        return { kind: "failed", reason: message };
      }
      const reason = redactTokens(response.reason ?? "", token);
      const described = `${response.status} ${reason}`.trim();
      if (response.status === 200) {
        this.provider.accept();
        return { kind: "sent" };
      }
      // Apple read the provider token and answered about the device.
      if (response.status === 410) {
        this.provider.accept();
        return { kind: "gone" };
      }
      if (response.status === 400 && response.reason === "BadDeviceToken") {
        this.provider.accept();
        return { kind: "bad_token" };
      }
      if (REFUSED_PROVIDER_REASONS.has(response.reason ?? "")) {
        // Only age expires a token: re-sign once, and not within 20 minutes of the last.
        if (response.reason === "ExpiredProviderToken" && attempt === 0) {
          if (this.provider.jwt.invalidate()) continue;
        }
        this.provider.refuse(described);
        return { kind: "failed", reason: described };
      }
      console.warn(`[apns] push refused: ${described}`);
      return { kind: "failed", reason: described };
    }
  }

  close(): void {
    if (typeof this.source !== "function") this.source.close();
    for (const transport of this.transports.values()) transport.close();
    this.transports.clear();
  }
}
