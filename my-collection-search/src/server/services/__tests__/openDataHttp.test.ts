import { describe, expect, it, vi } from "vitest";
import busy from "@/lib/openData/__tests__/fixtures/musicbrainz_busy_503.json";
import {
  OPEN_DATA_USER_AGENT,
  OpenDataDisabledError,
  OpenDataHttp,
  readLimited,
} from "../openDataHttp";

const json = (body: unknown, init: ResponseInit = {}, url?: string) => {
  const response = new Response(JSON.stringify(body), init);
  if (url) Object.defineProperty(response, "url", { value: url });
  return response;
};
function client(responses: Response[], enabled: () => boolean = () => true) {
  const fetch = vi.fn(async () => responses.shift()!);
  let clock = 0;
  const sleep = vi.fn(async (ms: number) => {
    clock += ms;
  });
  const http = new OpenDataHttp({
    isEnabled: async () => enabled(),
    fetch: fetch as unknown as typeof globalThis.fetch,
    sleep,
    now: () => clock,
  });
  return { http, fetch, sleep };
}

describe("open-data HTTP", () => {
  it("sends a generic User-Agent with no personal details", async () => {
    expect(OPEN_DATA_USER_AGENT).toMatch(
      /^Groovenet\/\S+ \(\+https:\/\/github\.com\/Public-Vinyl-Radio\/groovenet\)$/,
    );
    const { http, fetch } = client([json({ ok: 1 })]);
    expect(await http.json("https://en.wikipedia.org/api/rest_v1/page/summary/X")).toEqual({
      ok: 1,
    });
    const init = (fetch.mock.calls[0] as unknown as [URL, RequestInit])[1];
    expect(init.headers).toEqual({
      "User-Agent": OPEN_DATA_USER_AGENT,
      Accept: "application/json",
    });
    expect(http.requests).toBe(1);
  });
  it("asks the setting before every request and sends nothing while it is off", async () => {
    let on = true;
    const { http, fetch } = client([json({})], () => on);
    await http.json("https://www.wikidata.org/w/api.php");
    on = false;
    await expect(http.json("https://www.wikidata.org/w/api.php")).rejects.toBeInstanceOf(
      OpenDataDisabledError,
    );
    await expect(http.image("https://upload.wikimedia.org/x.jpg")).rejects.toThrow(
      "Open data sources are off",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("paces MusicBrainz to one request a second", async () => {
    const { http, sleep } = client([json({}), json({})]);
    await http.json("https://musicbrainz.org/ws/2/artist?query=a");
    await http.json("https://musicbrainz.org/ws/2/artist?query=b");
    expect(sleep).toHaveBeenCalledWith(1100);
  });
  it("retries a busy 503 after Retry-After, then gives up", async () => {
    const { http, sleep } = client([
      json(busy, { status: 503, headers: { "retry-after": "2" } }),
      json({ artists: [] }),
    ]);
    expect(await http.json("https://musicbrainz.org/ws/2/artist?query=x")).toEqual({
      artists: [],
    });
    expect(sleep).toHaveBeenCalledWith(2000);
    const failing = client([
      json(busy, { status: 429 }),
      json(busy, { status: 503 }),
      json(busy, { status: 503 }),
    ]);
    await expect(failing.http.json("https://musicbrainz.org/ws/2/artist")).rejects.toThrow(
      "musicbrainz.org HTTP 503",
    );
    expect(failing.sleep).toHaveBeenCalledWith(5000);
  });
  it("returns null for a 404", async () => {
    const { http } = client([json({}, { status: 404 })]);
    expect(await http.json("https://commons.wikimedia.org/w/api.php")).toBeNull();
  });
  it("refuses other hosts, plain HTTP and redirects off the allowlist", async () => {
    const { http, fetch } = client([json({}, {}, "https://evil.example/x")]);
    await expect(http.json("https://santana.bandcamp.com/")).rejects.toThrow("Host not allowed");
    await expect(http.json("http://en.wikipedia.org/x")).rejects.toThrow("Host not allowed");
    expect(fetch).not.toHaveBeenCalled();
    await expect(http.json("https://en.wikipedia.org/x")).rejects.toThrow("Redirected");
  });
  it("downloads images only from upload.wikimedia.org, bounded", async () => {
    const { http } = client([new Response("png"), new Response("", { status: 500 })]);
    await expect(http.image("https://commons.wikimedia.org/x.png")).rejects.toThrow(
      "upload.wikimedia.org",
    );
    expect(await http.image("https://upload.wikimedia.org/x.png")).toEqual(Buffer.from("png"));
    await expect(http.image("https://upload.wikimedia.org/x.png")).rejects.toThrow(
      "Image HTTP 500",
    );
  });
  it("uses the global fetch and timers by default", () => {
    expect(new OpenDataHttp({ isEnabled: async () => false })).toBeInstanceOf(OpenDataHttp);
  });
});

describe("readLimited", () => {
  it.each([
    [new Response("x", { headers: { "content-length": "9999999" } }), "exceeds"],
    [new Response(null), "Empty"],
    [new Response(new Uint8Array(11)), "exceeds"],
  ])("rejects oversize or empty bodies", async (response, message) => {
    await expect(readLimited(response, 10)).rejects.toThrow(message);
  });
});
