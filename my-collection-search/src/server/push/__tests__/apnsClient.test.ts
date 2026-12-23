import { generateKeyPairSync, verify, createPrivateKey } from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APNS_ORIGINS,
  ApnsClient,
  ApnsJwt,
  http2Transport,
  readApnsConfig,
  redactTokens,
  signApnsJwt,
  type ApnsConfig,
  type ApnsTransport,
} from "../apnsClient";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const TOKEN = "ab".repeat(32);

const config = (over: Partial<ApnsConfig> = {}): ApnsConfig => ({
  key: createPrivateKey(pem),
  keyId: "KEY123",
  teamId: "TEAM456",
  topic: "groovenet.DJPlaylist-Mobile",
  env: "sandbox",
  ...over,
});

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());

afterEach(() => vi.restoreAllMocks());

describe("readApnsConfig", () => {
  const env = {
    APNS_KEY: pem,
    APNS_KEY_ID: "KEY123",
    APNS_TEAM_ID: "TEAM456",
    APNS_TOPIC: "groovenet.DJPlaylist-Mobile",
  };

  it("is off when anything but APNS_ENV is unset", () => {
    expect(readApnsConfig({})).toBeNull();
    for (const name of Object.keys(env)) expect(readApnsConfig({ ...env, [name]: "" })).toBeNull();
  });

  it("defaults to the sandbox and takes production", () => {
    expect(readApnsConfig(env)?.env).toBe("sandbox");
    expect(readApnsConfig({ ...env, APNS_ENV: "production" })?.env).toBe("production");
  });

  it("refuses an unknown APNS_ENV and an unreadable key without printing it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readApnsConfig({ ...env, APNS_ENV: "staging" })).toBeNull();
    expect(readApnsConfig({ ...env, APNS_KEY: "not-a-key-secret" })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.flat().join(" ")).not.toContain("not-a-key-secret");
  });

  it("reads a key pasted on one line and accepts the full push topic", () => {
    const parsed = readApnsConfig({
      ...env,
      APNS_KEY: pem.replace(/\n/g, "\\n"),
      APNS_TOPIC: "groovenet.DJPlaylist-Mobile.push-type.nowplaying",
    });
    expect(parsed?.topic).toBe("groovenet.DJPlaylist-Mobile");
    expect(parsed?.keyId).toBe("KEY123");
  });
});

describe("redactTokens", () => {
  it("removes the token given and anything token-shaped", () => {
    expect(redactTokens(`POST /3/device/${TOKEN} failed`)).toBe("POST /3/device/[token] failed");
    expect(redactTokens("short abc123 kept", "abc123")).toBe("short [token] kept");
  });
});

describe("signApnsJwt", () => {
  it("signs an ES256 token APNs can verify with the key's public half", () => {
    const jwt = signApnsJwt(config(), 1_800_000_000);
    const [header, claims, signature] = jwt.split(".");
    expect(decode(header)).toEqual({ alg: "ES256", kid: "KEY123" });
    expect(decode(claims)).toEqual({ iss: "TEAM456", iat: 1_800_000_000 });
    const valid = verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
    expect(valid).toBe(true);
  });
});

describe("ApnsJwt", () => {
  it("reuses the token for 50 minutes, then signs a new one", () => {
    let now = 1_800_000_000_000;
    const jwt = new ApnsJwt(config(), () => now);
    const first = jwt.token();
    now += 49 * 60_000;
    expect(jwt.token()).toBe(first);
    now += 60_000;
    const second = jwt.token();
    expect(second).not.toBe(first);
    expect(decode(second.split(".")[1]).iat).toBe(Math.floor(now / 1000));
  });

  it("signs anew after invalidate", () => {
    let now = 1_800_000_000_000;
    const jwt = new ApnsJwt(config(), () => now);
    const first = jwt.token();
    now += 1000;
    jwt.invalidate();
    expect(jwt.token()).not.toBe(first);
  });
});

