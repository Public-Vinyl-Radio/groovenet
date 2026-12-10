import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BANDCAMP_PACE_MS,
  BandcampDisabledError,
  BandcampHttp,
  resetBandcampPacing,
} from "../bandcampHttp";
import { OPEN_DATA_USER_AGENT, OpenDataHttp } from "../openDataHttp";

const reply = (body: string, init: ResponseInit & { url?: string } = {}) => {
  const response = new Response(body, init);
  if (init.url) Object.defineProperty(response, "url", { value: init.url });
  return response;
};

/** A clock that moves only when the client sleeps. */
function clock() {
  let at = 1_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => at,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      at += ms;
    },
  };
}

beforeEach(() => resetBandcampPacing());

const make = (fetchMock: ReturnType<typeof vi.fn>, enabled = () => Promise.resolve(true)) => {
  const c = clock();
  const http = new BandcampHttp({
    isEnabled: enabled,
    fetch: fetchMock as unknown as typeof fetch,
    sleep: c.sleep,
    now: c.now,
  });
  return { http, c };
};

describe("BandcampHttp (#1397)", () => {
  it("posts the search with the project User-Agent and returns the JSON", async () => {
    const fetchMock = vi.fn(async () => reply('{"auto":{"results":[]}}'));
    const { http } = make(fetchMock);
    expect(await http.searchAlbums("Khruangbin Con Todo")).toEqual({ auto: { results: [] } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      search_text: "Khruangbin Con Todo",
      search_filter: "a",
      full_page: true,
    });
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(OPEN_DATA_USER_AGENT);
    expect(OPEN_DATA_USER_AGENT).toMatch(/^Groovenet\/.+github\.com/);
    expect(http.requests).toBe(1);
  });

  it("fetches an album page as text", async () => {
    const fetchMock = vi.fn(async () => reply("<html>ok</html>"));
    const { http } = make(fetchMock);
    expect(await http.albumPage("https://band.bandcamp.com/album/a")).toBe("<html>ok</html>");
    const init = (fetchMock.mock.calls[0] as unknown as [URL, RequestInit])[1];
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
  });

  it("fetches a /music page as text and reports a failed status (#1430)", async () => {
    const ok = make(vi.fn(async () => reply("<ol id='music-grid'></ol>")));
    expect(await ok.http.musicPage("https://a.bandcamp.com/music")).toBe(
      "<ol id='music-grid'></ol>",
    );
    const missing = make(vi.fn(async () => reply("no", { status: 404 })));
    await expect(missing.http.musicPage("https://a.bandcamp.com/music")).rejects.toMatchObject({
      message: "Bandcamp music page HTTP 404",
      status: 404,
    });
    await expect(ok.http.musicPage("https://example.com/music")).rejects.toThrow(
      "Host not allowed",
    );
  });

  it("makes no request at all while the setting is off", async () => {
    const fetchMock = vi.fn();
    const { http } = make(fetchMock, () => Promise.resolve(false));
    await expect(http.searchAlbums("x")).rejects.toBeInstanceOf(BandcampDisabledError);
    await expect(http.albumPage("https://a.bandcamp.com/album/x")).rejects.toThrow(
      "Bandcamp lookup is off",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(http.requests).toBe(0);
  });

  it("stops when the setting goes off between two requests", async () => {
    const enabled = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const fetchMock = vi.fn(async () => reply("{}"));
    const { http } = make(fetchMock, enabled);
    await http.searchAlbums("x");
    await expect(http.albumPage("https://a.bandcamp.com/album/x")).rejects.toBeInstanceOf(
      BandcampDisabledError,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("allows only https Bandcamp hosts", async () => {
    const fetchMock = vi.fn();
    const { http } = make(fetchMock);
    for (const url of [
      "http://a.bandcamp.com/album/x",
      "https://example.com/album/x",
      "https://evilbandcamp.com/album/x",
      "https://bandcamp.com.evil.test/x",
    ]) {
      await expect(http.albumPage(url)).rejects.toThrow("Host not allowed");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a redirect to another host", async () => {
    const { http } = make(vi.fn(async () => reply("x", { url: "https://elsewhere.example/page" })));
    await expect(http.albumPage("https://a.bandcamp.com/album/x")).rejects.toThrow(
      "Redirected to a host not allowed: elsewhere.example",
    );
    const { http: http2 } = make(
      vi.fn(async () => reply("x", { url: "http://a.bandcamp.com/album/x" })),
    );
    await expect(http2.albumPage("https://a.bandcamp.com/album/x")).rejects.toThrow("Redirected");
  });

  it("paces every Bandcamp host as one, across clients", async () => {
    const fetchMock = vi.fn(async () => reply("{}"));
    const first = make(fetchMock);
    await first.http.searchAlbums("x");
    expect(first.c.sleeps).toEqual([]);
    await first.http.albumPage("https://a.bandcamp.com/album/x");
    await first.http.albumPage("https://b.bandcamp.com/album/y");
    expect(first.c.sleeps).toEqual([BANDCAMP_PACE_MS, BANDCAMP_PACE_MS]);
    // Another client in the same process shares the pacing.
    const second = new BandcampHttp({
      isEnabled: async () => true,
      fetch: fetchMock as unknown as typeof fetch,
      sleep: first.c.sleep,
      now: first.c.now,
    });
    await second.albumPage("https://c.bandcamp.com/album/z");
    expect(first.c.sleeps).toEqual([BANDCAMP_PACE_MS, BANDCAMP_PACE_MS, BANDCAMP_PACE_MS]);
  });

  it("retries a 429 after Retry-After, then gives up with the status", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply("", { status: 429, headers: { "retry-after": "7" } }))
      .mockResolvedValueOnce(reply("fine"));
    const { http, c } = make(fetchMock);
    expect(await http.albumPage("https://a.bandcamp.com/album/x")).toBe("fine");
    expect(c.sleeps).toContain(7000);

    const busy = vi.fn(async () => reply("", { status: 503 }));
    const second = make(busy);
    await expect(second.http.albumPage("https://a.bandcamp.com/album/x")).rejects.toMatchObject({
      status: 503,
    });
    expect(busy).toHaveBeenCalledTimes(3);
    expect(second.c.sleeps).toContain(10_000);
  });

  it("reports a failed status on the search and on a page", async () => {
    const { http } = make(vi.fn(async () => reply("no", { status: 404 })));
    await expect(http.searchAlbums("x")).rejects.toMatchObject({
      message: "Bandcamp search HTTP 404",
      status: 404,
    });
    await expect(http.albumPage("https://a.bandcamp.com/album/x")).rejects.toThrow(
      "Bandcamp album page HTTP 404",
    );
  });

  it("refuses a page that is too large or has no body", async () => {
    const big = reply("x", { headers: { "content-length": String(10 * 1024 * 1024) } });
    await expect(
      make(vi.fn(async () => big)).http.albumPage("https://a.bandcamp.com/album/x"),
    ).rejects.toThrow("too large");
    const streamed = new Response(new Blob([new Uint8Array(3 * 1024 * 1024 + 1)]));
    await expect(
      make(vi.fn(async () => streamed)).http.albumPage("https://a.bandcamp.com/album/x"),
    ).rejects.toThrow("too large");
    const empty = new Response(null, { status: 200 });
    await expect(
      make(vi.fn(async () => empty)).http.albumPage("https://a.bandcamp.com/album/x"),
    ).rejects.toThrow("Empty response");
  });

  it("uses the real clock, fetch and timers when none are given", async () => {
    const real = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply('{"ok":1}'));
    const http = new BandcampHttp({ isEnabled: async () => true });
    expect(await http.searchAlbums("x")).toEqual({ ok: 1 });
    real.mockResolvedValue(reply("<p>"));
    // A second request waits out the pace gap on the real timers.
    vi.useFakeTimers();
    const pending = http.albumPage("https://a.bandcamp.com/album/x");
    await vi.advanceTimersByTimeAsync(BANDCAMP_PACE_MS);
    expect(await pending).toBe("<p>");
    vi.useRealTimers();
    real.mockRestore();
  });

  it("is a separate door: the open-data client still refuses Bandcamp", async () => {
    const fetchMock = vi.fn();
    const open = new OpenDataHttp({
      isEnabled: async () => true,
      fetch: fetchMock as unknown as typeof fetch,
    });
    await expect(open.json("https://bandcamp.com/api/x")).rejects.toThrow("Host not allowed");
    await expect(open.json("https://a.bandcamp.com/api/x")).rejects.toThrow("Host not allowed");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
