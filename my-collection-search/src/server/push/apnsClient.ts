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

/**
 * The APNs settings, or null when push is off: any of the key, key id, team id
 * or topic unset. `APNS_ENV` defaults to `sandbox`, which Xcode builds use.
 * A key that doesn't parse turns push off with a warning (never the key).
 */
export function readApnsConfig(
  env: Record<string, string | undefined> = process.env,
): ApnsConfig | null {
  const raw = env.APNS_KEY?.trim();
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  const topic = env.APNS_TOPIC?.trim();
  if (!raw || !keyId || !teamId || !topic) return null;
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
  return { key, keyId, teamId, topic: topic.replace(/\.push-type\.nowplaying$/, ""), env: mode };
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

  /** APNs said the token expired: sign a new one on the next push. */
  invalidate(): void {
    this.current = null;
  }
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

export class ApnsClient {
  private readonly jwt: ApnsJwt;

  constructor(
    private readonly config: ApnsConfig,
    private readonly transport: ApnsTransport = http2Transport(APNS_ORIGINS[config.env]),
    now: () => number = Date.now,
  ) {
    this.jwt = new ApnsJwt(config, now);
  }

  /**
   * Sends one push, `nowplaying` unless `kind` says otherwise. A stale provider
   * token is re-signed and tried once more.
   */
  async send(
    token: string,
    payload: unknown,
    kind: ApnsPushKind = NOWPLAYING_PUSH,
  ): Promise<PushOutcome> {
    const body = JSON.stringify(payload);
    const headers = kindHeaders(kind, this.config.topic);
    for (let attempt = 0; ; attempt++) {
      let response: ApnsResponse;
      try {
        response = await this.transport.post(
          `/3/device/${token}`,
          {
            authorization: `bearer ${this.jwt.token()}`,
            ...headers,
            "content-type": "application/json",
          },
          body,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[apns] push failed: ${redactTokens(message, token)}`);
        return "failed";
      }
      if (response.status === 200) return "sent";
      if (
        response.status === 410 ||
        (response.status === 400 && response.reason === "BadDeviceToken")
      )
        return "drop";
      if (
        response.status === 403 &&
        (response.reason === "ExpiredProviderToken" ||
          response.reason === "InvalidProviderToken") &&
        attempt === 0
      ) {
        this.jwt.invalidate();
        continue;
      }
      console.warn(
        `[apns] push refused: ${response.status} ${redactTokens(response.reason ?? "", token)}`.trim(),
      );
      return "failed";
    }
  }

  close(): void {
    this.transport.close();
  }
}
