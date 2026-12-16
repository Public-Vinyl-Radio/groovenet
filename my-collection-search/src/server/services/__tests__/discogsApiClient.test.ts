import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: (...a: unknown[]) => http(...a) }));

import {
  deleteWant,
  getMasterYear,
  getReleaseDetails,
  getWantlistPage,
  hasDiscogsToken,
  lookupDiscogsUser,
  putWant,
} from "../discogsApiClient";

describe("lookupDiscogsUser()", () => {
  beforeEach(() => vi.resetAllMocks());

  it("reads the release count from the user's All folder", async () => {
    http.mockResolvedValue({ id: 0, name: "All", count: 412 });
    await expect(lookupDiscogsUser("dj friend")).resolves.toEqual({
      found: true,
      releaseCount: 412,
    });
    expect(http.mock.calls[0][0]).toBe(
      "https://api.discogs.com/users/dj%20friend/collection/folders/0",
    );
  });

  it("counts a folder without a count as empty", async () => {
    http.mockResolvedValue({});
    await expect(lookupDiscogsUser("dj")).resolves.toEqual({ found: true, releaseCount: 0 });
  });

  it.each([404, 403])("treats a %i as not found", async (status) => {
    http.mockImplementation(async () => {
      throw Object.assign(new Error(`HTTP ${status}`), { status });
    });
    expect(await lookupDiscogsUser("dj")).toEqual({ found: false });
  });

  it("rethrows any other failure", async () => {
    http.mockImplementation(async () => {
      throw Object.assign(new Error("HTTP 500"), { status: 500 });
    });
    await expect(lookupDiscogsUser("dj")).rejects.toThrow("HTTP 500");
  });
});

