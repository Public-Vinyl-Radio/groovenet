import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  eval: vi.fn(),
  isEnabled: vi.fn(),
  candidates: vi.fn(),
  keyFor: vi.fn(),
  save: vi.fn(),
  timing: vi.fn(),
  chat: vi.fn(),
  modelInfo: vi.fn(),
}));
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => m }));
vi.mock("@/server/repositories/albumExtractedFactsRepository", () => ({
  albumExtractedFactsRepository: { isEnabled: m.isEnabled },
}));
import abraxas from "@/lib/localModel/__tests__/fixtures/release_1065960.json";
import eternamente from "@/lib/localModel/__tests__/fixtures/release_28308157.json";
import { PROMPT_HASH, inputHash, type AlbumFactInputs } from "@/lib/localModel/albumFactPrompt";
import { AlbumFactsBackfillService, pendingCandidates } from "../albumFactsBackfillService";
import { LocalModelUnavailableError } from "../ollamaClient";

const info = {
  model: "qwen3.5:9b-q4_K_M",
  digest: abraxas.digest,
  quantization: null,
  parameter_size: null,
};
const fresh = (r: typeof abraxas) => ({
  release_id: r.release_id,
  inputs: r.inputs as AlbumFactInputs,
  previous: null,
});
const done = {
  ...fresh(abraxas),
  release_id: 1,
  previous: {
    status: "extracted" as const,
    input_hash: abraxas.input_hash,
    model_digest: abraxas.digest,
    prompt_hash: PROMPT_HASH,
  },
};
const empty = {
  release_id: 2,
  inputs: { ...(abraxas.inputs as AlbumFactInputs), sources: [] },
  previous: null,
};
const service = () =>
  new AlbumFactsBackfillService({
    repo: { candidates: m.candidates, keyFor: m.keyFor, save: m.save, timing: m.timing },
    isEnabled: m.isEnabled,
    client: () => ({ chat: m.chat, modelInfo: m.modelInfo, model: info.model }),
  });
const final = (id: string) =>
  JSON.parse(m.set.mock.calls.filter((c) => c[0] === `albumfacts:run:${id}`).at(-1)![1]);
const initial = {
  run_id: "run",
  model: info.model,
  total: 0,
  processed: 0,
  unchanged: 0,
  extracted: 0,
  no_input: 0,
  facts: 0,
  dropped: 0,
  failed: 0,
  ms_per_album: null,
  errors: [] as string[],
  complete: false,
};

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  m.set.mockResolvedValue("OK");
  m.get.mockResolvedValue("run");
  m.eval.mockResolvedValue(1);
  m.isEnabled.mockResolvedValue(true);
  m.modelInfo.mockResolvedValue(info);
  m.candidates.mockResolvedValue([fresh(abraxas), done, empty, fresh(eternamente)]);
  m.timing.mockResolvedValue({ ms: 12000, n: 7 });
  m.chat.mockImplementation(async (body: { messages: { content: string }[] }) => ({
    content: body.messages[1].content.includes("Abraxas") ? abraxas.content : eternamente.content,
    duration_ms: 10000,
  }));
});

describe("pendingCandidates", () => {
  it("skips unchanged results unless forced, and keeps a changed empty album", () => {
    const all = [fresh(abraxas), done, empty];
    expect(pendingCandidates(all, info).map((c) => c.release_id)).toEqual([1065960, 2]);
    const stored = {
      ...empty,
      previous: {
        status: "no_input" as const,
        input_hash: inputHash(empty.inputs),
        model_digest: null,
        prompt_hash: null,
      },
    };
    expect(pendingCandidates([stored], info, true)).toEqual([]);
    expect(pendingCandidates(all, info, true)).toHaveLength(3);
  });
});

