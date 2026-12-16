import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({ readUsage: vi.fn(), ingestUsage: vi.fn() }));
vi.mock("@/server/services/apiUsageService", () => svc);

import { GET, POST } from "../route";

const get = (qs = "") => GET(new Request(`http://app/api/telemetry/usage${qs}`));
const post = (body: unknown, raw?: string) =>
  POST(
    new Request("http://app/api/telemetry/usage", {
      method: "POST",
      body: raw ?? JSON.stringify(body),
    }),
  );

describe("/api/telemetry/usage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("GET reads usage with defaults", async () => {
    svc.readUsage.mockResolvedValue({ rows: [] });
    const res = await get();
    expect(res.status).toBe(200);
    expect(svc.readUsage).toHaveBeenCalledWith({ groupBy: "provider", granularity: "hour" });
  });

  it("GET passes the query through", async () => {
    svc.readUsage.mockResolvedValue({ rows: [] });
    await get("?groupBy=op&granularity=day&from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z");
    expect(svc.readUsage).toHaveBeenCalledWith(
      expect.objectContaining({ groupBy: "op", granularity: "day" }),
    );
  });

  it("GET rejects a bad query and an inverted window", async () => {
    expect((await get("?groupBy=url")).status).toBe(400);
    const res = await get("?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z");
    expect(res.status).toBe(400);
    expect(svc.readUsage).not.toHaveBeenCalled();
  });

  it("GET returns 500 when the read fails", async () => {
    svc.readUsage.mockRejectedValue(new Error("db"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to read usage" });
  });

  const bucket = {
    hour: "2026-12-15T10:00:00Z",
    provider: "gamdl",
    op: "download",
    source: "pipeline",
    outcome: "ok",
    count: 1,
  };

  it("POST stores a batch", async () => {
    svc.ingestUsage.mockResolvedValue(1);
    const res = await post({ buckets: [bucket] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 1 });
  });

  it("POST rejects non-JSON and invalid batches", async () => {
    expect((await post(null, "{nope")).status).toBe(400);
    expect((await post({ buckets: [] })).status).toBe(400);
    expect(svc.ingestUsage).not.toHaveBeenCalled();
  });

  it("POST returns 500 when the write fails", async () => {
    svc.ingestUsage.mockRejectedValue(new Error("db"));
    const res = await post({ buckets: [bucket] });
    expect(res.status).toBe(500);
  });
});
