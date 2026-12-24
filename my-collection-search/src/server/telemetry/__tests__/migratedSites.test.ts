import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { responsesCreate, embeddingsCreate } = vi.hoisted(() => ({
  responsesCreate: vi.fn(),
  embeddingsCreate: vi.fn(),
}));
vi.mock("openai", () => ({
  default: class OpenAI {
    responses = { create: responsesCreate };
    embeddings = { create: embeddingsCreate };
  },
}));
vi.mock("@/server/security/rateLimit", () => ({
  RATE_LIMIT_POLICIES: { paidApi: {} },
  withRateLimit: (_policy: unknown, handler: unknown) => handler,
}));

import { addTelemetrySink, trackAiCall, type TelemetryEvent } from "../outbound";
import { BandcampHttp, resetBandcampPacing } from "@/server/services/bandcampHttp";
import { OpenDataHttp, openDataProvider } from "@/server/services/openDataHttp";
import { OllamaClient } from "@/server/services/ollamaClient";
import { fetchStructured } from "@/server/services/trackMetadataAiService";
import { mapValuesWithAi } from "@/server/genres/reconciliationAi";
import { createOpenAiEmbeddingProvider, resetOpenAiClient } from "@/lib/embeddings/openaiProvider";
import { POST as youtubePost } from "@/app/api/providers/youtube/music-search/route";
import { GET as updateCheck } from "@/app/api/update-check/route";