describe("ApnsClient", () => {
  const fake = (...responses: Array<{ status: number; reason?: string } | Error>) => {
    const calls: Array<{ path: string; headers: Record<string, string>; body: string }> = [];
    const transport: ApnsTransport = {
      post: vi.fn(async (path, headers, body) => {
        calls.push({ path, headers, body });
        const next = responses.shift() ?? { status: 200 };
        if (next instanceof Error) throw next;
        return next;
      }),
      close: vi.fn(),
    };
    return { transport, calls };
  };

  it("sends a nowplaying push with the provider token", async () => {
    const { transport, calls } = fake({ status: 200 });
    const client = new ApnsClient(config(), transport);
    expect(await client.send(TOKEN, { aps: { event: "update" } })).toBe("sent");
    expect(calls[0].path).toBe(`/3/device/${TOKEN}`);
    expect(calls[0].headers).toMatchObject({
      "apns-push-type": "nowplaying",
      "apns-topic": "groovenet.DJPlaylist-Mobile.push-type.nowplaying",
      "apns-priority": "10",
    });
    expect(calls[0].headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(JSON.parse(calls[0].body)).toEqual({ aps: { event: "update" } });
    client.close();
    expect(transport.close).toHaveBeenCalled();
  });

  it("sends an alert to the bundle id, at priority 5 when passive", async () => {
    const { transport, calls } = fake({ status: 200 }, { status: 200 });
    const client = new ApnsClient(config(), transport);
    expect(await client.send(TOKEN, { aps: { alert: "hi" } }, { type: "alert" })).toBe("sent");
    expect(await client.send(TOKEN, {}, { type: "alert", passive: true })).toBe("sent");
    expect(calls[0].headers).toMatchObject({
      "apns-push-type": "alert",
      "apns-topic": "groovenet.DJPlaylist-Mobile",
      "apns-priority": "10",
    });
    expect(calls[1].headers).toMatchObject({ "apns-push-type": "alert", "apns-priority": "5" });
  });

  it("sends apns-collapse-id on an alert only when given one", async () => {
    const { transport, calls } = fake({ status: 200 }, { status: 200 }, { status: 200 });
    const client = new ApnsClient(config(), transport);
    await client.send(TOKEN, {}, { type: "alert", collapseId: "download_failed:1" });
    await client.send(TOKEN, {}, { type: "alert" });
    await client.send(TOKEN, {}, { type: "nowplaying" });
    expect(calls[0].headers["apns-collapse-id"]).toBe("download_failed:1");
    expect(calls[1].headers).not.toHaveProperty("apns-collapse-id");
    expect(calls[2].headers).not.toHaveProperty("apns-collapse-id");
  });

  it("drops tokens APNs rejects for good", async () => {
    const { transport, calls } = fake(
      { status: 410, reason: "Unregistered" },
      { status: 400, reason: "BadDeviceToken" },
    );
    const client = new ApnsClient(config(), transport);
    // 410 is final on the first host, with no second try.
    expect(await client.send(TOKEN, {})).toBe("drop");
    expect(calls).toHaveLength(1);
    // A known environment that is refused as BadDeviceToken is dropped as before.
    expect(await client.send(TOKEN, {}, undefined, "sandbox")).toBe("drop");
    expect(calls).toHaveLength(2);
  });

  describe("per-token environment (#1610)", () => {
    const hosts = () => {
      const byEnv = {
        sandbox: fake(),
        production: fake(),
      };
      const made: string[] = [];
      const client = new ApnsClient(config(), (env) => {
        made.push(env);
        return byEnv[env].transport;
      });
      return { byEnv, made, client };
    };
    const bad = { status: 400, reason: "BadDeviceToken" };

    it("opens each host lazily and sends a token to its own", async () => {
      const { byEnv, made, client } = hosts();
      expect(made).toEqual([]);
      expect(await client.sendTo(TOKEN, {}, undefined, "production")).toEqual({
        outcome: "sent",
        environment: "production",
      });
      expect(made).toEqual(["production"]);
      expect((await client.sendTo(TOKEN, {}, undefined, "sandbox")).environment).toBe("sandbox");
      await client.sendTo(TOKEN, {}, undefined, "sandbox");
      expect(made).toEqual(["production", "sandbox"]);
      expect(byEnv.production.calls).toHaveLength(1);
      expect(byEnv.sandbox.calls).toHaveLength(2);
      // One provider token serves both hosts.
      expect(byEnv.sandbox.calls[0].headers.authorization).toBe(
        byEnv.production.calls[0].headers.authorization,
      );
      client.close();
      expect(byEnv.sandbox.transport.close).toHaveBeenCalled();
      expect(byEnv.production.transport.close).toHaveBeenCalled();
    });

    it("sends an unknown environment to APNS_ENV's host first", async () => {
      const { byEnv, client } = hosts();
      expect(await client.sendTo(TOKEN, {})).toEqual({
        outcome: "sent",
        environment: "sandbox",
      });
      expect(byEnv.production.calls).toHaveLength(0);
    });

    it("retries an unknown environment on the other host, and says which took it", async () => {
      const { byEnv, client } = hosts();
      byEnv.sandbox.transport.post = vi.fn(async () => bad);
      expect(await client.sendTo(TOKEN, {})).toEqual({
        outcome: "sent",
        environment: "production",
      });
      expect(byEnv.production.calls).toHaveLength(1);
    });

    it("tries sandbox second when APNS_ENV is production", async () => {
      const byEnv = { sandbox: fake(), production: fake() };
      byEnv.production.transport.post = vi.fn(async () => bad);
      const client = new ApnsClient(config({ env: "production" }), (env) => byEnv[env].transport);
      expect(await client.sendTo(TOKEN, {})).toEqual({ outcome: "sent", environment: "sandbox" });
    });

    it("drops an unknown environment only when both hosts refuse it", async () => {
      const { byEnv, client } = hosts();
      byEnv.sandbox.transport.post = vi.fn(async () => bad);
      byEnv.production.transport.post = vi.fn(async () => bad);
      expect(await client.sendTo(TOKEN, {})).toEqual({ outcome: "drop" });
      byEnv.production.transport.post = vi.fn(async () => ({ status: 410 }));
      expect(await client.sendTo(TOKEN, {})).toEqual({ outcome: "drop" });
    });

    it("keeps the token when the second host fails for another reason", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { byEnv, client } = hosts();
      byEnv.sandbox.transport.post = vi.fn(async () => bad);
      byEnv.production.transport.post = vi.fn(async () => ({ status: 500 }));
      expect(await client.sendTo(TOKEN, {})).toEqual({ outcome: "failed" });
    });

    it("never retries a known environment", async () => {
      const { byEnv, client } = hosts();
      byEnv.production.transport.post = vi.fn(async () => bad);
      expect(await client.sendTo(TOKEN, {}, undefined, "production")).toEqual({ outcome: "drop" });
      expect(byEnv.sandbox.calls).toHaveLength(0);
    });

    it("never logs the token when the fallback host fails", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const { byEnv, client } = hosts();
      byEnv.sandbox.transport.post = vi.fn(async () => bad);
      byEnv.production.transport.post = vi.fn(async () => {
        throw new Error(`reset /3/device/${TOKEN}`);
      });
      expect(await client.sendTo(TOKEN, {})).toEqual({ outcome: "failed" });
      expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
    });
  });

  it("keeps a token on any other refusal, logging the reason without the token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { transport } = fake({ status: 400, reason: "PayloadTooLarge" }, { status: 500 });
    const client = new ApnsClient(config(), transport);
    expect(await client.send(TOKEN, {})).toBe("failed");
    expect(await client.send(TOKEN, {})).toBe("failed");
    expect(warn.mock.calls[0][0]).toBe("[apns] push refused: 400 PayloadTooLarge");
    expect(warn.mock.calls[1][0]).toBe("[apns] push refused: 500");
  });

  it("re-signs once when the provider token expired", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let now = 1_800_000_000_000;
    const { transport, calls } = fake(
      { status: 403, reason: "ExpiredProviderToken" },
      { status: 200 },
      { status: 403, reason: "InvalidProviderToken" },
      { status: 403, reason: "InvalidProviderToken" },
    );
    const client = new ApnsClient(config(), transport, () => (now += 1000));
    expect(await client.send(TOKEN, {})).toBe("sent");
    expect(calls[1].headers.authorization).not.toBe(calls[0].headers.authorization);
    expect(await client.send(TOKEN, {})).toBe("failed");
    expect(calls).toHaveLength(4);
    expect(warn).toHaveBeenCalledWith("[apns] push refused: 403 InvalidProviderToken");
  });

  it("redacts the token from a transport error", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { transport } = fake(new Error(`connect failed for /3/device/${TOKEN}`));
    const client = new ApnsClient(config(), transport);
    expect(await client.send(TOKEN, {})).toBe("failed");
    expect(warn.mock.calls[0][0]).toBe("[apns] push failed: connect failed for /3/device/[token]");
    const other = fake("plain" as unknown as Error);
    (other.transport.post as ReturnType<typeof vi.fn>).mockRejectedValueOnce("odd failure");
    expect(await new ApnsClient(config(), other.transport).send(TOKEN, {})).toBe("failed");
    expect(warn.mock.calls[1][0]).toBe("[apns] push failed: odd failure");
  });

  it("uses Apple's sandbox and production hosts", () => {
    expect(APNS_ORIGINS.sandbox).toBe("https://api.sandbox.push.apple.com");
    expect(APNS_ORIGINS.production).toBe("https://api.push.apple.com");
    // The default transport connects lazily: building a client opens nothing.
    expect(() => new ApnsClient(config()).close()).not.toThrow();
  });
});