describe("getReleaseDetails()", () => {
  it("refuses anything but digits before building the request path", async () => {
    await expect(getReleaseDetails("1/../users")).rejects.toThrow("Invalid Discogs release id");
  });

  beforeEach(() => vi.resetAllMocks());

  const rateLimited = (retryAfter?: string) =>
    Object.assign(new Error("HTTP 429"), {
      status: 429,
      headers: new Headers(retryAfter === undefined ? {} : { "Retry-After": retryAfter }),
    });

  it("fetches the release", async () => {
    http.mockResolvedValue({ id: 1 });
    const sleep = vi.fn(async () => {});
    await expect(getReleaseDetails("1", { sleep })).resolves.toEqual({ id: 1 });
    expect(http.mock.calls[0][0]).toBe("https://api.discogs.com/releases/1");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("waits for Retry-After on a 429 and retries", async () => {
    http.mockRejectedValueOnce(rateLimited("7")).mockResolvedValueOnce({ id: 1 });
    const sleep = vi.fn(async () => {});
    await expect(getReleaseDetails("1", { sleep })).resolves.toEqual({ id: 1 });
    expect(sleep.mock.calls).toEqual([[7000]]);
  });

  it("caps a very long Retry-After", async () => {
    http.mockRejectedValueOnce(rateLimited("3600")).mockResolvedValueOnce({ id: 1 });
    const sleep = vi.fn(async () => {});
    await getReleaseDetails("1", { sleep });
    expect(sleep.mock.calls).toEqual([[60_000]]);
  });

  it.each([[undefined], ["soon"], ["-1"]])(
    "backs off when Retry-After is %s, then gives up after 3 retries",
    async (retryAfter) => {
      const error = rateLimited(retryAfter);
      http.mockRejectedValue(error);
      const sleep = vi.fn(async () => {});
      await expect(getReleaseDetails("1", { sleep })).rejects.toBe(error);
      expect(http).toHaveBeenCalledTimes(4);
      expect(sleep.mock.calls).toEqual([[5000], [10_000], [20_000]]);
    },
  );

  it("backs off when the error carries no headers", async () => {
    http
      .mockRejectedValueOnce(Object.assign(new Error("HTTP 429"), { status: 429 }))
      .mockResolvedValueOnce({ id: 1 });
    const sleep = vi.fn(async () => {});
    await getReleaseDetails("1", { sleep });
    expect(sleep.mock.calls).toEqual([[5000]]);
  });

  it("doesn't retry other failures", async () => {
    http.mockRejectedValue(Object.assign(new Error("HTTP 404"), { status: 404 }));
    const sleep = vi.fn(async () => {});
    await expect(getReleaseDetails("1", { sleep })).rejects.toThrow("HTTP 404");
    expect(http).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("sleeps with a real timer by default", async () => {
    vi.useFakeTimers();
    try {
      http.mockRejectedValueOnce(rateLimited("2")).mockResolvedValueOnce({ id: 1 });
      const result = getReleaseDetails("1");
      await vi.advanceTimersByTimeAsync(1999);
      expect(http).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual({ id: 1 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("getMasterYear() (#1331)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("reads the master's year, with 0 or junk as unknown", async () => {
    http.mockResolvedValueOnce({ id: 31598, year: 1970 });
    await expect(getMasterYear(31598)).resolves.toEqual({ found: true, year: 1970 });
    expect(http.mock.calls[0][0]).toBe("https://api.discogs.com/masters/31598");
    http.mockResolvedValueOnce({ year: 0 });
    await expect(getMasterYear(1)).resolves.toEqual({ found: true, year: null });
    http.mockResolvedValueOnce(null);
    await expect(getMasterYear(1)).resolves.toEqual({ found: true, year: null });
  });

  it("reports a 404 as not found and retries a 429 after Retry-After", async () => {
    http.mockRejectedValueOnce(Object.assign(new Error("HTTP 404"), { status: 404 }));
    await expect(getMasterYear(2)).resolves.toEqual({ found: false });

    const sleep = vi.fn(async () => {});
    http
      .mockRejectedValueOnce(
        Object.assign(new Error("HTTP 429"), {
          status: 429,
          headers: new Headers({ "Retry-After": "2" }),
        }),
      )
      .mockResolvedValueOnce({ year: 1974 });
    await expect(getMasterYear(3, { sleep })).resolves.toEqual({ found: true, year: 1974 });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("rethrows other failures", async () => {
    http.mockRejectedValueOnce(Object.assign(new Error("HTTP 500"), { status: 500 }));
    await expect(getMasterYear(4)).rejects.toThrow("HTTP 500");
  });

  it("says whether the server has a token", () => {
    vi.stubEnv("DISCOGS_USER_TOKEN", "");
    expect(hasDiscogsToken()).toBe(false);
    vi.stubEnv("DISCOGS_USER_TOKEN", "t");
    expect(hasDiscogsToken()).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe("getArtistDetails", () => {
  beforeEach(() => vi.resetAllMocks());
  it("uses the shared Discogs retry client and preserves the full payload", async () => {
    const { getArtistDetails } = await import("../discogsApiClient");
    const raw = {
      id: 7,
      profile: "Bio",
      urls: ["https://en.wikipedia.org/wiki/Artist"],
      members: [{ id: 1 }],
    };
    http.mockResolvedValue(raw);
    expect(await getArtistDetails("7")).toEqual(raw);
    expect(http.mock.calls[0][0]).toBe("https://api.discogs.com/artists/7");
    http.mockRejectedValueOnce({ status: 404 });
    expect(await getArtistDetails("7")).toBeNull();
    http.mockRejectedValueOnce(new Error("offline"));
    await expect(getArtistDetails("7")).rejects.toThrow("offline");
  });
});
it("authenticates artist requests when configured and retries through the shared wait", async () => {
  vi.useFakeTimers();
  vi.stubEnv("DISCOGS_USER_TOKEN", "unit-test-token");
  vi.resetModules();
  try {
    const { getArtistDetails } = await import("../discogsApiClient");
    http
      .mockRejectedValueOnce({ status: 429, headers: new Headers({ "retry-after": "1" }) })
      .mockResolvedValueOnce({ id: 7 });
    const request = getArtistDetails("7");
    await vi.advanceTimersByTimeAsync(1000);
    expect(await request).toEqual({ id: 7 });
    expect(http).toHaveBeenLastCalledWith(
      "https://api.discogs.com/artists/7",
      { headers: { Authorization: "Discogs token=unit-test-token" } },
      expect.any(Function),
    );
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

describe("getWantlistPage() (#1384)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("asks for one page of the user's wants", async () => {
    http.mockResolvedValue({ wants: [], pagination: { page: 2, pages: 2 } });
    await expect(getWantlistPage("dj friend", 2, 50)).resolves.toEqual({
      wants: [],
      pagination: { page: 2, pages: 2 },
    });
    expect(http.mock.calls[0][0]).toBe(
      "https://api.discogs.com/users/dj%20friend/wants?page=2&per_page=50",
    );
  });

  it("retries a 429 after the backoff, then returns the page", async () => {
    const sleep = vi.fn(async () => {});
    http
      .mockImplementationOnce(async () => {
        throw Object.assign(new Error("HTTP 429"), { status: 429 });
      })
      .mockResolvedValueOnce({ wants: [], pagination: { page: 1, pages: 1 } });
    await getWantlistPage("dj", undefined, undefined, { sleep });
    expect(sleep).toHaveBeenCalledWith(5_000);
    expect(http.mock.calls[1][0]).toContain("page=1&per_page=100");
  });

  it("throws a private wantlist's 403", async () => {
    http.mockImplementation(async () => {
      throw Object.assign(new Error("HTTP 403"), { status: 403 });
    });
    await expect(getWantlistPage("dj")).rejects.toThrow("HTTP 403");
  });
});

describe("putWant() and deleteWant() (#1416)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("PUTs the want with no body when there are no notes", async () => {
    http.mockResolvedValue({ id: 7, date_added: "2026-12-06T10:00:00-08:00" });
    await expect(putWant("dj friend", "249504")).resolves.toEqual({
      id: 7,
      date_added: "2026-12-06T10:00:00-08:00",
    });
    const [url, init] = http.mock.calls[0];
    expect(url).toBe("https://api.discogs.com/users/dj%20friend/wants/249504");
    expect(init.method).toBe("PUT");
    expect(init.body).toBeUndefined();
  });

  it("sends notes as JSON", async () => {
    http.mockResolvedValue({});
    await putWant("dj", "1", { notes: "first press" });
    const [, init] = http.mock.calls[0];
    expect(init.body).toBe(JSON.stringify({ notes: "first press" }));
    expect(init.headers["Content-Type"]).toBe("application/json");
  });

  it("returns an empty want when Discogs sends no body", async () => {
    http.mockResolvedValue(null);
    await expect(putWant("dj", "1")).resolves.toEqual({});
  });

  it("retries a 429 on a PUT after Retry-After, then throws any other failure", async () => {
    const sleep = vi.fn(async () => {});
    http
      .mockImplementationOnce(async () => {
        throw Object.assign(new Error("HTTP 429"), {
          status: 429,
          headers: new Headers({ "retry-after": "2" }),
        });
      })
      .mockResolvedValueOnce({});
    await putWant("dj", "1", {}, { sleep });
    expect(sleep).toHaveBeenCalledWith(2_000);
    http.mockImplementation(async () => {
      throw Object.assign(new Error("HTTP 404"), { status: 404 });
    });
    await expect(putWant("dj", "1")).rejects.toThrow("HTTP 404");
  });

  it("DELETEs the want", async () => {
    http.mockResolvedValue(null);
    await expect(deleteWant("dj", "249504")).resolves.toEqual({ removed: true });
    const [url, init] = http.mock.calls[0];
    expect(url).toBe("https://api.discogs.com/users/dj/wants/249504");
    expect(init.method).toBe("DELETE");
  });

  it("treats a 404 on DELETE as already gone and rethrows anything else", async () => {
    http.mockImplementationOnce(async () => {
      throw Object.assign(new Error("HTTP 404"), { status: 404 });
    });
    await expect(deleteWant("dj", "1")).resolves.toEqual({ removed: false });
    http.mockImplementationOnce(async () => {
      throw Object.assign(new Error("HTTP 401"), { status: 401 });
    });
    await expect(deleteWant("dj", "1")).rejects.toThrow("HTTP 401");
  });
});

describe("outbound telemetry wiring (#1517)", () => {
  beforeEach(() => vi.resetAllMocks());

  it("hands http a fetch that records the call under a named operation", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    http.mockImplementation(async (url: string, init: RequestInit, fetchFn: typeof fetch) => {
      await fetchFn(url, init);
      return { count: 1 };
    });
    await lookupDiscogsUser("someone");
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({
      evt: "outbound",
      provider: "discogs",
      op: "collection.folder",
      host: "api.discogs.com",
    });
    fetchSpy.mockRestore();
    log.mockRestore();
  });
});