let events: TelemetryEvent[];
let remove: () => void;
beforeEach(() => {
  events = [];
  remove = addTelemetrySink((e) => events.push(e));
  vi.spyOn(console, "log").mockImplementation(() => {});
  resetBandcampPacing();
  resetOpenAiClient();
  responsesCreate.mockReset();
  embeddingsCreate.mockReset();
});
afterEach(() => {
  remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const labels = (kind: string) =>
  events
    .filter((e) => e.evt === kind)
    .map((e) => {
      const x = e as unknown as Record<string, unknown>;
      return { provider: x.provider, op: x.op, ...(x.units ? { units: x.units } : {}) };
    });

describe("trackAiCall", () => {
  const meta = { provider: "openai", model: "m", op: "x.y" };
  it("records tokens on success, zeros when the usage block is unreadable", async () => {
    await trackAiCall(
      meta,
      async () => 1,
      () => ({ tokensIn: 5, tokensOut: 7 }),
    );
    await trackAiCall(
      meta,
      async () => 1,
      () => {
        throw new Error("no usage");
      },
    );
    await trackAiCall(
      meta,
      async () => 1,
      () => ({}),
    );
    expect(events).toMatchObject([
      { tokens_in: 5, tokens_out: 7, outcome: "ok" },
      { tokens_in: 0, tokens_out: 0, outcome: "ok" },
      { tokens_in: 0, tokens_out: 0, outcome: "ok" },
    ]);
  });

  it("records a failure and timeout, then rethrows", async () => {
    await expect(
      trackAiCall(
        meta,
        () => Promise.reject(new Error("boom")),
        () => ({}),
      ),
    ).rejects.toThrow("boom");
    await expect(
      trackAiCall(
        meta,
        () => Promise.reject(Object.assign(new Error("t"), { name: "TimeoutError" })),
        () => ({}),
      ),
    ).rejects.toThrow("t");
    expect(events).toMatchObject([{ outcome: "error" }, { outcome: "timeout" }]);
  });
});

describe("YouTube", () => {
  it("records search at 100 quota units and the duration lookup at 1", async () => {
    vi.stubEnv("YOUTUBE_API_KEY", "k");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({ items: [{ id: { videoId: "v1" }, snippet: { title: "t", channelTitle: "c" } }] }),
      )
      .mockResolvedValueOnce(json({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await (youtubePost as unknown as (r: Request) => Promise<Response>)({
      json: async () => ({ title: "a", artist: "b" }),
    } as Request);
    expect(labels("outbound")).toEqual([
      { provider: "youtube", op: "search.list", units: 100 },
      { provider: "youtube", op: "videos.list", units: 1 },
    ]);
    expect(events[0]).toMatchObject({ host: "www.googleapis.com" });
  });
});

describe("Bandcamp", () => {
  it("labels search, album page and music page", async () => {
    const fetchMock = vi.fn(async (u: URL) =>
      u.pathname.includes("autocomplete") ? json({ auto: {} }) : new Response("<html>"),
    );
    const http = new BandcampHttp({
      isEnabled: async () => true,
      fetch: fetchMock as unknown as typeof fetch,
      sleep: async () => {},
      now: () => 0,
    });
    await http.searchAlbums("q");
    await http.albumPage("https://a.bandcamp.com/album/x");
    await http.musicPage("https://a.bandcamp.com/music");
    expect(labels("outbound")).toEqual([
      { provider: "bandcamp", op: "search.albums" },
      { provider: "bandcamp", op: "page.album" },
      { provider: "bandcamp", op: "page.music" },
    ]);
  });
});

describe("open data", () => {
  it("splits providers by host", () => {
    expect(openDataProvider("musicbrainz.org")).toBe("musicbrainz");
    expect(openDataProvider("www.wikidata.org")).toBe("wikidata");
    expect(openDataProvider("upload.wikimedia.org")).toBe("wikimedia");
    expect(openDataProvider("commons.wikimedia.org")).toBe("wikimedia");
    expect(openDataProvider("en.wikipedia.org")).toBe("wikipedia");
    // Exact hosts only: a lookalike is not counted as Wikimedia.
    expect(openDataProvider("evilwikimedia.org")).toBe("wikipedia");
    expect(openDataProvider("upload.wikimedia.org.evil.example")).toBe("wikipedia");
  });

  it("labels json and image requests", async () => {
    const fetchMock = vi.fn(async (u: URL) =>
      u.pathname.endsWith(".jpg") ? new Response("img") : json({ ok: true }),
    );
    const http = new OpenDataHttp({
      isEnabled: async () => true,
      fetch: fetchMock as unknown as typeof fetch,
      sleep: async () => {},
      now: () => 0,
    });
    await http.json("https://www.wikidata.org/w/api.php");
    await http.json("https://en.wikipedia.org/api/rest_v1/page/summary/x");
    await http.image("https://upload.wikimedia.org/a.jpg");
    expect(labels("outbound")).toEqual([
      { provider: "wikidata", op: "json.get" },
      { provider: "wikipedia", op: "json.get" },
      { provider: "wikimedia", op: "image.get" },
    ]);
  });
});

describe("OpenAI", () => {
  it("fetchStructured records the op and tokens, defaulting to enrich.track", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk");
    responsesCreate.mockResolvedValue({
      output_text: '{"a":1}',
      usage: { input_tokens: 10, output_tokens: 4 },
    });
    const req = {
      systemPrompt: "s",
      prompt: "p",
      schema: { type: "json_schema" as const, name: "n", schema: {}, strict: true },
      useSearch: false,
      maxOutputTokens: 100,
      isValid: (v: unknown): v is { a: number } => typeof v === "object",
    };
    await fetchStructured(req);
    await fetchStructured({ ...req, op: "enrich.album" });
    expect(events).toMatchObject([
      { evt: "ai_usage", provider: "openai", op: "enrich.track", tokens_in: 10, tokens_out: 4 },
      { evt: "ai_usage", op: "enrich.album" },
    ]);
  });

  it("records the fallback model call too", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    responsesCreate
      .mockRejectedValueOnce(Object.assign(new Error("model not found"), { status: 404 }))
      .mockResolvedValueOnce({
        output_text: '{"a":1}',
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    await fetchStructured({
      systemPrompt: "s",
      prompt: "p",
      schema: { type: "json_schema", name: "n", schema: {}, strict: true },
      useSearch: false,
      maxOutputTokens: 100,
      isValid: (v: unknown): v is object => typeof v === "object",
    });
    expect(events).toMatchObject([{ outcome: "error" }, { outcome: "ok" }]);
  });

  it("records genre reconciliation as genres.reconcile", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk");
    responsesCreate.mockResolvedValue({
      status: "completed",
      output_text: '{"results":[]}',
      usage: { input_tokens: 20, output_tokens: 2 },
    });
    await mapValuesWithAi([], [], 3);
    expect(events).toMatchObject([
      { evt: "ai_usage", provider: "openai", op: "genres.reconcile", tokens_in: 20, tokens_out: 2 },
    ]);
  });

  it("records embeddings as embed.track from prompt_tokens", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk");
    embeddingsCreate.mockResolvedValue({
      data: [{ embedding: [0.1] }],
      usage: { prompt_tokens: 12, total_tokens: 12 },
    });
    await createOpenAiEmbeddingProvider("text-embedding-3-small").embed(["a"]);
    expect(events).toMatchObject([
      {
        evt: "ai_usage",
        provider: "openai",
        model: "text-embedding-3-small",
        op: "embed.track",
        tokens_in: 12,
        tokens_out: 0,
      },
    ]);
  });
});

describe("Ollama", () => {
  const env = { OLLAMA_URL: "http://127.0.0.1:11434" };
  it("records each request and the chat's token counts", async () => {
    const fetchFn = vi.fn(async (u: string) => {
      if (u.endsWith("/api/tags")) return json({ models: [{ name: "m:latest", digest: "d" }] });
      if (u.endsWith("/api/show")) return json({ details: {} });
      return json({ message: { content: "hi" }, prompt_eval_count: 30, eval_count: 9 });
    });
    const client = new OllamaClient({
      env: { ...env, OLLAMA_MODEL: "m" },
      fetchFn: fetchFn as unknown as typeof fetch,
    });
    await client.modelInfo();
    await client.chat({});
    await client.chat({}, "facts.other");
    expect(labels("outbound")).toEqual([
      { provider: "ollama", op: "tags" },
      { provider: "ollama", op: "show" },
      { provider: "ollama", op: "chat" },
      { provider: "ollama", op: "chat" },
    ]);
    expect(events.filter((e) => e.evt === "ai_usage")).toMatchObject([
      {
        provider: "ollama",
        model: "m",
        op: "facts.extract",
        tokens_in: 30,
        tokens_out: 9,
        cost_usd: 0,
      },
      { op: "facts.other" },
    ]);
  });

  it("counts a chat with no token fields as zero", async () => {
    const fetchFn = vi.fn(async () => json({ message: { content: "x" } }));
    await new OllamaClient({ env, fetchFn: fetchFn as unknown as typeof fetch }).chat({});
    expect(events.find((e) => e.evt === "ai_usage")).toMatchObject({ tokens_in: 0, tokens_out: 0 });
  });
});

describe("update check", () => {
  it("records the GitHub release lookup", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ tag_name: "v1.0.0" })),
    );
    await updateCheck();
    expect(labels("outbound")).toEqual([{ provider: "github", op: "release.latest" }]);
  });
});

describe("guard", () => {
  // Internal service probes: not outside hosts, so not part of the outbound telemetry.
  const INTERNAL = new Set([
    "app/api/status/route.ts",
    "app/api/tracks/upload/route.ts",
    "app/api/playlists/genetic/route.ts",
    "server/player/proxy.ts",
    // The wrapper itself and the clients that hand it a default `fetch`.
    "server/telemetry/outbound.ts",
    "server/services/bandcampHttp.ts",
    "server/services/openDataHttp.ts",
  ]);
  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return name === "__tests__" ? [] : walk(full);
      return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [full] : [];
    });
  }

  it("has no direct fetch to an outside host in src/server or src/app/api", () => {
    const root = join(process.cwd(), "src");
    const offenders = [...walk(join(root, "server")), ...walk(join(root, "app/api"))]
      .map((f) => f.slice(root.length + 1))
      .filter((f) => !INTERNAL.has(f))
      .filter((f) => /(^|[^.\w])fetch\(/.test(readFileSync(join(root, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