describe("http2Transport", () => {
  let server: http2.Http2Server | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  const listen = async (
    handler: (stream: http2.ServerHttp2Stream, headers: http2.IncomingHttpHeaders) => void,
  ) => {
    server = http2.createServer();
    server.on("stream", handler);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it("posts to a (fake) APNs and reads the status and reason", async () => {
    const seen: Array<{ path: string; topic: string; body: string }> = [];
    const origin = await listen((stream, headers) => {
      let body = "";
      stream.on("data", (chunk) => (body += chunk));
      stream.on("end", () => {
        seen.push({ path: String(headers[":path"]), topic: String(headers["apns-topic"]), body });
        if (seen.length === 1) {
          stream.respond({ ":status": 200 });
          stream.end();
        } else if (seen.length === 2) {
          stream.respond({ ":status": 410 });
          stream.end(JSON.stringify({ reason: "Unregistered" }));
        } else {
          stream.respond({ ":status": 500 });
          stream.end("not json");
        }
      });
    });
    const transport = http2Transport(origin);
    expect(await transport.post("/3/device/x", { "apns-topic": "t" }, "{}")).toEqual({
      status: 200,
    });
    expect(await transport.post("/3/device/y", {}, "{}")).toEqual({
      status: 410,
      reason: "Unregistered",
    });
    expect(await transport.post("/3/device/z", {}, "{}")).toEqual({ status: 500 });
    expect(seen[0]).toEqual({ path: "/3/device/x", topic: "t", body: "{}" });
    transport.close();
  });

  it("opens a new connection after the old one closed", async () => {
    const sessions = new Set<http2.ServerHttp2Session>();
    const origin = await listen((stream) => {
      sessions.add(stream.session as http2.ServerHttp2Session);
      stream.respond({ ":status": 200 });
      stream.end();
    });
    const transport = http2Transport(origin);
    await transport.post("/a", {}, "");
    for (const session of sessions) session.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await transport.post("/b", {}, "");
    expect(sessions.size).toBe(2);
    transport.close();
    transport.close();
  });

  it("gives up on a request APNs never answers", async () => {
    const origin = await listen(() => {});
    const transport = http2Transport(origin, { timeoutMs: 50 });
    await expect(transport.post("/slow", {}, "")).rejects.toThrow();
    transport.close();
  });

  it("rejects when it cannot open a stream", async () => {
    const transport = http2Transport("http://127.0.0.1:1", {
      connect: (() => {
        throw new Error("no route");
      }) as unknown as typeof http2.connect,
    });
    await expect(transport.post("/x", {}, "")).rejects.toThrow("no route");
  });

  it("rejects when the connection fails", async () => {
    const transport = http2Transport("http://127.0.0.1:1");
    await expect(transport.post("/x", {}, "")).rejects.toThrow();
    transport.close();
  });
});