describe("AlbumFactsBackfillService (#1334)", () => {
  it("does nothing while the setting is off: no model, no lease", async () => {
    m.isEnabled.mockResolvedValue(false);
    await expect(service().estimate()).rejects.toMatchObject({ status: 409 });
    await expect(service().start()).rejects.toMatchObject({ status: 409 });
    expect(m.modelInfo).not.toHaveBeenCalled();
    expect(m.chat).not.toHaveBeenCalled();
    expect(m.eval).toHaveBeenCalledTimes(1); // the lease taken by start is given back
  });

  it("refuses when Ollama is unavailable, and 404s an unknown album", async () => {
    m.modelInfo.mockRejectedValue(new LocalModelUnavailableError("OLLAMA_URL is not set"));
    await expect(service().estimate()).rejects.toMatchObject({
      status: 409,
      message: "OLLAMA_URL is not set",
    });
    m.modelInfo.mockRejectedValue(new Error("boom"));
    await expect(service().estimate()).rejects.toThrow("boom");
    m.keyFor.mockResolvedValue(undefined);
    await expect(service().estimate({ friend_id: 6, release_id: "9" })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("estimates from the measured time per album, without calling the model", async () => {
    expect(await service().estimate({ friend_id: 6, limit: 10 })).toEqual({
      pending: 3,
      model: info.model,
      ms_per_album: 12000,
      measured_albums: 7,
      estimated_seconds: 24,
    });
    expect(m.candidates).toHaveBeenCalledWith({ friendId: 6, releaseId: undefined });
    m.timing.mockResolvedValue({ ms: null, n: 0 });
    expect((await service().estimate({ limit: 1 })).estimated_seconds).toBeNull();
    expect(m.chat).not.toHaveBeenCalled();
  });

  it("refuses a second run while one holds the lease", async () => {
    m.set.mockResolvedValueOnce(null);
    await expect(service().start()).rejects.toThrow("already running");
  });

  it("runs every pending album and counts the outcomes", async () => {
    const store = new Map<string, string>();
    m.set.mockImplementation(async (k: string, v: string) => (store.set(k, v), "OK"));
    m.get.mockImplementation(async (k: string) => store.get(k) ?? null);
    const run = await service().start({ friend_id: 6 });
    expect(run).toMatchObject({ total: 3, complete: false });
    await vi.waitFor(() => expect(final(run.run_id).complete).toBe(true));
    expect(final(run.run_id)).toMatchObject({
      processed: 3,
      extracted: 2,
      no_input: 1,
      facts: 4,
      dropped: 1,
      failed: 0,
      ms_per_album: 10000,
    });
    expect(m.chat).toHaveBeenCalledTimes(2);
  });

  it("records failures, and stops when Ollama goes away or the setting is turned off", async () => {
    m.chat
      .mockResolvedValueOnce({ content: "nope", duration_ms: 5 })
      .mockRejectedValueOnce(new Error("Ollama error: x"));
    m.save.mockResolvedValue(undefined);
    await service().execute(initial, [fresh(abraxas), fresh(eternamente)], { chat: m.chat }, info);
    expect(final("run")).toMatchObject({ processed: 1, failed: 2, complete: true });
    expect(final("run").errors).toEqual([
      "release 1065960: The model's reply is not JSON",
      "release 28308157: Ollama error: x",
    ]);

    m.chat.mockRejectedValueOnce(
      new LocalModelUnavailableError("Ollama is not reachable: ECONNREFUSED"),
    );
    await service().execute(initial, [fresh(abraxas), fresh(eternamente)], { chat: m.chat }, info);
    expect(final("run").errors).toEqual(["Ollama is not reachable: ECONNREFUSED"]);

    m.isEnabled.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    m.chat.mockClear();
    await service().execute(initial, [fresh(abraxas), fresh(eternamente)], { chat: m.chat }, info);
    expect(m.chat).toHaveBeenCalledTimes(1);
    expect(final("run").errors.at(-1)).toBe("Local-model extraction was turned off; stopped");

    m.get.mockResolvedValue("someone-else");
    await service().execute(initial, [fresh(abraxas)], { chat: m.chat }, info);
    expect(final("run").errors).toEqual(["Backfill lease lost"]);
  });

  it("uses the real setting and an Ollama client from the environment by default", async () => {
    vi.stubEnv("OLLAMA_URL", "");
    m.isEnabled.mockResolvedValue(false);
    await expect(new AlbumFactsBackfillService().estimate()).rejects.toMatchObject({ status: 409 });
    m.isEnabled.mockResolvedValue(true);
    await expect(new AlbumFactsBackfillService().estimate()).rejects.toMatchObject({
      status: 409,
      message: "OLLAMA_URL is not set",
    });
    vi.unstubAllEnvs();
  });

  it("counts unchanged albums, caps errors at 50, and logs a run that cannot save", async () => {
    m.chat.mockRejectedValueOnce("odd").mockResolvedValueOnce({ content: "nope", duration_ms: 1 });
    const full = { ...initial, errors: Array.from({ length: 49 }, () => "e") };
    await service().execute(
      full,
      [done, fresh(abraxas), fresh(eternamente)],
      { chat: m.chat },
      info,
    );
    expect(final("run")).toMatchObject({ unchanged: 1, failed: 2 });
    expect(final("run").errors).toHaveLength(50);
    expect(final("run").errors.at(-1)).toBe("release 1065960: odd");

    m.get.mockRejectedValueOnce("redis down");
    await service().execute(initial, [fresh(abraxas)], { chat: m.chat }, info);
    expect(final("run").errors).toEqual(["redis down"]);

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    m.set
      .mockResolvedValueOnce("OK")
      .mockResolvedValueOnce("OK")
      .mockRejectedValue(new Error("redis gone"));
    await service().start();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        "Album fact extraction backfill aborted",
        expect.any(Error),
      ),
    );
    error.mockRestore();
  });

  it("reads a run, and reports one whose lease is gone as interrupted", async () => {
    m.get.mockResolvedValueOnce(null);
    expect(await service().getRun("x")).toBeNull();
    m.get.mockResolvedValueOnce(JSON.stringify({ ...initial, complete: true }));
    expect(await service().getRun("run")).toMatchObject({ complete: true, failed: 0 });
    m.get.mockResolvedValueOnce(JSON.stringify(initial)).mockResolvedValueOnce("other");
    expect(await service().getRun("run")).toMatchObject({
      complete: true,
      failed: 1,
      errors: ["Run interrupted; start a new backfill to resume"],
    });
  });
});
